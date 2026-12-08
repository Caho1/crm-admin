import assert from "node:assert/strict";
import test, { after, before, beforeEach, describe } from "node:test";
import Database from "better-sqlite3";
import { cleanupFixture, createOrder, db as apiDb, invoke, resetFixture, setupFixture } from "../../tests/local-fixture";
import { buildOrderFilters } from "./order-filters";
import { whereSql } from "./query";
import type { SessionUser } from "./types";
import { orderPatchSchema } from "./validation";

const admin: SessionUser = { id: 1, username: "admin", name: "Admin", role: "admin", status: "active" };

function fixture() {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE customers (id INTEGER, name TEXT, owner_id INTEGER, deleted_at TEXT);
    CREATE TABLE products (id INTEGER, grade TEXT, class_name TEXT, application TEXT);
    CREATE TABLE customer_members (customer_id INTEGER, user_id INTEGER);
    CREATE TABLE orders (
      id INTEGER, customer_id INTEGER, product_id INTEGER, currency TEXT, order_nature TEXT,
      production_base TEXT, status TEXT, order_no TEXT, contract_no TEXT, invoice_no TEXT,
      destination TEXT, pic TEXT, notes TEXT, lc_tt_date TEXT, actual_shipment_date TEXT,
      expected_arrival_date TEXT, order_date TEXT, deleted_at TEXT
    );
    INSERT INTO customers VALUES (1, 'Example', 1, NULL), (2, 'Other', 2, NULL), (3, 'Deleted', 1, '2026-01-01');
    INSERT INTO products VALUES
      (1, 'A', 'PP', 'HOMO 사출'),
      (2, 'LDF260GG', 'LDPE', '필름'),
      (3, 'BS-115', 'HDPE', 'PE분리막');
  `);
  const insert = db.prepare(`
    INSERT INTO orders (
      id, customer_id, product_id, currency, order_nature, production_base, status, order_no,
      contract_no, invoice_no, destination, pic, notes, lc_tt_date, actual_shipment_date,
      expected_arrival_date, order_date, deleted_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '2026-09-20', ?)
  `);
  insert.run(1, 1, 1, "USD", "成熟", "TITAN", "planned", "SO-1", "C-100", "", "HONGKONG", "Alice", "南通基地", null, null, null, null);
  insert.run(2, 1, 2, "USD", "开发", "LCC", "shipped", "SO-2", "C-200", "INV-2", "SHANGHAI", "Bob", "江苏基地", "2026-09-22", "2026-09-25", "2026-10-01", null);
  insert.run(3, 1, 3, "CNY", "成熟", "H&L", "shipped", "SO-3", "C-300", "", "HUANGPU", "Charlie", "佛山基地", "", "2026-09-26", "2026-10-05", null);
  insert.run(4, 1, 1, "CNY", "开发", "TITAN", "planned", "SO-4", "C-400", "INV-4", "YANTIAN", "Dana", "", "2026-09-23", "", null, null);
  insert.run(5, 2, 2, "KRW", "成熟", "LCC", "planned", "SO-5", "C-500", "INV-5", "BUSAN", "", "", "2026-09-21", "2026-09-28", "2026-10-02", null);
  insert.run(6, 2, 1, "HKD", "", "", "planned", "SO-6", "", "", "", "", "", null, null, null, null);
  insert.run(7, 1, 1, "USD", "成熟", "TITAN", "planned", "SO-7", "", "", "", "", "", null, null, null, "2026-09-20");
  insert.run(8, 3, 1, "USD", "成熟", "TITAN", "planned", "SO-8", "", "", "", "", "", null, null, null, null);
  return db;
}

function ids(db: Database.Database, searchParams: URLSearchParams, user = admin) {
  const { conditions, params } = buildOrderFilters(searchParams, user);
  return (db.prepare(`SELECT ord.id FROM orders ord JOIN customers c ON c.id = ord.customer_id
    JOIN products p ON p.id = ord.product_id ${whereSql(conditions)} ORDER BY ord.id`)
    .all(...params) as Array<{ id: number }>).map((row) => row.id);
}

test("four quick filters support all 16 combinations, with OR within dimensions and AND across them", () => {
  const db = fixture();
  try {
    const options = [["currency", "USD"], ["currency", "CNY"], ["orderNature", "成熟"], ["orderNature", "开发"]];
    const orders = [
      [1, "USD", "成熟"], [2, "USD", "开发"], [3, "CNY", "成熟"],
      [4, "CNY", "开发"], [5, "KRW", "成熟"], [6, "HKD", ""],
    ];
    for (let mask = 0; mask < 16; mask++) {
      const selected = options.filter((_, index) => mask & (1 << index));
      const currencies = selected.filter(([key]) => key === "currency").map(([, value]) => value);
      const natures = selected.filter(([key]) => key === "orderNature").map(([, value]) => value);
      const expected = orders.filter(([, currency, nature]) =>
        (!currencies.length || currencies.includes(String(currency))) &&
        (!natures.length || natures.includes(String(nature)))).map(([id]) => id);
      assert.deepEqual(ids(db, new URLSearchParams(selected)), expected, `selection ${mask}`);
    }
  } finally { db.close(); }
});

test("multi-select composes with status/search and preserves access rules and legacy links", () => {
  const db = fixture();
  try {
    assert.deepEqual(ids(db, new URLSearchParams("currency=USD")), [1, 2]);
    assert.deepEqual(ids(db, new URLSearchParams("currency=USD&currency=CNY&status=shipped&q=Example")), [2, 3]);
    assert.deepEqual(ids(db, new URLSearchParams("currency=CNY&orderNature=成熟&status=planned")), []);
    assert.deepEqual(ids(db, new URLSearchParams("currency=USD&currency=USD&currency=")), [1, 2]);
    assert.deepEqual(ids(db, new URLSearchParams({ currency: "USD') OR 1=1 --" })), []);
    const member: SessionUser = { ...admin, id: 2, role: "user" };
    assert.deepEqual(ids(db, new URLSearchParams("currency=USD&orderNature=成熟"), member), []);
    db.prepare("INSERT INTO customer_members VALUES (1, 2)").run();
    assert.deepEqual(ids(db, new URLSearchParams("currency=USD&orderNature=成熟"), member), [1]);
  } finally { db.close(); }
});

test("extended search, productionBase, className, and progress filters work cleanly", () => {
  const db = fixture();
  try {
    // q matches notes, application, and production_base
    assert.deepEqual(ids(db, new URLSearchParams({ q: "南通基地" })), [1]);
    assert.deepEqual(ids(db, new URLSearchParams({ q: "PE분리막" })), [3]);
    assert.deepEqual(ids(db, new URLSearchParams({ q: "H&L" })), [3]);
    // productionBase multi-select
    assert.deepEqual(ids(db, new URLSearchParams("productionBase=TITAN")), [1, 4]);
    assert.deepEqual(ids(db, new URLSearchParams("productionBase=TITAN&productionBase=H%26L")), [1, 3, 4]);
    // className multi-select
    assert.deepEqual(ids(db, new URLSearchParams("className=LDPE")), [2, 5]);
    assert.deepEqual(ids(db, new URLSearchParams("className=LDPE&className=HDPE")), [2, 3, 5]);
    // progress single & combined (AND across progress conditions)
    assert.deepEqual(ids(db, new URLSearchParams("progress=unpaid")), [1, 3, 6]);
    assert.deepEqual(ids(db, new URLSearchParams("progress=unshipped")), [1, 4, 6]);
    assert.deepEqual(ids(db, new URLSearchParams("progress=uninvoiced")), [1, 3, 6]);
    assert.deepEqual(ids(db, new URLSearchParams("progress=unpaid&progress=unshipped")), [1, 6]);
    assert.deepEqual(ids(db, new URLSearchParams("progress=unpaid&productionBase=H%26L")), [3]);
    // empty and invalid progress values
    assert.deepEqual(ids(db, new URLSearchParams("progress=")), [1, 2, 3, 4, 5, 6]);
    assert.deepEqual(ids(db, new URLSearchParams({ progress: "unpaid') OR 1=1 --" })), []);
  } finally { db.close(); }
});

test("orderPatchSchema preserves omitted fields and validates partial updates", () => {
  const partial = orderPatchSchema.parse({ invoiceNo: " 40343451 ", actualShipmentDate: "2026-09-22" });
  assert.equal(partial.invoiceNo, "40343451");
  assert.equal(partial.actualShipmentDate, "2026-09-22");
  assert.equal(partial.notes, undefined);
  assert.equal(partial.lcTtDate, undefined);
  assert.equal(partial.price, undefined);
  assert.equal(partial.quantity, undefined);

  const cleared = orderPatchSchema.parse({ lcTtDate: "", price: "", notes: null, quantity: 9.375 });
  assert.equal(cleared.lcTtDate, null);
  assert.equal(cleared.price, null);
  assert.equal(cleared.notes, "");
  assert.equal(cleared.quantity, 9.375);

  assert.throws(() => orderPatchSchema.parse({ actualShipmentDate: "2026/09/22" }));
  assert.throws(() => orderPatchSchema.parse({ quantity: 0 }));
  assert.throws(() => orderPatchSchema.parse({ price: -1 }));
});

describe("orders API sorting, summary, application column, and PATCH quick edit", () => {
  before(setupFixture);
  beforeEach(resetFixture);
  after(cleanupFixture);

  test("GET /api/orders returns application, full filtered summary independent of pagination, and safe sorting", async () => {
    await apiDb.prepare("UPDATE products SET application = 'HOMO 사출' WHERE id = 1").run();
    await createOrder("O-1", {
      orderDate: "2026-09-01",
      quantity: 9.375,
      price: 1400,
      currency: "USD",
      productionBase: "TITAN",
      orderNature: "成熟",
      contractNo: "HC-100",
      lcTtDate: "2026-09-05",
      notes: "南通基地",
    });
    await createOrder("O-2", {
      orderDate: "2026-09-05",
      quantity: 16.5,
      price: 9000,
      currency: "CNY",
      productionBase: "LCC",
      orderNature: "开发",
      contractNo: "20981160",
      notes: "江苏基地",
    });
    await createOrder("O-3", {
      orderDate: "2026-09-03",
      quantity: 33,
      price: 1350,
      currency: "USD",
      productionBase: "H&L",
      orderNature: "成熟",
      contractNo: "20100272",
      actualShipmentDate: "2026-09-15",
      invoiceNo: "INV-3",
    });

    const { GET } = await import("../app/api/orders/route");
    const resSorted = await invoke(GET, "/api/orders?sortBy=quantity&sortOrder=asc&page=1&pageSize=5", 1);
    assert.equal(resSorted.status, 200);
    const payload = await resSorted.json();
    assert.deepEqual(payload.data.map((r: { orderNo: string }) => r.orderNo), ["O-1", "O-2", "O-3"]);
    assert.equal(payload.data[0].application, "HOMO 사출");
    assert.equal(payload.meta.summary.totalQuantity, 58.875);
    assert.deepEqual(payload.meta.summary.amountByCurrency, [
      { currency: "USD", count: 2, quantity: 42.375, amount: 57675 },
      { currency: "CNY", count: 1, quantity: 16.5, amount: 148500 },
    ]);

    // Verify summary is independent of pagination (6 orders across 2 pages of size 5)
    for (const i of [4, 5, 6]) {
      await createOrder(`O-${i}`, { orderDate: `2026-09-0${i}`, quantity: 10, price: 100, currency: "USD" });
    }
    const resPage2 = await invoke(GET, "/api/orders?page=2&pageSize=5", 1);
    const page2Payload = await resPage2.json();
    assert.equal(page2Payload.data.length, 1);
    assert.equal(page2Payload.meta.total, 6);
    assert.equal(page2Payload.meta.summary.totalQuantity, 88.875);

    // Filtering by progress=unpaid narrows both rows and summary
    const resUnpaid = await invoke(GET, "/api/orders?progress=unpaid&productionBase=LCC&productionBase=H%26L&sortBy=orderDate&sortOrder=desc", 1);
    const unpaidPayload = await resUnpaid.json();
    assert.deepEqual(unpaidPayload.data.map((r: { orderNo: string }) => r.orderNo), ["O-2", "O-3"]);
    assert.equal(unpaidPayload.meta.summary.totalQuantity, 49.5);

    // Invalid sortBy falls back safely to default order (orderDate DESC, id DESC)
    const resFallback = await invoke(GET, "/api/orders?sortBy=drop_table;--;", 1);
    assert.equal(resFallback.status, 200);
    const fallbackPayload = await resFallback.json();
    assert.equal(fallbackPayload.data[0].orderNo, "O-6");
  });

  test("PATCH /api/orders/[id] updates only supplied fields, enforces permissions, and writes audit log", async () => {
    const created = await (await createOrder("PATCH-1", {
      quantity: 10,
      price: 1200,
      contractNo: "OLD-CONTRACT",
      notes: "keep me",
    })).json();
    const id = created.data.id as number;
    const { PATCH } = await import("../app/api/orders/[id]/route");
    const context = { params: Promise.resolve({ id: String(id) }) };

    // View-only collaborator cannot PATCH
    await apiDb.prepare("INSERT INTO customer_members (customer_id, user_id, access) VALUES (1, 3, 'view')").run();
    const forbidden = await invoke(
      (req) => PATCH(req, context),
      `/api/orders/${id}`,
      3,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ invoiceNo: "INV-X" }) },
    );
    assert.equal(forbidden.status, 403);

    // Empty PATCH returns 422
    const empty = await invoke(
      (req) => PATCH(req, context),
      `/api/orders/${id}`,
      1,
      { method: "PATCH", headers: { "Content-Type": "application/json" }, body: JSON.stringify({}) },
    );
    assert.equal(empty.status, 422);

    // Valid partial PATCH updates only supplied fields and recalculates amount when quantity changes
    const patched = await invoke(
      (req) => PATCH(req, context),
      `/api/orders/${id}`,
      1,
      {
        method: "PATCH",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          actualShipmentDate: "2026-09-28",
          invoiceNo: " 40351751 ",
          quantity: 9.375,
          status: "shipped",
        }),
      },
    );
    assert.equal(patched.status, 200);
    const patchedBody = await patched.json();
    assert.equal(patchedBody.data.id, id);
    assert.equal(patchedBody.data.actualShipmentDate, "2026-09-28");
    assert.equal(patchedBody.data.invoiceNo, "40351751");
    assert.equal(patchedBody.data.quantity, 9.375);
    assert.equal(patchedBody.data.amount, 11250);
    assert.equal(patchedBody.data.status, "shipped");

    // Untouched fields are preserved
    const stored = await apiDb
      .prepare("SELECT contract_no, notes, invoice_no, actual_shipment_date, quantity, status FROM orders WHERE id = ?")
      .get(id) as Record<string, unknown>;
    assert.deepEqual(stored, {
      contract_no: "OLD-CONTRACT",
      notes: "keep me",
      invoice_no: "40351751",
      actual_shipment_date: "2026-09-28",
      quantity: 9.375,
      status: "shipped",
    });

    // Audit log recorded
    const audit = await apiDb
      .prepare("SELECT action, entity_type, entity_id, summary FROM audit_logs WHERE entity_type = 'order' AND entity_id = ? ORDER BY id DESC LIMIT 1")
      .get(id) as { action: string; entity_type: string; entity_id: number; summary: string };
    assert.equal(audit.action, "update");
    assert.match(audit.summary, /PATCH-1/);
  });
});
