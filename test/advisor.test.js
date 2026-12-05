// Tests for lib/advisor.js and lib/principles.js.
// Snapshots are SYNTHETIC. Never commit real personal financial data here:
// this repo is public.
// Run: node test/advisor.test.js
"use strict";
const assert = require("assert");
const F = require("../lib/finmath.js");
const P = require("../lib/principles.js");
const A = require("../lib/advisor.js");

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log("  ok  - " + name); passed++; }
  catch (e) { console.log("FAIL  - " + name + "\n        " + e.message); failed++; }
}
const near = (a, b, tol) => assert.ok(Math.abs(a - b) <= (tol === undefined ? 1e-6 : tol), "expected ~" + b + " got " + a);
const ids = r => r.findings.map(f => f.id);
const find = (r, id) => r.findings.find(f => f.id === id);

console.log("Kosh advisor tests\n");

// A stressed profile: card debt, thin cash, 90% in one locked fund.
const stressed = () => ({
  asOf: "2026-12-06",
  income: { monthlyNet: 100000 },
  expenses: { monthlyTotalRecurring: 60000, monthlyEssential: 50000 },
  liquid: 100000,
  debts: [{ name: "Credit Card", balance: 25000, apr: 0.42 }],
  holdings: [
    { name: "Locked ELSS", assetClass: "equity", value: 90000, expenseRatio: 0.01, lockInUntil: "2029-03-31", contributing: false },
    { name: "Liquid Fund", assetClass: "cash", value: 10000 }
  ]
});

// A healthy profile: no debt, 8 months cash, diversified, cheap, liquid.
const healthy = () => ({
  asOf: "2026-12-06",
  income: { monthlyNet: 150000 },
  expenses: { monthlyTotalRecurring: 70000, monthlyEssential: 50000 },
  liquid: 450000,
  debts: [],
  holdings: [
    { name: "Nifty 50 Index", assetClass: "equity", value: 300000, expenseRatio: 0.002, diversified: true },
    { name: "Short Duration", assetClass: "debt", value: 200000, expenseRatio: 0.004 }
  ],
  targets: { equity: 0.6, debt: 0.4 }
});

// ---- knowledge base integrity
test("every principle id is unique and well-formed", () => {
  const seen = new Set();
  P.PRINCIPLES.forEach(p => {
    assert.ok(/^P\d+-[a-z-]+$/.test(p.id), p.id);
    assert.ok(!seen.has(p.id), "duplicate " + p.id);
    seen.add(p.id);
    assert.ok(p.title && p.statement && p.math, p.id + " missing text");
  });
});
test("every finmath function named in a principle actually exists", () => {
  P.PRINCIPLES.forEach(p => p.finmath.forEach(fn => assert.strictEqual(typeof F[fn], "function", p.id + " -> " + fn)));
});
test("P.get returns null for unknown ids", () => assert.strictEqual(P.get("nope"), null));

// ---- stressed profile
test("stressed: card debt is critical and listed first", () => {
  const r = A.analyze(stressed());
  assert.strictEqual(r.findings[0].id, "debt:credit-card");
  assert.strictEqual(r.findings[0].severity, "critical");
  near(r.findings[0].numbers.interestPerYear, 25000 * 0.42, 1e-9);
});
test("stressed: runway of 2 months is critical with correct gap", () => {
  const f = find(A.analyze(stressed()), "emergency-fund");
  assert.strictEqual(f.severity, "critical");
  near(f.numbers.runwayMonths, 2, 1e-12);
  near(f.numbers.target, 300000, 1e-9);
  near(f.numbers.gap, 200000, 1e-9);
  assert.strictEqual(f.numbers.monthsToFillAtCurrentSurplus, 5); // 200000 / 40000
});
test("stressed: concentration, illiquidity flagged; fee below threshold is not", () => {
  const r = A.analyze(stressed());
  near(find(r, "concentration:locked-elss").numbers.weight, 0.9, 1e-12);
  const il = find(r, "illiquid-share");
  assert.strictEqual(il.severity, "warn"); // locked AND low cash
  near(il.numbers.lockedShare, 0.9, 1e-12);
  assert.ok(!ids(r).includes("cost:locked-elss"));
  assert.ok(!ids(r).includes("savings-rate")); // 40% is fine
});
test("stressed: findings are sorted critical -> warn -> info", () => {
  const order = { critical: 0, warn: 1, info: 2 };
  const sev = A.analyze(stressed()).findings.map(f => order[f.severity]);
  assert.deepStrictEqual(sev, sev.slice().sort((a, b) => a - b));
});
test("a contributing lock-in with no stated benefit is flagged; with a benefit it is not", () => {
  const s = stressed();
  s.holdings[0].contributing = true;
  assert.ok(ids(A.analyze(s)).includes("lock-in-new-money:locked-elss"));
  s.holdings[0].lockInBenefit = "80C";
  assert.ok(!ids(A.analyze(s)).includes("lock-in-new-money:locked-elss"));
});

// ---- healthy profile
test("healthy: zero critical and zero warn findings", () => {
  const r = A.analyze(healthy());
  assert.strictEqual(r.counts.critical, 0, JSON.stringify(ids(r)));
  assert.strictEqual(r.counts.warn, 0, JSON.stringify(ids(r)));
});
test("an unlocked, diversified index at 100% weight is not a concentration problem", () => {
  const s = healthy();
  s.holdings = [{ name: "Nifty 50 Index", assetClass: "equity", value: 500000, diversified: true }];
  delete s.targets;
  assert.ok(!ids(A.analyze(s)).some(i => i.startsWith("concentration:")));
});

// ---- cost, drift, savings rate
test("cost finding quantifies the drag (1.5% on 1L at 10% gross, 20y = 1,61,545)", () => {
  const s = healthy();
  s.holdings.push({ name: "Pricey Fund", assetClass: "equity", value: 100000, expenseRatio: 0.015, plan: "regular" });
  const f = find(A.analyze(s), "cost:pricey-fund");
  near(f.numbers.lost, 161545.3824700808, 1e-3);
  assert.ok(/direct plan/i.test(f.action));
});
test("allocation drift triggers above the 5pp band and reports trades", () => {
  const s = healthy();
  s.holdings = [{ name: "Eq", assetClass: "equity", value: 80000, diversified: true }, { name: "Db", assetClass: "debt", value: 20000 }];
  const f = find(A.analyze(s), "allocation-drift");
  near(f.numbers.maxDrift, 0.2, 1e-9);
  near(f.numbers.fullRebalanceTrades.equity, -20000, 1e-6);
  near(f.numbers.fullRebalanceTrades.debt, 20000, 1e-6);
});
test("no drift finding inside the band", () => {
  const s = healthy();
  s.holdings = [{ name: "Eq", assetClass: "equity", value: 62000, diversified: true }, { name: "Db", assetClass: "debt", value: 38000 }];
  assert.ok(!ids(A.analyze(s)).includes("allocation-drift"));
});
test("negative surplus is a critical savings-rate finding", () => {
  const s = healthy();
  s.expenses.monthlyTotalRecurring = 160000;
  assert.strictEqual(find(A.analyze(s), "savings-rate").severity, "critical");
});

// ---- goals
test("goal short: 10L in 60 months at 9% needs 13,285/month", () => {
  const s = healthy();
  s.goals = [{ name: "Laptop", targetAmount: 1000000, targetDate: "2031-12-06", monthlyContribution: 10000 }];
  const f = find(A.analyze(s), "goal:laptop:short");
  near(f.numbers.requiredSip, 13285.241866258066, 1e-4);
  near(f.numbers.shortfall, 3285.241866258066, 1e-4);
  assert.strictEqual(f.numbers.months, 60);
});
test("goal thin: passes at 9% but not at the 7% stress case", () => {
  const s = healthy();
  s.goals = [{ name: "Laptop", targetAmount: 1000000, targetDate: "2031-12-06", monthlyContribution: 13500 }];
  const f = find(A.analyze(s), "goal:laptop:thin");
  assert.ok(f, JSON.stringify(ids(A.analyze(s))));
  near(f.numbers.requiredSipStress, 13966.790704594985, 1e-4);
});
test("goal on track when contribution covers the stress case", () => {
  const s = healthy();
  s.goals = [{ name: "Laptop", targetAmount: 1000000, targetDate: "2031-12-06", monthlyContribution: 20000 }];
  assert.ok(find(A.analyze(s), "goal:laptop:on-track"));
});
test("goal in today's money is inflated (20L, 36 months, 6% -> 23,82,032)", () => {
  const s = healthy();
  s.goals = [{ name: "Trip", targetAmount: 2000000, targetInTodaysMoney: true, targetDate: "2029-12-06", monthlyContribution: 1 }];
  const f = ids(A.analyze(s)).find(i => i.startsWith("goal:trip"));
  const full = A.analyze(s).findings.find(x => x.id === f);
  near(full.numbers.targetNominal, 2382032, 1e-6);
});
test("existing savings can fully fund a goal (required SIP 0)", () => {
  const s = healthy();
  s.goals = [{ name: "Car", targetAmount: 500000, targetDate: "2031-12-06", currentSaved: 400000, monthlyContribution: 0 }];
  const f = find(A.analyze(s), "goal:car:on-track");
  assert.ok(f); near(f.numbers.requiredSip, 0, 1e-9);
});
test("equity-held goal inside 36 months gets a horizon warning", () => {
  const s = healthy();
  s.goals = [{ name: "Deposit", targetAmount: 300000, targetDate: "2028-06-06", monthlyContribution: 50000, assetClass: "equity" }];
  const f = find(A.analyze(s), "goal:deposit:horizon");
  assert.ok(f); assert.strictEqual(f.principle, "P7-horizon-matching");
});
test("goal with a past date warns instead of computing", () => {
  const s = healthy();
  s.goals = [{ name: "Old", targetAmount: 1000, targetDate: "2026-01-01" }];
  assert.ok(find(A.analyze(s), "goal:old:date"));
});

// ---- contract
test("every finding cites a real principle and has all required fields", () => {
  [stressed(), healthy()].forEach(s => {
    s.goals = [{ name: "G", targetAmount: 1000000, targetDate: "2031-12-06", monthlyContribution: 5000 }];
    A.analyze(s).findings.forEach(f => {
      ["id", "severity", "principle", "title", "detail", "numbers", "action"].forEach(k => assert.ok(f[k] !== undefined, f.id + " missing " + k));
      assert.ok(P.get(f.principle), f.id + " cites unknown " + f.principle);
      assert.ok(["critical", "warn", "info"].includes(f.severity));
    });
  });
});
test("deterministic: same snapshot twice gives identical JSON", () => {
  const s = stressed();
  assert.strictEqual(JSON.stringify(A.analyze(s)), JSON.stringify(A.analyze(s)));
});
test("analyze does not mutate the snapshot", () => {
  const s = stressed();
  const before = JSON.stringify(s);
  A.analyze(s);
  assert.strictEqual(JSON.stringify(s), before);
});
test("invalid snapshots throw RangeError", () => {
  assert.throws(() => A.analyze(null), RangeError);
  assert.throws(() => A.analyze({ asOf: "2026-12-06" }), RangeError);
  const s = healthy(); s.income.monthlyNet = 0;
  assert.throws(() => A.analyze(s), RangeError);
  const t = healthy(); t.asOf = "not-a-date";
  assert.throws(() => A.analyze(t), RangeError);
});
test("opts override thresholds (stricter emergency target flags the healthy profile)", () => {
  const r = A.analyze(healthy(), { emergencyMonths: 12 });
  assert.ok(ids(r).includes("emergency-fund"));
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
