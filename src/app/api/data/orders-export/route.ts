import ExcelJS from "exceljs";
import { getDb } from "@/db/client";
import { handleApiError, requireApiUser } from "@/lib/api";
import { orderExcelColumns, styleOrderSheet } from "@/lib/excel";
import { buildOrderFilters } from "@/lib/order-filters";
import { whereSql } from "@/lib/query";

export const runtime = "nodejs";

const ORDER_STATUS_LABELS: Record<string, string> = {
  planned: "待确认",
  confirmed: "待出货",
  shipped: "已出货",
  arrived: "已到港",
  cancelled: "已取消",
};

type ExportOrderRow = {
  orderNo: string;
  orderDate: string;
  customerName: string;
  className: string;
  grade: string;
  application: string;
  quantity: number;
  price: number | null;
  currency: string;
  orderNature: string;
  productionBase: string;
  pic: string;
  destination: string;
  tradeTerms: string;
  paymentMethod: string;
  shipmentMonth: string | null;
  lcTtDate: string | null;
  actualShipmentDate: string | null;
  expectedArrivalDate: string | null;
  contractNo: string;
  invoiceNo: string;
  status: string;
  notes: string;
};

export async function GET(request: Request) {
  try {
    const user = await requireApiUser();
    const { searchParams } = new URL(request.url);
    // 与订单列表共用筛选构造函数，保证「导出当前筛选」口径一致（含日期范围与 14 天内到港）
    const { conditions, params } = buildOrderFilters(searchParams, user);
    const rows = (await getDb().prepare(`
      SELECT ord.order_no AS orderNo, ord.order_date AS orderDate, c.name AS customerName,
        p.class_name AS className, p.grade, p.application, ord.quantity, ord.price, ord.currency,
        ord.order_nature AS orderNature, ord.production_base AS productionBase, ord.pic,
        ord.destination, ord.trade_terms AS tradeTerms, ord.payment_method AS paymentMethod,
        ord.shipment_month AS shipmentMonth, ord.lc_tt_date AS lcTtDate,
        ord.actual_shipment_date AS actualShipmentDate,
        ord.expected_arrival_date AS expectedArrivalDate, ord.contract_no AS contractNo,
        ord.invoice_no AS invoiceNo, ord.status, ord.notes
      FROM orders ord JOIN customers c ON c.id = ord.customer_id
      JOIN products p ON p.id = ord.product_id
      ${whereSql(conditions)} ORDER BY ord.order_date DESC, ord.id DESC
    `).all(...params)) as ExportOrderRow[];
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("订单出货到港");
    worksheet.columns = [...orderExcelColumns];
    for (const row of rows) {
      const amount = row.price !== null && row.price !== undefined
        ? Number((Number(row.quantity) * Number(row.price)).toFixed(2))
        : null;
      worksheet.addRow({
        ...row,
        currency: row.currency === "CNY" ? "RMB" : row.currency,
        amount,
        status: ORDER_STATUS_LABELS[row.status] ?? row.status,
      });
    }
    styleOrderSheet(worksheet);
    const buffer = await workbook.xlsx.writeBuffer();
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": `attachment; filename=orders-${new Date().toISOString().slice(0, 10)}.xlsx`,
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
