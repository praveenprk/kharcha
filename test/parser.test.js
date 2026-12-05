// Runs the REAL inline <script> from index.html inside a sandboxed vm context
// (stub document/localStorage/navigator), so these tests exercise the exact
// shipped code — not a hand-copied re-implementation that could drift.
//
// Run with: node test/parser.test.js
"use strict";
const vm = require("vm");
const fs = require("fs");
const path = require("path");
const assert = require("assert");

function extractScript(html) {
  const m = html.match(/<script>([\s\S]*)<\/script>/);
  if (!m) throw new Error("inline <script> block not found in index.html");
  return m[1];
}

function makeSandbox() {
  const store = {};
  const localStorage = {
    getItem: (k) => (Object.prototype.hasOwnProperty.call(store, k) ? store[k] : null),
    setItem: (k, v) => { store[k] = String(v); },
    removeItem: (k) => { delete store[k]; },
  };
  function stubEl() {
    return {
      className: "", innerHTML: "", textContent: "", value: "",
      style: {}, addEventListener() {},
    };
  }
  const elements = {};
  const document = {
    getElementById: (id) => {
      if (!elements[id]) elements[id] = stubEl();
      return elements[id];
    },
  };
  const navigator = {}; // no serviceWorker/share -> both guarded branches skipped
  const sandbox = {
    document, localStorage, navigator, console,
    setTimeout, clearTimeout,
    URL: { createObjectURL: () => "blob:test", revokeObjectURL: () => {} },
    Blob: function Blob() {}, File: function File() {},
    alert: () => {}, prompt: () => null,
    Date, Math, JSON, Object, Array, Number, String, isNaN, parseInt,
    __store: store, // exposed for test introspection only
  };
  vm.createContext(sandbox);
  return sandbox;
}

function loadApp() {
  const htmlPath = path.join(__dirname, "..", "index.html");
  const html = fs.readFileSync(htmlPath, "utf8");
  const script = extractScript(html);
  const sandbox = makeSandbox();
  vm.runInContext(script, sandbox, { filename: "index.html-inline-script.js" });
  return sandbox;
}

let passed = 0, failed = 0;
function test(name, fn) {
  try {
    fn();
    console.log(`  ok  - ${name}`);
    passed++;
  } catch (e) {
    console.log(`FAIL  - ${name}`);
    console.log(`        ${e.message}`);
    failed++;
  }
}

console.log("Kosh parser tests\n");

// --- A: new / expanded categories ---------------------------------------
{
  const app = loadApp();
  test("Maintenance: 'society maintenance' keyword", () => {
    const e = app.parseOne("1200 society maintenance");
    assert.strictEqual(e.category, "Maintenance");
  });
  test("Maintenance: 'plumber' keyword", () => {
    const e = app.parseOne("800 plumber repair");
    assert.strictEqual(e.category, "Maintenance");
  });
  test("Medical (expanded): 'dental'/'dentist' keyword", () => {
    assert.strictEqual(app.parseOne("1500 dentist visit").category, "Medical");
    assert.strictEqual(app.parseOne("900 dental checkup").category, "Medical");
  });
  test("Shopping: 'amazon' keyword", () => {
    const e = app.parseOne("2500 amazon order");
    assert.strictEqual(e.category, "Shopping");
  });
}

// --- B: #once flag --------------------------------------------------------
{
  const app = loadApp();
  test("#once sets kind=once and strips tag from description", () => {
    const e = app.parseOne("12000 dental #once");
    assert.strictEqual(e.kind, "once");
    assert.strictEqual(e.category, "Medical");
    assert.ok(!e.description.toLowerCase().includes("once"), `description was "${e.description}"`);
  });
  test("default (no #once) is recurring", () => {
    const e = app.parseOne("200 auto");
    assert.strictEqual(e.kind, "recurring");
  });
}

// --- C: fallback threshold --------------------------------------------------
{
  const app = loadApp();
  test("unmatched + amount > 500 -> needsCategory (no silent Misc)", () => {
    const e = app.parseOne("900 xyzqpr unknown thing");
    assert.strictEqual(e.needsCategory, true);
    assert.strictEqual(e.category, null);
    assert.strictEqual(e.amount, 900);
  });
  test("unmatched + amount <= 500 -> Miscellaneous, no prompt", () => {
    const e = app.parseOne("300 xyzqpr unknown thing");
    assert.strictEqual(e.needsCategory, false);
    assert.strictEqual(e.category, "Miscellaneous");
  });
  test("boundary: exactly 500 falls to Miscellaneous (> is strict)", () => {
    const e = app.parseOne("500 xyzqpr unknown thing");
    assert.strictEqual(e.category, "Miscellaneous");
    assert.strictEqual(e.needsCategory, false);
  });
}

// --- E: #cc / #transfer -----------------------------------------------------
{
  const app = loadApp();
  test("#cc forces mode=Card on an ordinary expense", () => {
    const e = app.parseOne("3000 swiggy #cc");
    assert.strictEqual(e.mode, "Card");
    assert.strictEqual(e.category, "Food/Swiggy");
    assert.strictEqual(e.entryType, "expense");
  });
  test("#transfer marks entryType=transfer, category=Card Payment, skips fallback prompt", () => {
    const e = app.parseOne("25092 cc bill #transfer");
    assert.strictEqual(e.entryType, "transfer");
    assert.strictEqual(e.category, "Card Payment");
    assert.strictEqual(e.needsCategory, false);
    assert.strictEqual(e.amount, 25092);
  });
  test("transfer entries are excluded from spend totals in render()", () => {
    app.expenses = [
      { id: 1, date: app.today(), description: "Card bill", category: "Card Payment", amount: 25092, mode: "UPI", kind: "recurring", entryType: "transfer" },
      { id: 2, date: app.today(), description: "Swiggy", category: "Food/Swiggy", amount: 500, mode: "Card", kind: "recurring", entryType: "expense" },
    ];
    app.save();
    app.render();
    assert.strictEqual(app.document.getElementById("grandTotal").textContent, app.fmt(500));
  });
}

// --- D: multi-entry input split on "·" --------------------------------------
{
  const app = loadApp();
  test("'200 auto · 12000 dental #once' splits into two correct entries", () => {
    const raw = "200 auto · 12000 dental #once";
    const segments = raw.split("·").map(s => s.trim()).filter(Boolean);
    assert.strictEqual(segments.length, 2);
    const e1 = app.parseOne(segments[0]);
    const e2 = app.parseOne(segments[1]);
    assert.strictEqual(e1.category, "Transport");
    assert.strictEqual(e1.amount, 200);
    assert.strictEqual(e1.kind, "recurring");
    assert.strictEqual(e2.category, "Medical");
    assert.strictEqual(e2.amount, 12000);
    assert.strictEqual(e2.kind, "once");
  });
  test("add() end-to-end: multi-entry input produces 2 expenses, correct total", () => {
    app.expenses = [];
    app.pendingQueue.length = 0;
    app.document.getElementById("inp").value = "200 auto · 500 swiggy";
    app.add();
    assert.strictEqual(app.expenses.length, 2);
    const total = app.expenses.reduce((s, e) => s + e.amount, 0);
    assert.strictEqual(total, 700);
  });
  test("add() with multi-entry where one segment needs a category prompt", () => {
    app.expenses = [];
    app.pendingQueue.length = 0;
    app.document.getElementById("inp").value = "200 auto · 900 xyzqpr unknown thing";
    app.add();
    assert.strictEqual(app.expenses.length, 1, "only the matched segment should be added immediately");
    assert.strictEqual(app.pendingQueue.length, 1, "unmatched >500 segment should be queued, not defaulted to Misc");
    assert.strictEqual(app.pendingQueue[0].amount, 900);
  });
}

// --- Migration: backup before mutating legacy entries -----------------------
{
  const app = loadApp();
  test("migrate() backs up raw storage and adds kind/entryType defaults", () => {
    const legacy = [{ id: 1, date: "01-Jan-2026", description: "Old rent", category: "Rent", amount: 40000, mode: "UPI" }];
    app.__store["pk-kharcha"] = JSON.stringify(legacy);
    delete app.__store["pk-kharcha-schema-v2"];
    app.expenses = legacy;
    app.migrate();
    const backupKeys = Object.keys(app.__store).filter(k => k.startsWith("pk-kharcha-backup-"));
    assert.strictEqual(backupKeys.length, 1, "expected exactly one backup key");
    assert.strictEqual(JSON.parse(app.__store[backupKeys[0]])[0].amount, 40000, "backup must contain the original data");
    assert.strictEqual(app.expenses[0].kind, "recurring");
    assert.strictEqual(app.expenses[0].entryType, "expense");
    assert.strictEqual(app.__store["pk-kharcha-schema-v2"], "1");
  });
  test("migrate() is a no-op (no second backup) once schema flag is set", () => {
    const before = Object.keys(app.__store).filter(k => k.startsWith("pk-kharcha-backup-")).length;
    app.migrate();
    const after = Object.keys(app.__store).filter(k => k.startsWith("pk-kharcha-backup-")).length;
    assert.strictEqual(after, before, "migrate() ran again after the schema flag was already set");
  });
}

// --- Bulk export ---------------------------------------------------------------
{
  const app = loadApp();
  const mk = (id, date, description, amount) => ({ id, date, description, category: "Miscellaneous", amount, mode: "UPI", kind: "recurring", entryType: "expense" });
  app.expenses = [
    mk(1, "05-Dec-2026", "Rapido", 153),
    mk(2, "30-Nov-2026", "Zepto", 738),
    mk(3, "15-Oct-2026", 'Gift "special" box', 500),
    mk(4, "02-Sep-2026", "Wifi", 678),
  ];
  test("monthKeys() returns months newest-first", () => {
    assert.deepStrictEqual(Array.from(app.monthKeys()), ["Dec-2026", "Nov-2026", "Oct-2026", "Sep-2026"]);
  });
  test("bulk selection exports ONE csv with only the selected months", () => {
    app.bulkSel = new Set(["Dec-2026", "Oct-2026"]);
    const csv = app.buildCSV(app.bulkRows());
    const lines = csv.split("\n");
    assert.strictEqual(lines.length, 3); // header + 2 rows
    assert.ok(lines[1].startsWith("05-Dec-2026,"));
    assert.ok(lines[2].startsWith("15-Oct-2026,"));
    assert.ok(!csv.includes("Zepto") && !csv.includes("Wifi"));
  });
  test("bulk csv keeps the same header as single-month export (import-compatible)", () => {
    app.bulkSel = new Set(["Nov-2026"]);
    assert.strictEqual(app.buildCSV(app.bulkRows()).split("\n")[0], app.getCSV().split("\n")[0]);
  });
  test("empty selection -> no csv", () => {
    app.bulkSel = new Set();
    assert.strictEqual(app.buildCSV(app.bulkRows()), null);
  });
  test("bulkName(): single month vs range", () => {
    app.bulkSel = new Set(["Nov-2026"]);
    assert.strictEqual(app.bulkName(), "kosh_Nov-2026.csv");
    app.bulkSel = new Set(["Dec-2026", "Sep-2026"]);
    assert.strictEqual(app.bulkName(), "kosh_Sep-2026_to_Dec-2026.csv");
  });
  test("description with embedded quotes round-trips through export -> splitCSVLine", () => {
    app.bulkSel = new Set(["Oct-2026"]);
    const row = app.buildCSV(app.bulkRows()).split("\n")[1];
    const cols = Array.from(app.splitCSVLine(row));
    assert.strictEqual(cols[1], 'Gift "special" box');
    assert.strictEqual(cols[3], "500");
  });
  test("bulk-exported csv re-imports cleanly (all rows matched)", () => {
    app.bulkSel = new Set(app.monthKeys());
    const csv = app.buildCSV(app.bulkRows()).replace(/,recurring,/g, ",once,");
    let msg = "";
    app.alert = (m) => { msg = m; };
    const FR = function () { this.readAsText = () => { this.result = csv; this.onload(); }; };
    app.FileReader = FR;
    app.importCSV({});
    assert.ok(/Updated 4 row/.test(msg) && !/unmatched/.test(msg), msg);
    assert.ok(app.expenses.every(e => e.kind === "once"));
  });
}

console.log(`\n${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
