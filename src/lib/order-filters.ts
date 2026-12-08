import { customerScope } from "./permissions";
import { addCondition, searchLike } from "./query";
import type { SessionUser } from "./types";

// 订单列表与订单导出共用同一套筛选口径，避免「导出结果 ≠ 当前筛选」
export const activeOrderConditions = ["ord.deleted_at IS NULL", "c.deleted_at IS NULL"];

const PROGRESS_CONDITIONS: Record<string, string> = {
  unpaid: "(ord.lc_tt_date IS NULL OR ord.lc_tt_date = '')",
  unshipped: "(ord.actual_shipment_date IS NULL OR ord.actual_shipment_date = '')",
  uninvoiced: "(ord.invoice_no IS NULL OR ord.invoice_no = '')",
};

export function buildOrderFilters(searchParams: URLSearchParams, user: SessionUser) {
  const conditions = [...activeOrderConditions];
  const params: unknown[] = [];
  const scope = customerScope(user, "c");
  addCondition(conditions, params, scope.sql, ...scope.params);
  const q = searchParams.get("q")?.trim();
  if (q) {
    const value = searchLike(q);
    addCondition(conditions, params, `(
      ord.order_no LIKE ? OR c.name LIKE ? OR p.grade LIKE ? OR p.class_name LIKE ?
      OR ord.contract_no LIKE ? OR ord.invoice_no LIKE ? OR ord.destination LIKE ?
      OR ord.pic LIKE ? OR ord.notes LIKE ? OR p.application LIKE ? OR ord.production_base LIKE ?
    )`, value, value, value, value, value, value, value, value, value, value, value);
  }
  if (searchParams.get("status")) addCondition(conditions, params, "ord.status = ?", searchParams.get("status"));
  // 同一维度多选取并集，不同维度之间取交集；兼容原有单值深链。
  for (const [key, column] of [
    ["currency", "ord.currency"],
    ["orderNature", "ord.order_nature"],
    ["productionBase", "ord.production_base"],
    ["className", "p.class_name"],
  ] as const) {
    const values = [...new Set(searchParams.getAll(key).filter(Boolean))];
    if (values.length) {
      addCondition(conditions, params, `${column} IN (${values.map(() => "?").join(", ")})`, ...values);
    }
  }
  const progressValues = [...new Set(searchParams.getAll("progress").filter(Boolean))];
  for (const value of progressValues) {
    const condition = PROGRESS_CONDITIONS[value];
    addCondition(conditions, params, condition || "1 = 0");
  }
  if (searchParams.get("customerId")) addCondition(conditions, params, "ord.customer_id = ?", Number(searchParams.get("customerId")));
  if (searchParams.get("productId")) addCondition(conditions, params, "ord.product_id = ?", Number(searchParams.get("productId")));
  if (searchParams.get("shipmentMonth")) addCondition(conditions, params, "ord.shipment_month = ?", searchParams.get("shipmentMonth"));
  if (searchParams.get("dateFrom")) addCondition(conditions, params, "ord.order_date >= ?", searchParams.get("dateFrom"));
  if (searchParams.get("dateTo")) addCondition(conditions, params, "ord.order_date <= ?", searchParams.get("dateTo"));
  // 与工作台「14 天内到港」统计卡同一口径：未到港、未取消，且预计到港落在未来 14 天内
  if (searchParams.get("arrivingSoon") === "1") {
    addCondition(
      conditions,
      params,
      "ord.status NOT IN ('arrived', 'cancelled') AND ord.expected_arrival_date BETWEEN date('now', '+8 hours') AND date('now', '+8 hours', '+14 day')",
    );
  }
  return { conditions, params };
}
