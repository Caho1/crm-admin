import { getDb } from "@/db/client";
import { ApiError, handleApiError, integerId, ok, parseBody, requireApiUser } from "@/lib/api";
import { writeAudit } from "@/lib/audit";
import { assertCustomerAccess, assertResourceAccess } from "@/lib/permissions";
import { orderPatchSchema, orderSchema, type OrderPatchInput } from "@/lib/validation";

type Context = { params: Promise<{ id: string }> };

const PATCH_FIELDS: Array<{ key: keyof OrderPatchInput; column: string; label: string }> = [
  { key: "lcTtDate", column: "lc_tt_date", label: "付款日期" },
  { key: "actualShipmentDate", column: "actual_shipment_date", label: "ETD" },
  { key: "expectedArrivalDate", column: "expected_arrival_date", label: "ETA" },
  { key: "contractNo", column: "contract_no", label: "合同号码" },
  { key: "invoiceNo", column: "invoice_no", label: "发票号码" },
  { key: "notes", column: "notes", label: "备注" },
  { key: "pic", column: "pic", label: "P.I.C" },
  { key: "status", column: "status", label: "状态" },
  { key: "price", column: "price", label: "单价" },
  { key: "quantity", column: "quantity", label: "数量" },
  { key: "orderNature", column: "order_nature", label: "订单性质" },
  { key: "productionBase", column: "production_base", label: "供应基地" },
  { key: "destination", column: "destination", label: "港口" },
  { key: "tradeTerms", column: "trade_terms", label: "付款条款" },
  { key: "paymentMethod", column: "payment_method", label: "付款方式" },
];

export async function PATCH(request: Request, context: Context) {
  try {
    const user = await requireApiUser();
    const id = integerId((await context.params).id);
    await assertResourceAccess(user, "orders", id, "edit");
    const input = await parseBody(request, orderPatchSchema);
    const setClauses: string[] = [];
    const values: unknown[] = [];
    const updated: Record<string, unknown> = {};
    const labels: string[] = [];
    for (const field of PATCH_FIELDS) {
      if (input[field.key] !== undefined) {
        setClauses.push(`${field.column} = ?`);
        values.push(input[field.key]);
        updated[field.key] = input[field.key];
        labels.push(field.label);
      }
    }
    if (!setClauses.length) {
      throw new ApiError(422, "VALIDATION_ERROR", "至少需要提供一个要更新的字段");
    }
    const db = getDb();
    const current = (await db
      .prepare("SELECT order_no AS orderNo, quantity, price FROM orders WHERE id = ? AND deleted_at IS NULL")
      .get(id)) as { orderNo: string; quantity: number; price: number | null } | undefined;
    if (!current) throw new ApiError(404, "NOT_FOUND", "订单不存在");
    await db
      .prepare(`UPDATE orders SET ${setClauses.join(", ")}, updated_at = datetime('now') WHERE id = ?`)
      .run(...values, id);
    if (updated.quantity !== undefined || updated.price !== undefined) {
      const nextQuantity = updated.quantity !== undefined ? Number(updated.quantity) : Number(current.quantity);
      const nextPrice = updated.price !== undefined ? (updated.price as number | null) : current.price;
      updated.amount = nextPrice === null ? null : Math.round(nextQuantity * nextPrice * 10000) / 10000;
    }
    await writeAudit(user.id, "update", "order", id, `快捷更新订单 ${current.orderNo}（${labels.join("、")}）`);
    return ok({ id, ...updated });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function PUT(request: Request, context: Context) {
  try {
    const user = await requireApiUser();
    const id = integerId((await context.params).id);
    await assertResourceAccess(user, "orders", id, "edit");
    const input = await parseBody(request, orderSchema);
    await assertCustomerAccess(user, input.customerId, "edit");
    const db = getDb();
    const current = (await db.prepare("SELECT order_no AS orderNo, owner_id AS ownerId FROM orders WHERE id = ?").get(id)) as { orderNo: string; ownerId: number } | undefined;
    if (!current) throw new ApiError(404, "NOT_FOUND", "订单不存在");
    if (!(await db.prepare("SELECT id FROM products WHERE id = ?").get(input.productId))) {
      throw new ApiError(422, "PRODUCT_NOT_FOUND", "产品不存在", { productId: "产品不存在" });
    }
    // 极少数历史数据编号是空的才会走到这个兜底：编辑的这条订单本身已有 id，直接拿来当编号
    const orderNo = input.orderNo || current.orderNo || String(id);
    if ((await db.prepare("SELECT id FROM orders WHERE order_no = ? COLLATE NOCASE AND id <> ? AND deleted_at IS NULL").get(orderNo, id))) {
      throw new ApiError(409, "DUPLICATE_ORDER_NO", "订单编号已存在");
    }
    const ownerId = user.role === "admin" && input.ownerId ? input.ownerId : current.ownerId;
    await db.prepare(`
      UPDATE orders SET order_no = ?, order_date = ?, customer_id = ?, product_id = ?,
        quantity = ?, price = ?, currency = ?, order_nature = ?, production_base = ?, pic = ?,
        destination = ?, trade_terms = ?, payment_method = ?, shipment_month = ?,
        lc_tt_date = ?, actual_shipment_date = ?, expected_arrival_date = ?,
        contract_no = ?, invoice_no = ?, status = ?,
        owner_id = ?, notes = ?, updated_at = datetime('now') WHERE id = ?
    `).run(orderNo, input.orderDate, input.customerId, input.productId, input.quantity,
      input.price, input.currency, input.orderNature, input.productionBase, input.pic, input.destination,
      input.tradeTerms, input.paymentMethod, input.shipmentMonth, input.lcTtDate,
      input.actualShipmentDate, input.expectedArrivalDate,
      input.contractNo, input.invoiceNo, input.status, ownerId, input.notes, id);
    await writeAudit(user.id, "update", "order", id, `更新订单 ${orderNo}`);
    return ok({ id, orderNo });
  } catch (error) {
    return handleApiError(error);
  }
}

export async function DELETE(_request: Request, context: Context) {
  try {
    const user = await requireApiUser();
    const id = integerId((await context.params).id);
    await assertResourceAccess(user, "orders", id, "edit");
    const db = getDb();
    const row = (await db.prepare("SELECT order_no AS orderNo FROM orders WHERE id = ?").get(id)) as { orderNo: string };
    // 软删除同时释放业务编号（追加 #del-id 后缀），原编号之后可复用（例如 Excel 重新导入）
    await db.prepare(`
      UPDATE orders SET deleted_at = datetime('now'), updated_at = datetime('now'),
        order_no = order_no || '#del-' || id
      WHERE id = ?
    `).run(id);
    await writeAudit(user.id, "delete", "order", id, `删除订单 ${row.orderNo}`);
    return ok({ id });
  } catch (error) {
    return handleApiError(error);
  }
}
