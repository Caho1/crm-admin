import ExcelJS from "exceljs";
import { handleApiError, requireApiUser } from "@/lib/api";
import { orderExcelColumns, styleOrderSheet } from "@/lib/excel";

export const runtime = "nodejs";

export async function GET() {
  try {
    await requireApiUser();
    const workbook = new ExcelJS.Workbook();
    const worksheet = workbook.addWorksheet("订单导入模板");
    worksheet.columns = [...orderExcelColumns];
    worksheet.addRow({
      // 订单编号留空做示范：导入时会自动落成这条订单的编号
      productionBase: "LCC",
      currency: "USD",
      orderNature: "成熟",
      pic: "刘晖",
      orderDate: "2026-07-01",
      customerName: "BEST GAIN",
      className: "PP",
      grade: "H1500",
      quantity: 24,
      price: 1230,
      amount: 29520,
      destination: "HONGKONG",
      tradeTerms: "CFR",
      paymentMethod: "TT AD",
      lcTtDate: "2026-06-10",
      actualShipmentDate: "2026-07-09",
      expectedArrivalDate: "2026-07-19",
      contractNo: "20971598",
      invoiceNo: "40279319",
      application: "HOMO 사출",
      notes: "南通基地",
      status: "已出货",
      shipmentMonth: "2026-07",
    });
    styleOrderSheet(worksheet);
    const buffer = await workbook.xlsx.writeBuffer();
    return new Response(new Uint8Array(buffer), {
      headers: {
        "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        "Content-Disposition": "attachment; filename=order-import-template.xlsx",
      },
    });
  } catch (error) {
    return handleApiError(error);
  }
}
