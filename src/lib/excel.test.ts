import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import ExcelJS from "exceljs";
import {
  REQUIRED_ORDER_FIELDS,
  buildHeaderMapping,
  cellToText,
  cellValue,
  detectHeaderRow,
  detectTrailingNotesColumn,
  normalizeHeader,
  orderExcelColumns,
  parseExcelDate,
  parseExcelNumber,
  parseShipmentMonth,
  readRowTexts,
  readUploadWorksheet,
  styleOrderSheet,
} from "./excel";
import { orderSchema } from "./validation";

test("date formats and Excel serials normalize without rolling invalid dates forward", () => {
  for (const value of ["2026-09-28", "2026/9/28", "2026.9.28", "2026年9月28日", "28/09/2026", "09/28/2026", "28-Sep-2026", "September 28, 2026", "20260928", "2026-09-28T00:00:00Z", 46293]) {
    assert.equal(parseExcelDate(value), "2026-09-28", String(value));
  }
  assert.equal(parseExcelDate("03/04/2026"), "2026-04-03");
  assert.equal(parseExcelDate("2024-02-29"), "2024-02-29");
  for (const value of ["2026-02-31", "2026-02-29", "2026/13/01", "31/04/2026", "not a date", new Date(NaN), 60]) assert.equal(parseExcelDate(value), null);
  assert.equal(parseExcelDate(0, true), "1904-01-01");
  assert.equal(parseShipmentMonth("13月", "2026-01-01"), null);
  assert.equal(parseShipmentMonth("2026/9", null), "2026-09");
});

test("blank prices remain null, explicit zero is kept, invalid text is rejected", () => {
  const price = orderSchema.shape.price;
  for (const value of [null, undefined, "", "  "]) {
    assert.equal(parseExcelNumber(value), null);
    assert.equal(price.parse(value), null);
  }
  assert.equal(price.parse(0), 0);
  assert.equal(parseExcelNumber("1,234.50"), 1234.5);
  assert.equal(price.safeParse(-1).success, false);
  assert.equal(price.safeParse("abc").success, false);
});

test("CSV reader preserves identifiers, blanks and dates for strict validation", async () => {
  const sheet = await readUploadWorksheet(new File(["Order No.,Order Date,Price\n00012,2026-02-31,\n"], "orders.csv"));
  assert.equal(sheet!.getRow(2).getCell(1).value, "00012");
  assert.equal(sheet!.getRow(2).getCell(2).value, "2026-02-31");
  assert.equal(parseExcelNumber(sheet!.getRow(2).getCell(3).value), null);
  await assert.rejects(readUploadWorksheet(new File(["broken workbook"], "broken.xlsx")));
});

test("preview and import share rich text, hyperlink, formula and typed value parsing", () => {
  const formatted = { richText: [{ text: " Synthetic", font: { bold: true } }, { text: " Customer " }] };
  assert.equal(cellValue(formatted), " Synthetic Customer ");
  assert.equal(cellToText(formatted), "Synthetic Customer");
  assert.equal(cellValue({ text: "Synthetic Grade", hyperlink: "https://example.invalid/" }), "Synthetic Grade");
  assert.equal(cellValue({ formula: "1+1", result: 2 }), 2);
  assert.equal(cellValue({ formula: "NA()", result: { error: "#N/A" } }), null);
  const date = new Date("2026-10-01T00:00:00Z");
  assert.equal(cellValue({ formula: "TODAY()", result: date }), date);
  assert.equal(cellToText({ formula: "TODAY()", result: date }), "2026-10-01");
  for (const value of [null, undefined, "", 0, 12.5, true, "plain text"]) {
    assert.equal(cellValue(value), value);
    assert.equal(cellToText(value), String(value ?? ""));
  }
});

test("normalizeHeader strips compound unit suffixes and maps all client Chinese headers", () => {
  assert.equal(normalizeHeader("单价（USD/MT)"), "单价");
  assert.equal(normalizeHeader("单价(RMB/吨)"), "单价");
  assert.equal(normalizeHeader("数量（吨）"), "数量");
  assert.equal(normalizeHeader("USD/MT"), "usdmt");
  assert.equal(normalizeHeader("USD"), "usd");

  const headers = [
    "供应基地", "合同性质", "订单性质", "P.I.C", "合同日期", "客户名称", "分类", "型号",
    "数量（吨）", "单价（USD/MT)", "港口", "付款条款", "付款方式", "付款日期",
    "ETD", "ETA", "合同号码", "发票号码", "应用方向",
  ];
  const { mapping } = buildHeaderMapping(headers);
  assert.deepEqual(mapping, {
    productionBase: 1,
    currency: 2,
    orderNature: 3,
    pic: 4,
    orderDate: 5,
    customerName: 6,
    className: 7,
    grade: 8,
    quantity: 9,
    price: 10,
    destination: 11,
    tradeTerms: 12,
    paymentMethod: 13,
    lcTtDate: 14,
    actualShipmentDate: 15,
    expectedArrivalDate: 16,
    contractNo: 17,
    invoiceNo: 18,
    application: 19,
  });

  // Additional Chinese aliases resolve to their target fields
  const extra = buildHeaderMapping(["供应厂", "币别", "目的港口", "贸易方式", "收付款日期", "应用领域"]);
  assert.equal(extra.mapping.productionBase, 1);
  assert.equal(extra.mapping.currency, 2);
  assert.equal(extra.mapping.destination, 3);
  assert.equal(extra.mapping.tradeTerms, 4);
  assert.equal(extra.mapping.lcTtDate, 5);
  assert.equal(extra.mapping.application, 6);
});

test("orderExcelColumns round-trips through buildHeaderMapping and preserves 3-decimal quantity format", () => {
  const { mapping } = buildHeaderMapping(orderExcelColumns.map((col) => col.header));
  for (const col of orderExcelColumns) {
    if (col.key === "amount") continue;
    assert.ok(mapping[col.key], `exported column ${col.header} (${col.key}) should auto-map on re-import`);
  }
  const workbook = new ExcelJS.Workbook();
  const sheet = workbook.addWorksheet("Orders");
  sheet.columns = [...orderExcelColumns];
  sheet.addRow({ quantity: 9.375, price: 10020, amount: 93937.5 });
  styleOrderSheet(sheet);
  assert.equal(sheet.getColumn("quantity").numFmt, "#,##0.###");
  assert.equal(sheet.getColumn("price").numFmt, "#,##0.00");
  assert.equal(sheet.getColumn("amount").numFmt, "#,##0.00");
});

const CLIENT_CSV_FIXTURE = [
  ",供应基地,合同性质,P.I.C,合同日期,客户名称,分类,型号,数量（吨）,单价（USD/MT),港口,付款条款,付款方式,付款日期,ETD,ETA,合同号码,发票号码,应用方向,",
  ",TITAN,USD,测试跟进人,2026-09-01,ALPHA CORP,LD,SYN-LD260,17.5,1460,PORT-A,CIF,TT AD,,,,CT-2026-001,,필름,",
  ",TITAN,USD,,2026-09-29,BETA PLASTICS ,LDPE,SYN-LD260,75,1600,PORT-B,CIF,LC 60D,2026-10-05,,,CT-2026-002,,필름,",
  ",LCC,USD,,2026-09-02,GAMMA CHEM,PIA,SYN-PIA,20,1230,PORT-C,CIF,TT AD,2026-09-11,2026-09-29,2026-10-06,CT-2026-003,INV-90001,PIA,",
  ",LCC,USD,,2026-09-02,GAMMA CHEM,PIA,SYN-PIA,20,1230,PORT-C,CIF,TT AD,2026-09-11,2026-09-29,2026-10-06,CT-2026-003,INV-90001,PIA,",
  ",H&L,RMB,,2026-09-09,DELTA TRADING (SH),LD,SYN-XJ800,48,10513,PORT-D,CIF,TT 30,N/A,2026-09-19,2099-10-02,CT-2026-004,INV-90002,NaN,",
  ",LCC,RMB,,2026-10-15,DELTA TRADING (SH),LDPE,SYN-XL25KG,9.375,10020,PORT-D ,CFR,TT 30,N/A,2026-10-29,2026-11-04, CT-2026-005,INV-90003,PE ,",
  ",H&L,RMB ,,2026-10-20,DELTA TRADING (SH),PP,SYN-PP560,16,9750,PORT-D ,CIF,TT 30,N/A,2026-10-26,2026-11-01,CT-2026-006,INV-90004,RANDOM 투명PP,",
  ",TITAN,RMB,,2026-10-22,DELTA TRADING (SH),PP,SYN-PP198,24,1630,PORT-D,CIF,TT 90D,N/A,2026-10-30,2026-11-09,CT-2026-007,INV-90005,RANDOM 투명PP,",
  ",TITAN,USD,,2026-09-01,OMEGA SCI & TECH CO LTD,PP,SYN-PP198,99,1520,PORT-E,CIF,LC 90D,2026-09-16,2026-10-03,2026-10-11,CT-2026-008,INV-90006,RANDOM 투명PP,",
  ",TITAN,USD,,2026-10-22,\"OMEGA SCI. AND TECH.CO.,LTD.\",PP,SYN-PP198,33,1630,PORT-E,CIF,LC 90D,2026-11-02,2026-11-20,2026-11-28,CT-2026-009,INV-90007,RANDOM 투명PP,",
  "2026-11-18,LCC,USD,,2026-10-15,EPSILON MATERIALS,HDPE,SYN-HD850,60,1500,PORT-D ,CIF,TT,2026-10-27,2026-11-14,2026-11-20,CT-2026-010,INV-90008,Powder,测试基地A（定制备注）",
].join("\n");

test("client CSV fixture auto-maps all required/optional columns plus trailing notes and preserves 9.375", async () => {
  const sheet = await readUploadWorksheet(new File([CLIENT_CSV_FIXTURE], "synthetic-orders.csv"));
  assert.ok(sheet);
  const detected = detectHeaderRow(sheet);
  assert.equal(detected.row, 1);
  const headers = readRowTexts(sheet, detected.row);
  const { mapping } = buildHeaderMapping(headers);
  for (const field of REQUIRED_ORDER_FIELDS) {
    assert.ok(mapping[field], `required field ${field} must be auto-mapped`);
  }
  assert.equal(mapping.price, 10);
  assert.equal(mapping.productionBase, 2);
  assert.equal(mapping.currency, 3);
  assert.equal(mapping.application, 19);
  assert.equal(detectTrailingNotesColumn(sheet, detected.row, headers, mapping), 20);
  assert.equal(parseExcelNumber(sheet.getRow(7).getCell(mapping.quantity).value), 9.375);
});

describe("orders import/export and customers export API integration", () => {
  let fixture: typeof import("../../tests/local-fixture");

  before(async () => {
    fixture = await import("../../tests/local-fixture");
    await fixture.setupFixture();
  });
  beforeEach(async () => {
    await fixture.resetFixture();
  });
  after(async () => {
    await fixture.cleanupFixture();
  });

  test("client CSV imports end-to-end with non-blocking warnings, smart statuses, H&L dict, NaN cleanup and trailing notes", async () => {
    const { POST } = await import("../app/api/data/orders-import/route");
    const upload = async (extra: Record<string, string> = {}) => {
      const form = new FormData();
      form.set("file", new File([CLIENT_CSV_FIXTURE], "synthetic-orders.csv"));
      for (const [key, value] of Object.entries(extra)) form.set(key, value);
      return fixture.invoke(POST, "/api/data/orders-import", 1, { method: "POST", body: form });
    };

    const previewRes = await upload();
    assert.equal(previewRes.status, 200);
    const preview = (await previewRes.json()).data;
    assert.equal(preview.needsMapping, undefined);
    assert.equal(preview.totalRows, 11);
    assert.equal(preview.onlyMissingReferences, true);

    const warningTypes = new Set((preview.warnings as Array<{ type: string; message: string }>).map((item) => item.type));
    assert.ok(warningTypes.has("grade_class_conflict"), "expected LD vs LDPE grade_class_conflict warning");
    assert.ok(warningTypes.has("currency_price_mismatch"), "expected RMB/1630 currency_price_mismatch warning");
    const currencyWarning = (preview.warnings as Array<{ type: string; message: string }>).find((item) => item.type === "currency_price_mismatch");
    assert.doesNotMatch(currencyWarning!.message, /^第 \d+ 行/);
    assert.ok(warningTypes.has("similar_customer"), "expected OMEGA similar_customer warning");
    assert.ok(warningTypes.has("duplicate_row"), "expected duplicate_row warning");

    const commitRes = await upload({
      commit: "true",
      createCustomers: JSON.stringify(preview.missingCustomers),
      createProducts: JSON.stringify(preview.missingProducts),
    });
    assert.equal(commitRes.status, 200);
    const committed = (await commitRes.json()).data;
    assert.equal(committed.valid, true);
    assert.equal(committed.createCount, 11);

    // 3-decimal quantity & trimmed contractNo & CNY currency
    const decimalOrder = (await fixture.db.prepare(
      "SELECT ord.quantity, ord.currency, ord.contract_no AS contractNo, ord.status FROM orders ord JOIN products p ON p.id = ord.product_id WHERE p.grade = 'SYN-XL25KG'",
    ).get()) as { quantity: number; currency: string; contractNo: string; status: string };
    assert.equal(decimalOrder.quantity, 9.375);
    assert.equal(decimalOrder.currency, "CNY");
    assert.equal(decimalOrder.contractNo, "CT-2026-005");
    assert.equal(decimalOrder.status, "arrived");

    // Trailing space on "RMB " normalized to CNY
    const rmbSpaceOrder = (await fixture.db.prepare(
      "SELECT ord.currency FROM orders ord JOIN products p ON p.id = ord.product_id WHERE p.grade = 'SYN-PP560'",
    ).get()) as { currency: string };
    assert.equal(rmbSpaceOrder.currency, "CNY");

    // Literal "NaN" in application treated as blank, and future ETA with ETD -> shipped
    const xj800 = (await fixture.db.prepare(
      "SELECT p.application, ord.status, ord.production_base AS productionBase FROM orders ord JOIN products p ON p.id = ord.product_id WHERE p.grade = 'SYN-XJ800'",
    ).get()) as { application: string; status: string; productionBase: string };
    assert.equal(xj800.application, "");
    assert.equal(xj800.status, "shipped");
    assert.equal(xj800.productionBase, "H&L");

    // Smart status inference: no dates -> planned; lcTtDate only -> confirmed
    const plannedOrder = (await fixture.db.prepare(
      "SELECT status FROM orders WHERE contract_no = 'CT-2026-001'",
    ).get()) as { status: string };
    assert.equal(plannedOrder.status, "planned");
    const confirmedOrder = (await fixture.db.prepare(
      "SELECT status FROM orders WHERE contract_no = 'CT-2026-002'",
    ).get()) as { status: string };
    assert.equal(confirmedOrder.status, "confirmed");

    // Trailing untitled column mapped to notes while leading stray date ignored
    const remarkOrder = (await fixture.db.prepare(
      "SELECT notes FROM orders WHERE contract_no = 'CT-2026-010'",
    ).get()) as { notes: string };
    assert.equal(remarkOrder.notes, "测试基地A（定制备注）");

    // Both LD and LDPE preserved literally without silent mutation
    const ldfClasses = (await fixture.db.prepare(
      "SELECT class_name AS className FROM products WHERE grade = 'SYN-LD260' ORDER BY class_name",
    ).all()) as Array<{ className: string }>;
    assert.deepEqual(ldfClasses.map((row) => row.className), ["LD", "LDPE"]);

    // Unseen production base H&L auto-inserted into dict_items
    const hlDict = (await fixture.db.prepare(
      "SELECT code, label FROM dict_items WHERE type = 'production_base' AND code = 'H&L'",
    ).get()) as { code: string; label: string } | undefined;
    assert.deepEqual(hlDict, { code: "H&L", label: "H&L" });

    // Exported workbook preserves 9.375, RMB display, amount, and Chinese headers
    const { GET: exportOrders } = await import("../app/api/data/orders-export/route");
    const exportRes = await fixture.invoke(exportOrders, "/api/data/orders-export", 1);
    assert.equal(exportRes.status, 200);
    const exportWb = new ExcelJS.Workbook();
    await exportWb.xlsx.load(Buffer.from(await exportRes.arrayBuffer()) as never);
    const exportSheet = exportWb.worksheets[0];
    assert.equal(exportSheet.rowCount - 1, 11);
    const exportHeaders = readRowTexts(exportSheet, 1);
    assert.ok(exportHeaders.includes("订单性质"));
    assert.ok(exportHeaders.includes("合同性质"));
    assert.ok(exportHeaders.includes("供应基地"));
    assert.ok(exportHeaders.includes("金额"));
    const gradeIdx = exportHeaders.indexOf("型号") + 1;
    const qtyIdx = exportHeaders.indexOf("数量（吨）") + 1;
    const curIdx = exportHeaders.indexOf("合同性质") + 1;
    let foundDecimalRow = false;
    for (let r = 2; r <= exportSheet.rowCount; r += 1) {
      if (cellToText(exportSheet.getRow(r).getCell(gradeIdx).value) === "SYN-XL25KG") {
        foundDecimalRow = true;
        assert.equal(exportSheet.getRow(r).getCell(qtyIdx).value, 9.375);
        assert.equal(exportSheet.getRow(r).getCell(curIdx).value, "RMB");
      }
    }
    assert.equal(foundDecimalRow, true);
  });

  test("customers-export enforces scope, filters, styling and aggregated metrics", async () => {
    await fixture.db.prepare(
      "INSERT OR IGNORE INTO dict_items (type, code, label, label_en, label_ko, sort_order) VALUES ('customer_category', 'factory', '工厂', 'Factory', '공장', 10)",
    ).run();
    await fixture.db.prepare(
      "UPDATE customers SET short_name = 'Syn', name_en = 'Synthetic Co.', category = 'factory', industry = '包装', country = '中国', region = '广东', pic = '刘晖', pic2 = '金载敏', material_models = 'PP-H1500', status = 'active', address = '南通', description = '核心客户' WHERE id = 1",
    ).run();
    await fixture.createOrder("ORD-1", { customerId: 1, quantity: 9.375, orderDate: "2026-10-15" });
    await fixture.createOrder("ORD-2", { customerId: 2, quantity: 20, orderDate: "2026-10-20" });
    await fixture.db.prepare(
      "INSERT INTO visits (report_no, title, customer_id, visit_date, status, created_by) VALUES ('VR-1', '拜访', 1, '2026-10-18', 'completed', 1)",
    ).run();

    const { GET: exportCustomers } = await import("../app/api/data/customers-export/route");
    const parseExport = async (path: string, userId = 1) => {
      const response = await fixture.invoke(exportCustomers, path, userId);
      assert.equal(response.status, 200);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(Buffer.from(await response.arrayBuffer()) as never);
      return wb.worksheets[0];
    };

    const adminSheet = await parseExport("/api/data/customers-export", 1);
    assert.equal(adminSheet.rowCount - 1, 2);
    assert.equal(adminSheet.views[0]?.state, "frozen");
    assert.ok(adminSheet.autoFilter);
    assert.deepEqual(readRowTexts(adminSheet, 1), [
      "客户名称", "简称", "英文名称", "客户分类", "使用材料型号", "行业", "国家", "地区",
      "跟进人(P.I.C)", "负责人", "订单数", "累计吨数", "最近下单", "最近拜访", "状态", "地址", "客户简介",
    ]);

    // Scope isolation: user 2 owns customer 1 only; user 5 sees none
    const user2Sheet = await parseExport("/api/data/customers-export", 2);
    assert.equal(user2Sheet.rowCount - 1, 1);
    const row = user2Sheet.getRow(2);
    assert.equal(row.getCell(1).value, "Synthetic Customer");
    assert.equal(row.getCell(4).value, "工厂");
    assert.equal(row.getCell(9).value, "刘晖、金载敏");
    assert.equal(row.getCell(11).value, 1);
    assert.equal(row.getCell(12).value, 9.375);
    assert.equal(row.getCell(13).value, "2026-10-15");
    assert.equal(row.getCell(14).value, "2026-10-18");
    assert.equal(row.getCell(15).value, "活跃客户");

    const user5Sheet = await parseExport("/api/data/customers-export", 5);
    assert.equal(user5Sheet.rowCount - 1, 0);

    // Filters match /api/customers
    const filtered = await parseExport("/api/data/customers-export?q=Synthetic&status=active&category=factory&industry=包装&ownerId=2&productId=1", 1);
    assert.equal(filtered.rowCount - 1, 1);
    const unmatched = await parseExport("/api/data/customers-export?status=inactive", 1);
    assert.equal(unmatched.rowCount - 1, 0);
  });

  test("warnings also flag USD high price, DB class conflicts, DB similar customers, and preserve orderNature + template round-trip", async () => {
    const { POST } = await import("../app/api/data/orders-import/route");
    const { GET: getTemplate } = await import("../app/api/data/orders-template/route");

    // Seed DB with an existing customer and grade to test vs-DB warnings
    await fixture.db.prepare("INSERT INTO customers (name, owner_id, created_by) VALUES ('OMEGA SCI & TECH CO LTD', 1, 1)").run();
    await fixture.db.prepare("INSERT INTO products (class_name, grade) VALUES ('LD', 'SYN-LD201')").run();

    const csv = [
      "供应基地,合同性质,订单性质,合同日期,客户名称,分类,型号,数量（吨）,单价（USD/MT)",
      "LCC,USD,开发,2026-10-01,\"OMEGA SCI. AND TECH.CO.,LTD.\",LDPE,SYN-LD201,12.125,6500",
    ].join("\n");

    const upload = async (extra: Record<string, string> = {}) => {
      const form = new FormData();
      form.set("file", new File([csv], "db-warnings.csv"));
      for (const [key, value] of Object.entries(extra)) form.set(key, value);
      return fixture.invoke(POST, "/api/data/orders-import", 1, { method: "POST", body: form });
    };

    const preview = (await (await upload()).json()).data;
    const warningTypes = new Set((preview.warnings as Array<{ type: string }>).map((item) => item.type));
    assert.ok(warningTypes.has("grade_class_conflict"), "expected vs-DB grade_class_conflict warning");
    assert.ok(warningTypes.has("currency_price_mismatch"), "expected USD > 5000 currency_price_mismatch warning");
    assert.ok(warningTypes.has("similar_customer"), "expected vs-DB similar_customer warning");

    const commitRes = await upload({
      commit: "true",
      createCustomers: JSON.stringify(preview.missingCustomers),
      createProducts: JSON.stringify(preview.missingProducts),
    });
    assert.equal((await commitRes.json()).data.createCount, 1);

    const saved = (await fixture.db.prepare(
      "SELECT currency, order_nature AS orderNature, quantity FROM orders ORDER BY id DESC LIMIT 1",
    ).get()) as { currency: string; orderNature: string; quantity: number };
    assert.deepEqual(saved, { currency: "USD", orderNature: "开发", quantity: 12.125 });

    // Template download returns a valid workbook whose columns auto-map cleanly
    const templateRes = await fixture.invoke(getTemplate, "/api/data/orders-template", 1);
    assert.equal(templateRes.status, 200);
    const tplWb = new ExcelJS.Workbook();
    await tplWb.xlsx.load(Buffer.from(await templateRes.arrayBuffer()) as never);
    const tplSheet = tplWb.worksheets[0];
    const tplHeaders = readRowTexts(tplSheet, 1);
    assert.ok(tplHeaders.includes("订单性质"));
    assert.ok(tplHeaders.includes("合同性质"));
    const tplQtyCol = tplHeaders.indexOf("数量（吨）") + 1;
    assert.equal(tplSheet.getRow(2).getCell(tplQtyCol).numFmt, "#,##0.###");
    const { mapping } = buildHeaderMapping(tplHeaders);
    for (const field of REQUIRED_ORDER_FIELDS) assert.ok(mapping[field]);
  });
});
