import { getDb, type Database } from "@/db/client";
import { ApiError, created, handleApiError, ok, paginationFrom, parseBody, requireApiAdmin, requireApiUser } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { attachCompetitors, saveCompetitors } from "@/lib/products";
import { addCondition, searchLike, whereSql } from "@/lib/query";
import { productSchema } from "@/lib/validation";

const PRODUCT_SORT_COLUMNS: Record<string, { sql: string; nullsLast?: boolean }> = {
  className: { sql: "p.class_name COLLATE NOCASE" },
  grade: { sql: "p.grade COLLATE NOCASE" },
  orderCount: { sql: "orderCount" },
  customerCount: { sql: "customerCount" },
  totalQuantity: { sql: "totalQuantity" },
  latestPrice: { sql: "latestPrice", nullsLast: true },
  status: { sql: "p.status" },
};

function productOrderBy(searchParams: URLSearchParams) {
  const sortBy = searchParams.get("sortBy") || "";
  if (sortBy && Object.hasOwn(PRODUCT_SORT_COLUMNS, sortBy)) {
    const config = PRODUCT_SORT_COLUMNS[sortBy];
    const direction = (searchParams.get("sortOrder") || "").toLowerCase() === "asc" ? "ASC" : "DESC";
    const nulls = config.nullsLast ? " NULLS LAST" : "";
    const tieBreaker = sortBy === "className" ? ", p.grade, p.id" : sortBy === "grade" ? ", p.class_name, p.id" : ", p.class_name, p.grade, p.id";
    return `${config.sql} ${direction}${nulls}${tieBreaker}`;
  }
  return "p.class_name, p.grade";
}

/** 按产品批量查出订单中出现过的非空供应基地（按频次降序），SQLite / PostgreSQL 完全通用 */
async function attachCommonBases<T extends { id: number }>(db: Database, rows: T[]) {
  if (!rows.length) return rows.map((row) => ({ ...row, commonBases: [] as string[] }));
  const placeholders = rows.map(() => "?").join(", ");
  const baseRows = (await db.prepare(`
    SELECT product_id AS productId, production_base AS productionBase
    FROM orders
    WHERE product_id IN (${placeholders}) AND deleted_at IS NULL AND production_base <> ''
    GROUP BY product_id, production_base
    ORDER BY product_id, COUNT(*) DESC, production_base ASC
  `).all(...rows.map((row) => row.id))) as Array<{ productId: number; productionBase: string }>;
  const byProduct = new Map<number, string[]>();
  for (const item of baseRows) {
    const list = byProduct.get(item.productId);
    if (list) list.push(item.productionBase);
    else byProduct.set(item.productId, [item.productionBase]);
  }
  return rows.map((row) => ({ ...row, commonBases: byProduct.get(row.id) || [] }));
}

export async function GET(request: Request) {
  try {
    await requireApiUser();
    const { searchParams } = new URL(request.url);
    const { page, pageSize, offset } = paginationFrom(searchParams);
    const conditions: string[] = [];
    const params: unknown[] = [];
    if (searchParams.get("q")) {
      const value = searchLike(searchParams.get("q"));
      // 竞品牌号与生产商一并纳入搜索：业务上常拿着竞品牌号反查我方对应产品
      addCondition(
        conditions,
        params,
        `(p.class_name LIKE ? OR p.grade LIKE ? OR p.brand LIKE ? OR p.supplier LIKE ? OR p.application LIKE ?
          OR EXISTS (
            SELECT 1 FROM product_competitors pc WHERE pc.product_id = p.id
              AND (pc.grade LIKE ? OR pc.manufacturer LIKE ?)
          ))`,
        ...Array<string>(7).fill(value),
      );
    }
    if (searchParams.get("status")) addCondition(conditions, params, "p.status = ?", searchParams.get("status"));
    if (searchParams.get("className")) addCondition(conditions, params, "p.class_name = ?", searchParams.get("className"));
    if (searchParams.get("productionBase")) {
      addCondition(
        conditions,
        params,
        "EXISTS (SELECT 1 FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL AND ord.production_base = ?)",
        searchParams.get("productionBase"),
      );
    }
    const where = whereSql(conditions);
    const db = getDb();
    const total = ((await db.prepare(`SELECT COUNT(*) AS count FROM products p ${where}`).get(...params)) as { count: number }).count;
    const orderBy = productOrderBy(searchParams);
    const rows = (await db.prepare(`
      SELECT p.id, p.class_name AS className, p.grade, p.brand, p.supplier,
        p.application, p.notes, p.status, p.created_at AS createdAt, p.updated_at AS updatedAt,
        (SELECT COUNT(*) FROM opportunities o WHERE o.product_id = p.id AND o.deleted_at IS NULL) AS opportunityCount,
        (SELECT COUNT(*) FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL) AS orderCount,
        (SELECT COUNT(DISTINCT ord.customer_id) FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL) AS customerCount,
        COALESCE((SELECT SUM(ord.quantity) FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL), 0) AS totalQuantity,
        (SELECT ord.price FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL AND ord.price IS NOT NULL ORDER BY ord.order_date DESC, ord.id DESC LIMIT 1) AS latestPrice,
        (SELECT ord.currency FROM orders ord WHERE ord.product_id = p.id AND ord.deleted_at IS NULL AND ord.price IS NOT NULL ORDER BY ord.order_date DESC, ord.id DESC LIMIT 1) AS latestCurrency
      FROM products p ${where}
      ORDER BY ${orderBy} LIMIT ? OFFSET ?
    `).all(...params, pageSize, offset)) as Array<{ id: number }>;
    // 编辑弹窗直接用列表行做初始值，竞争型号与常供基地随列表一起下发
    const withCompetitors = await attachCompetitors(db, rows);
    const withBases = await attachCommonBases(db, withCompetitors);
    return ok(withBases, { page, pageSize, total });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function POST(request: Request) {
  try {
    const user = await requireApiAdmin();
    const input = await parseBody(request, productSchema);
    const db = getDb();
    if ((await db.prepare("SELECT id FROM products WHERE class_name = ? COLLATE NOCASE AND grade = ? COLLATE NOCASE").get(input.className, input.grade))) {
      throw new ApiError(409, "DUPLICATE_PRODUCT", "该产品大类和型号/牌号已存在");
    }
    const id = (await db.transaction(async () => {
      const result = (await db.prepare(`
        INSERT INTO products (class_name, grade, brand, supplier, application, notes, status)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `).run(input.className, input.grade, input.brand, input.supplier, input.application, input.notes, input.status));
      const productId = Number(result.lastInsertRowid);
      await saveCompetitors(db, productId, input.competitors);
      return productId;
    })());
    await writeAudit(user.id, "create", "product", id, `新建产品 ${input.className} / ${input.grade}`);
    return created({ id });
  } catch (error) {
    return handleApiError(error);
  }
}
