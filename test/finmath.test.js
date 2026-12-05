// Tests for lib/finmath.js. Expected values were computed independently
// (Python, closed-form formulas / separate bisection), not by calling finmath.
// Run: node test/finmath.test.js
"use strict";
const assert = require("assert");
const F = require("../lib/finmath.js");

let passed = 0, failed = 0;
function test(name, fn) {
  try { fn(); console.log("  ok  - " + name); passed++; }
  catch (e) { console.log("FAIL  - " + name + "\n        " + e.message); failed++; }
}
const near = (a, b, tol, msg) => assert.ok(Math.abs(a - b) <= (tol === undefined ? 1e-9 : tol), (msg || "") + " expected ~" + b + " got " + a);

console.log("Kosh finmath tests\n");

// ---- time value of money
test("fv / pv / cagr round trip", () => {
  near(F.fv(1000, 0.1, 2), 1210, 1e-9);
  near(F.pv(1210, 0.1, 2), 1000, 1e-9);
  near(F.cagr(1000, 1210, 2), 0.1, 1e-12);
});
test("realRate uses Fisher, not subtraction", () => {
  near(F.realRate(0.12, 0.06), 0.05660377358490565, 1e-12);
  assert.ok(Math.abs(F.realRate(0.12, 0.06) - 0.06) > 1e-3);
});
test("doublingTime(12%) ~ 6.116 years", () => near(F.doublingTime(0.12), 6.1162553741996994, 1e-9));
test("doublingTime of non-positive rate is Infinity", () => assert.strictEqual(F.doublingTime(0), Infinity));
test("effectiveAnnualRate: 12% nominal monthly -> 12.6825%", () => near(F.effectiveAnnualRate(0.12, 12), 0.12682503013196977, 1e-12));
test("invalid inputs throw RangeError, never NaN", () => {
  assert.throws(() => F.fv(NaN, 0.1, 1), RangeError);
  assert.throws(() => F.cagr(0, 100, 5), RangeError);
  assert.throws(() => F.sipFV(100, 0.1, -1), RangeError);
  assert.throws(() => F.sipFV(100, 0.1, 12.5), RangeError);
});

// ---- SIP maths
test("sipFV nominal 1%/month x 120, start-of-month = 2,323,390.76", () =>
  near(F.sipFV(10000, 0.12, 120, { compounding: "nominal" }), 2323390.7635194054, 1e-4));
test("sipFV nominal, end-of-month = 2,300,386.89", () =>
  near(F.sipFV(10000, 0.12, 120, { compounding: "nominal", timing: "end" }), 2300386.8945736685, 1e-4));
test("sipFV default (effective annual, start) = 2,240,358.90", () =>
  near(F.sipFV(10000, 0.12, 120), 2240358.895594647, 1e-4));
test("sipFV at 0% is just the sum of contributions", () => near(F.sipFV(5000, 0, 24), 120000, 1e-9));
test("sipRequired matches reference and inverts sipFV", () => {
  near(F.sipRequired(1e7, 0.12, 180), 21011.431513097163, 1e-6);
  near(F.sipFV(F.sipRequired(1e7, 0.12, 180), 0.12, 180), 1e7, 1e-4);
});
test("stepUpSipFV (10% yearly step, 24m) = 283,416.25", () =>
  near(F.stepUpSipFV(10000, 0.12, 24, 0.10), 283416.25356544077, 1e-4));
test("stepUpSipFV with 0% step equals sipFV", () =>
  near(F.stepUpSipFV(10000, 0.12, 60, 0), F.sipFV(10000, 0.12, 60), 1e-6));
test("projectBalance = lump growth + SIP growth", () => {
  const o = { lump: 50000, monthly: 10000, annualRate: 0.12, months: 60 };
  near(F.projectBalance(o), F.fv(50000, 0.12, 5) + F.sipFV(10000, 0.12, 60), 1e-6);
});
test("monthsToTarget: 10k/month to 10 lakh at 12% takes 71 months", () => {
  const m = F.monthsToTarget({ current: 0, monthly: 10000, annualRate: 0.12, target: 1000000 });
  assert.strictEqual(m, 71);
  assert.ok(F.sipFV(10000, 0.12, 71) >= 1000000 && F.sipFV(10000, 0.12, 70) < 1000000);
});
test("monthsToTarget: already there = 0, impossible = null", () => {
  assert.strictEqual(F.monthsToTarget({ current: 10, monthly: 0, annualRate: 0.1, target: 5 }), 0);
  assert.strictEqual(F.monthsToTarget({ current: 0, monthly: 0, annualRate: 0.1, target: 5, maxMonths: 50 }), null);
});
test("costOfDelay: waiting 12 of 120 months costs ~3.54 lakh", () => {
  const d = F.costOfDelay({ monthly: 10000, annualRate: 0.12, months: 120, delayMonths: 12 });
  near(d.lost, 354025.0415668669, 1e-4);
  near(d.ifStartNow, 2240358.895594647, 1e-4);
});

// ---- XIRR
test("xirr: -1000 then +1100 after exactly 365 days = 10%", () =>
  near(F.xirr([{ date: "2021-01-01", amount: -1000 }, { date: "2022-01-01", amount: 1100 }]), 0.1, 1e-10));
test("xirr: quarterly SIPs then redemption = 17.97358%", () => {
  const r = F.xirr([
    { date: "2024-01-10", amount: -10000 }, { date: "2024-04-10", amount: -10000 },
    { date: "2024-07-10", amount: -10000 }, { date: "2024-10-10", amount: -10000 },
    { date: "2025-06-30", amount: 48000 }]);
  near(r, 0.17973580671036482, 1e-9);
});
test("xirr: NPV at the returned rate is ~0 and input order does not matter", () => {
  const flows = [{ date: "30-Jun-2025", amount: 48000 }, { date: "10-Jan-2024", amount: -10000 }, { date: "10-Apr-2024", amount: -10000 },
    { date: "10-Jul-2024", amount: -10000 }, { date: "10-Oct-2024", amount: -10000 }];
  const r = F.xirr(flows);
  near(F.xnpv(r, flows), 0, 1e-6);
  near(r, 0.17973580671036482, 1e-9);
});
test("xirr handles a loss (negative rate)", () => {
  const r = F.xirr([{ date: "2024-01-01", amount: -1000 }, { date: "2025-01-01", amount: 900 }]);
  assert.ok(r < 0 && r > -0.11, String(r));
});
test("xirr: no sign change -> null; <2 flows throws", () => {
  assert.strictEqual(F.xirr([{ date: "2024-01-01", amount: 100 }, { date: "2025-01-01", amount: 100 }]), null);
  assert.throws(() => F.xirr([{ date: "2024-01-01", amount: -100 }]), RangeError);
});

// ---- costs
test("expenseDrag: 1L, 12% vs 11%, 20y loses 1,58,398", () => {
  const d = F.expenseDrag({ principal: 100000, grossReturn: 0.12, expenseRatio: 0.01, years: 20 });
  near(d.withoutFees, 964629.3093274952, 1e-4);
  near(d.withFees, 806231.1536129154, 1e-4);
  near(d.lost, 158398.15571457974, 1e-4);
  near(d.lostOfFinalPct, 0.16420624397677616, 1e-12);
  near(d.lostOfGainsPct, 0.18319776348754718, 1e-12);
});
test("expenseDragSip is positive and consistent with sipFV", () => {
  const d = F.expenseDragSip({ monthly: 10000, grossReturn: 0.12, expenseRatio: 0.01, months: 120 });
  near(d.withoutFees, F.sipFV(10000, 0.12, 120), 1e-6);
  assert.ok(d.lost > 0);
});

// ---- allocation
test("rebalance sells overweight, buys underweight (70/30 -> 60/40)", () => {
  const r = F.rebalance({ equity: 70000, debt: 30000 }, { equity: 0.6, debt: 0.4 });
  near(r.trades.equity, -10000, 1e-6); near(r.trades.debt, 10000, 1e-6);
  near(r.maxDrift, 0.1, 1e-12);
  near(r.weightsAfter.equity, 0.6, 1e-12);
});
test("rebalance with new money and no selling deploys only the new money", () => {
  const r = F.rebalance({ equity: 90000, debt: 10000 }, { equity: 0.6, debt: 0.4 }, { newMoney: 10000, allowSell: false });
  near(r.trades.equity, 0, 1e-9); near(r.trades.debt, 10000, 1e-6);
  const sum = Object.values(r.trades).reduce((a, b) => a + b, 0);
  near(sum, 10000, 1e-6);
});
test("rebalance buy-only splits new money pro rata when both underweight", () => {
  const r = F.rebalance({ equity: 70000, debt: 30000 }, { equity: 0.6, debt: 0.4 }, { newMoney: 20000, allowSell: false });
  near(r.trades.equity, 2000, 1e-6); near(r.trades.debt, 18000, 1e-6);
});
test("rebalance rejects targets that do not sum to 1", () =>
  assert.throws(() => F.rebalance({ a: 1 }, { a: 0.5, b: 0.4 }), RangeError));
test("allocationWeights", () => {
  const a = F.allocationWeights({ equity: 75, debt: 25 });
  near(a.weights.equity, 0.75, 1e-12); near(a.total, 100, 1e-12);
});

// ---- risk
test("volatilityDrag: 12% arithmetic at 20% vol ~ 10% geometric", () => {
  const v = F.volatilityDrag(0.12, 0.2);
  near(v.geometric, 0.10, 1e-12); near(v.drag, 0.02, 1e-12);
});
test("maxDrawdown finds -50% from 130 to 65", () => {
  const d = F.maxDrawdown([100, 120, 90, 130, 65]);
  near(d.depth, -0.5, 1e-12); assert.strictEqual(d.peakIndex, 3); assert.strictEqual(d.troughIndex, 4);
});
test("maxDrawdown of a rising series is 0", () => near(F.maxDrawdown([1, 2, 3]).depth, 0, 1e-12));
test("portfolioVol: correlation 1 -> weighted avg, 0 -> 14.14%", () => {
  near(F.portfolioVol([0.5, 0.5], [0.2, 0.2], [[1, 1], [1, 1]]), 0.2, 1e-12);
  near(F.portfolioVol([0.5, 0.5], [0.2, 0.2], [[1, 0], [0, 1]]), 0.14142135623730953, 1e-12);
});
test("portfolioVol rejects non-symmetric correlation", () =>
  assert.throws(() => F.portfolioVol([0.5, 0.5], [0.2, 0.2], [[1, 0.3], [0.1, 1]]), RangeError));
test("annualisedVol scales by sqrt(periods)", () => {
  const monthly = [0.01, -0.02, 0.03, 0.00, 0.015];
  const m = monthly.reduce((a, b) => a + b, 0) / 5;
  const sd = Math.sqrt(monthly.reduce((s, x) => s + (x - m) * (x - m), 0) / 4);
  near(F.annualisedVol(monthly, 12), sd * Math.sqrt(12), 1e-12);
});
test("sharpe", () => near(F.sharpe(0.12, 0.06, 0.15), 0.4, 1e-12));

// ---- resilience
test("savingsRate / runway / emergencyTarget / corpus", () => {
  near(F.savingsRate(100000, 60000), 0.4, 1e-12);
  near(F.runwayMonths(100000, 50000), 2, 1e-12);
  assert.strictEqual(F.runwayMonths(100, 0), Infinity);
  near(F.emergencyTarget(75000), 450000, 1e-9);
  near(F.corpusRequired(600000, 0.04), 15000000, 1e-6);
  near(F.corpusRequired(600000), 17142857.14285714, 1e-4);
});

// ---- dates
test("parseDate: ISO and Kosh formats agree; bad calendar dates throw", () => {
  assert.strictEqual(F.parseDate("2026-12-05"), F.parseDate("05-Dec-2026"));
  assert.throws(() => F.parseDate("31-Feb-2026"), RangeError);
  assert.throws(() => F.parseDate("2026-13-01"), RangeError);
  assert.throws(() => F.parseDate("garbage"), RangeError);
});
test("addMonths clamps to month end (31-Jan + 1 = 28-Feb)", () =>
  assert.strictEqual(F.addMonths("2026-01-31", 1), F.parseDate("2026-02-28")));
test("monthsBetween counts whole months", () => {
  assert.strictEqual(F.monthsBetween("2026-12-06", "2027-12-06"), 12);
  assert.strictEqual(F.monthsBetween("2026-12-06", "2027-12-05"), 11);
  assert.strictEqual(F.monthsBetween("2026-12-06", "2026-12-06"), 0);
});

// ---- tax (India equity, FY2026-27 data)
test("INDIA_TAX is frozen and labelled with its year", () => {
  assert.strictEqual(F.INDIA_TAX.asOf, "FY2026-27");
  assert.throws(() => { "use strict"; F.INDIA_TAX.cess = 0; }, TypeError);
});
test("LTCG of 2,00,000: only 75,000 taxed at 12.5% + cess = 9,750", () => {
  const t = F.equityTax({ ltcg: 200000 });
  near(t.taxableLtcg, 75000, 1e-9); near(t.total, 9750, 1e-9); near(t.exemptionUsed, 125000, 1e-9);
});
test("LTCG within exemption pays nothing", () => near(F.equityTax({ ltcg: 100000 }).total, 0, 1e-12));
test("STCG of 1,00,000 = 20,000 + cess = 20,800", () => near(F.equityTax({ stcg: 100000 }).total, 20800, 1e-9));
test("short-term loss offsets long-term gain (ltcg 2L, stcl 50k -> 3,250)", () =>
  near(F.equityTax({ stcg: -50000, ltcg: 200000 }).total, 3250, 1e-9));
test("long-term loss does NOT offset short-term gain", () =>
  near(F.equityTax({ stcg: 100000, ltcg: -30000 }).total, 20800, 1e-9));
test("isLongTermEquity needs MORE than 12 months", () => {
  assert.strictEqual(F.isLongTermEquity("2025-12-06", "2026-12-06"), false);
  assert.strictEqual(F.isLongTermEquity("2025-12-06", "2026-12-07"), true);
});
test("taxFreeHarvestRoom", () => {
  near(F.taxFreeHarvestRoom(0), 125000, 1e-9);
  near(F.taxFreeHarvestRoom(80000), 45000, 1e-9);
  near(F.taxFreeHarvestRoom(200000), 0, 1e-9);
});
test("lockInUnlockDate: 3 years from allotment, leap-day clamps", () => {
  assert.strictEqual(F.lockInUnlockDate("2023-03-15"), F.parseDate("2026-03-15"));
  assert.strictEqual(F.lockInUnlockDate("2024-02-29"), F.parseDate("2027-02-28"));
});

console.log("\n" + passed + " passed, " + failed + " failed");
process.exit(failed ? 1 : 0);
