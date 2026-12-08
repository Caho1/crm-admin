import ExcelJS from "exceljs";
import { getDb } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { styleSheet } from "@/lib/excel";
import { formatMaterialModels } from "@/lib/material-models";
import { customerScope } from "@/lib/permissions";
import { addCondition, searchLike, searchTerms, whereSql } from "@/lib/query";

export const runtime = "nodejs";

const CUSTOMER_STATUS_LABELS: Record<string, string> = {
  potential: "潜在客户",
  active: "活跃客户",
  inactive: "已停用",
};

const customerExcelColumns = [
  { header: "客户名称", key: "name", width: 28 },
  { header: "简称", key: "shortName", width: 16 },
  { header: "英文名称", key: "nameEn", width: 28 },
  { header: "客户分类", key: "category", width: 14 },
  { header: "使用材料型号", key: "materialModels", width: 28 },
  { header: "行业", key: "industry", width: 16 },
  { header: "国家", key: "country", width: 12 },
  { header: "地区", key: "region", width: 14 },
  { header: "跟进人(P.I.C)", key: "pic", width: 16 },
  { header: "负责人", key: "ownerName", width: 14 },
  { header: "订单数", key: "orderCount", width: 10 },
  { header: "累计吨数", key: "totalQuantity", width: 14 },
  { header: "最近下单", key: "latestOrderDate", width: 14 },
  { header: "最近拜访", key: "latestVisitDate", width: 14 },
  { header: "状态", key: "status", width: 12 },
  { header: "地址", key: "address", width: 32 },
  { header: "客户简介", key: "description", width: 36 },
] as const;

type ExportCustomerRow = {
  id: number;
  name: string;
  shortName: string;
  nameEn: string;
  category: string;
  categoryLabel: string | null;
  materialModels: string;
  linkedMaterialModels: string | null;
  industry: string;
  country: string;
  region: string;
  pic: string;
  pic2: string;
  ownerName: string;
  orderCount: number;
  totalQuantity: number;
  latestOrderDate: string | null;
  latestVisitDate: string | null;
  status: string;
  address: string;
  description: string;
};

export async function GET(request: Request) {
  try {
    const user = await requireApiUser();
    const { searchParams } = new URL(request.url);
    const conditions = ["c.deleted_at IS NULL"];
    const params: unknown[] = [];
    const scope = customerScope(user, "c");
    addCondition(conditions, params, scope.sql, ...scope.params);

    // 与 /api/customers 保持完全一致的筛选与权限口径
    for (const term of searchTerms(searchParams.get("q"))) {
      const value = searchLike(term);
      addCondition(
        conditions,
        params,
        `(
          c.name LIKE ? OR c.name_en LIKE ? OR c.short_name LIKE ? OR c.address LIKE ? OR c.country LIKE ?
          OR c.region LIKE ? OR c.description LIKE ? OR c.industry LIKE ? OR c.category LIKE ?
          OR c.pic LIKE ? OR c.pic2 LIKE ? OR c.material_models LIKE ?
          OR EXISTS (SELECT 1 FROM customer_products cp JOIN products p ON p.id = cp.product_id
            WHERE cp.customer_id = c.id AND (p.grade LIKE ? OR p.class_name LIKE ? OR p.brand LIKE ?))
          OR EXISTS (SELECT 1 FROM customer_competitors cc JOIN product_competitors pc ON pc.id = cc.competitor_id
            WHERE cc.customer_id = c.id AND (pc.grade LIKE ? OR pc.manufacturer LIKE ?))
          OR EXISTS (SELECT 1 FROM users u WHERE u.id = c.owner_id AND u.name LIKE ?)
          OR EXISTS (
            SELECT 1 FROM customer_members cm JOIN users mu ON mu.id = cm.user_id
            WHERE cm.customer_id = c.id AND mu.name LIKE ?
          )
          OR EXISTS (
            SELECT 1 FROM contacts ct WHERE ct.customer_id = c.id
              AND (ct.name LIKE ? OR ct.name_en LIKE ? OR ct.title LIKE ? OR ct.phone LIKE ? OR ct.email LIKE ?)
          )
          OR EXISTS (
            SELECT 1 FROM dict_items d
            WHERE d.type = 'customer_category' AND d.code = c.category
              AND (d.label LIKE ? OR d.label_en LIKE ? OR d.label_ko LIKE ?)
          )
        )`,
        ...Array<string>(27).fill(value),
      );
    }
    if (searchParams.get("status")) {
      addCondition(conditions, params, "c.status = ?", searchParams.get("status"));
    }
    if (searchParams.get("category")) {
      addCondition(conditions, params, "c.category = ?", searchParams.get("category"));
    }
    if (searchParams.get("industry")) {
      addCondition(conditions, params, "c.industry = ?", searchParams.get("industry"));
    }
    if (searchParams.get("ownerId")) {
      addCondition(conditions, params, "c.owner_id = ?", Number(searchParams.get("ownerId")));
    }
    const productId = Number(searchParams.get("productId")) || 0;
    if (productId) {
      addCondition(
        conditions,
        params,
        `(
          EXISTS (SELECT 1 FROM orders po WHERE po.customer_id = c.id AND po.product_id = ? AND po.deleted_at IS NULL)
          OR EXISTS (SELECT 1 FROM customer_products cp WHERE cp.customer_id = c.id AND cp.product_id = ?)
        )`,
        productId,
        productId,
      );
    }

    const where = whereSql(conditions);
    const productStats = productId
      ? {
          sql: `,
          (SELECT COUNT(*) FROM orders po WHERE po.customer_id = c.id AND po.product_id = ? AND po.deleted_at IS NULL) AS productOrderCount,
          (SELECT MAX(po.order_date) FROM orders po WHERE po.customer_id = c.id AND po.product_id = ? AND po.deleted_at IS NULL) AS productLastOrderDate`,
          params: [productId, productId],
        }
      : { sql: "", params: [] as number[] };

    const rows = (await getDb()
      .prepare(`
        SELECT c.id, c.name, c.short_name AS shortName, c.name_en AS nameEn,
          c.category,
          (SELECT d.label FROM dict_items d WHERE d.type = 'customer_category' AND d.code = c.category LIMIT 1) AS categoryLabel,
          c.material_models AS materialModels,
          (SELECT GROUP_CONCAT(p.class_name || ' / ' || p.grade, ', ')
           FROM customer_products cp JOIN products p ON p.id = cp.product_id
           WHERE cp.customer_id = c.id) AS linkedMaterialModels,
          c.industry, c.country, c.region, c.pic, c.pic2,
          owner.name AS ownerName,
          (SELECT COUNT(*) FROM orders ord WHERE ord.customer_id = c.id AND ord.deleted_at IS NULL) AS orderCount,
          COALESCE((SELECT SUM(ord.quantity) FROM orders ord WHERE ord.customer_id = c.id AND ord.deleted_at IS NULL), 0) AS totalQuantity,
          (SELECT MAX(ord.order_date) FROM orders ord WHERE ord.customer_id = c.id AND ord.deleted_at IS NULL) AS latestOrderDate,
          (SELECT MAX(v.visit_date) FROM visits v WHERE v.customer_id = c.id AND v.deleted_at IS NULL) AS latestVisitDate,
          c.status, c.address, c.description
          ${productStats.sql}
        FROM customers c
        JOIN users owner ON owner.id = c.owner_id
        ${where}
        ORDER BY ${productId ? "productOrderCount DESC, productLastOrderDate DESC NULLS LAST, " : ""}c.updated_at DESC, c.id DESC
      `)
      .all(...productStats.params, ...params)) as ExportCustomerRow[];

    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("客户列表");
    worksheet.columns = [...customerExcelColumns];
    for (const row of rows) {
      worksheet.addRow({
        name: row.name,
        shortName: row.shortName,
        nameEn: row.nameEn,
        category: row.categoryLabel || row.category || "",
        materialModels: formatMaterialModels([row.linkedMaterialModels, row.materialModels].filter(Boolean).join(", ")),
        industry: row.industry,
        country: row.country,
        region: row.region,
        pic: [row.pic, row.pic2].map((value) => String(value ?? "").trim()).filter(Boolean).join("、"),
        ownerName: row.ownerName,
        orderCount: Number(row.orderCount || 0),
        totalQuantity: Number(row.totalQuantity || 0),
        latestOrderDate: row.latestOrderDate || "",
        latestVisitDate: row.latestVisitDate || "",
        status: CUSTOMER_STATUS_LABELS[row.status] ?? row.status,
        address: row.address,
        description: row.description,
      });
    }
    styleSheet(worksheet);
    worksheet.getColumn("orderCount").numFmt = "#,##0";
    worksheet.getColumn("totalQuantity").numFmt = "#,##0.###";

    const buffer = await workbook.xlsx.writeBuffer();
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename=customers-${new Date().toISOString().slice(0, 10)}.xlsx`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
