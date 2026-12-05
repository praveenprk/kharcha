// advisor.js: deterministic, explainable portfolio and cash-flow analysis.
//
// analyze(snapshot, opts) -> { asOf, metrics, findings[], assumptions, counts }
//
// Every finding carries:
//   id          stable string, e.g. "emergency-fund", "concentration:quant-elss"
//   severity    "critical" | "warn" | "info"
//   principle   id from principles.js (the first-principles reason)
//   title       one line
//   detail      plain-language explanation using the numbers below
//   numbers     the exact figures behind it (this is the ONLY source of
//               numbers an AI narrator may quote)
//   action      the concrete next step
//
// No randomness, no network, no AI. Same snapshot in -> same findings out.
//
// Snapshot (all money in rupees; rates as decimals; dates "YYYY-MM-DD"):
// {
//   asOf: "2026-12-06",
//   income:   { monthlyNet },
//   expenses: { monthlyTotalRecurring, monthlyEssential? },   // essential defaults to total
//   liquid:   number,                    // cash + liquid funds + savings
//   debts:    [{ name, balance, apr }],  // only balances CARRIED past the due date
//   holdings: [{ name, assetClass, value, expenseRatio?, plan?, diversified?,
//                lockInUntil?, lockedValue?, lockInBenefit?, contributing? }],
//   targets:  { equity: 0.6, debt: 0.4 },   // optional, must sum to 1
//   goals:    [{ name, targetAmount, targetDate, targetInTodaysMoney?, currentSaved?,
//                monthlyContribution?, expectedReturn?, assetClass? }]
// }
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory(require("./finmath.js"), require("./principles.js"));
  else root.KoshAdvisor = factory(root.Finmath, root.KoshPrinciples);
})(typeof self !== "undefined" ? self : this, function (F, P) {
  "use strict";

  const DEFAULTS = Object.freeze({
    emergencyMonths: 6,
    emergencyCriticalMonths: 3,
    minSavingsRate: 0.20,
    concentrationMax: 0.40,
    illiquidMax: 0.50,
    driftBand: 0.05,
    costWarn: 0.0125,
    costYears: 20,
    assumedGrossReturn: 0.10,
    debtAprWarn: 0.12,
    debtAprCritical: 0.24,
    goalReturn: 0.09,
    goalStress: 0.02,
    inflation: 0.06,
    shortHorizonMonths: 36
  });

  const SEV_ORDER = { critical: 0, warn: 1, info: 2 };

  function slug(s) {
    return String(s).toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
  }
  function inr(n) {
    return "Rs " + Math.round(n).toLocaleString("en-IN");
  }
  function pct(x, d) {
    return (x * 100).toFixed(d === undefined ? 1 : d) + "%";
  }
  function finding(id, severity, principle, title, detail, numbers, action) {
    if (!P.get(principle)) throw new Error("unknown principle: " + principle);
    return { id, severity, principle, title, detail, numbers, action };
  }

  function validate(s) {
    if (!s || typeof s !== "object") throw new RangeError("snapshot required");
    if (!s.asOf) throw new RangeError("snapshot.asOf required");
    F.parseDate(s.asOf);
    if (!s.income || !(s.income.monthlyNet > 0)) throw new RangeError("income.monthlyNet must be > 0");
    if (!s.expenses || !(s.expenses.monthlyTotalRecurring >= 0)) throw new RangeError("expenses.monthlyTotalRecurring must be >= 0");
    (s.holdings || []).forEach(h => {
      if (!h.name || !(h.value >= 0)) throw new RangeError("each holding needs name and value >= 0");
    });
  }

  function analyze(snapshot, options) {
    validate(snapshot);
    const o = Object.assign({}, DEFAULTS, options || {});
    const s = snapshot;
    const holdings = s.holdings || [];
    const debts = s.debts || [];
    const goals = s.goals || [];
    const asOfMs = F.parseDate(s.asOf);

    const assumptions = {
      thresholds: o,
      essentialSpend: s.expenses.monthlyEssential === undefined ? "defaulted to monthlyTotalRecurring" : "provided",
      returns: "Goal and cost projections use assumed returns, not forecasts. Change opts.goalReturn / opts.assumedGrossReturn to test.",
      tax: F.INDIA_TAX.asOf
    };

    const essential = s.expenses.monthlyEssential === undefined ? s.expenses.monthlyTotalRecurring : s.expenses.monthlyEssential;
    const liquid = s.liquid || 0;
    const surplus = s.income.monthlyNet - s.expenses.monthlyTotalRecurring;
    const savingsRate = F.savingsRate(s.income.monthlyNet, s.expenses.monthlyTotalRecurring);
    const runway = F.runwayMonths(liquid, essential);
    const invested = holdings.reduce((a, h) => a + h.value, 0);

    const byClass = {};
    holdings.forEach(h => { byClass[h.assetClass] = (byClass[h.assetClass] || 0) + h.value; });
    const alloc = F.allocationWeights(byClass);

    function lockedOf(h) {
      if (h.lockedValue !== undefined) return h.lockedValue;
      if (h.lockInUntil && F.parseDate(h.lockInUntil) > asOfMs) return h.value;
      return 0;
    }
    const lockedTotal = holdings.reduce((a, h) => a + lockedOf(h), 0);

    const metrics = {
      surplusMonthly: surplus,
      savingsRate,
      essentialMonthly: essential,
      liquid,
      runwayMonths: runway,
      investedTotal: invested,
      allocation: alloc.weights,
      lockedValue: lockedTotal,
      lockedShare: invested > 0 ? lockedTotal / invested : 0,
      debtTotal: debts.reduce((a, d) => a + (d.balance || 0), 0)
    };

    const out = [];

    // P3: expensive debt outranks investing.
    debts.forEach(d => {
      if (!(d.balance > 0) || !(d.apr >= o.debtAprWarn)) return;
      const yearly = d.balance * d.apr;
      out.push(finding(
        "debt:" + slug(d.name), d.apr >= o.debtAprCritical ? "critical" : "warn", "P3-expensive-debt-first",
        "Clear " + d.name + " before investing more",
        "Carrying " + inr(d.balance) + " at " + pct(d.apr, 0) + " a year costs about " + inr(yearly) + " in interest per year. Repaying it is a guaranteed " + pct(d.apr, 0) + " return, higher than any investment's expected return.",
        { balance: d.balance, apr: d.apr, interestPerYear: yearly },
        "Pay the full balance now and set auto-pay to the full statement amount."
      ));
    });

    // P2: emergency runway.
    const target = F.emergencyTarget(essential, o.emergencyMonths);
    if (runway < o.emergencyMonths) {
      const gap = target - liquid;
      const monthsToFill = surplus > 0 ? Math.ceil(gap / surplus) : null;
      out.push(finding(
        "emergency-fund", runway < o.emergencyCriticalMonths ? "critical" : "warn", "P2-liquidity-before-risk",
        "Emergency fund covers " + runway.toFixed(1) + " months, target " + o.emergencyMonths,
        "Liquid assets of " + inr(liquid) + " cover " + runway.toFixed(1) + " months of essential spend (" + inr(essential) + "/month). Target is " + inr(target) + ", a gap of " + inr(gap) + ".",
        { liquid, essentialMonthly: essential, runwayMonths: runway, targetMonths: o.emergencyMonths, target, gap, monthsToFillAtCurrentSurplus: monthsToFill },
        "Direct surplus to a liquid fund until the gap closes" + (monthsToFill ? " (about " + monthsToFill + " months at the current surplus)" : "") + "."
      ));
    }

    // P1: savings rate.
    if (savingsRate < o.minSavingsRate) {
      out.push(finding(
        "savings-rate", savingsRate <= 0 ? "critical" : "warn", "P1-cashflow-first",
        "Savings rate is " + pct(savingsRate, 0),
        "Recurring spend of " + inr(s.expenses.monthlyTotalRecurring) + " against net income of " + inr(s.income.monthlyNet) + " leaves " + inr(surplus) + " a month. Below " + pct(o.minSavingsRate, 0) + ", investing choices matter far less than raising the surplus.",
        { netIncome: s.income.monthlyNet, recurringSpend: s.expenses.monthlyTotalRecurring, surplus, savingsRate, minSavingsRate: o.minSavingsRate },
        "Find the recurring categories to cut before optimising investments."
      ));
    }

    // P6: single-holding concentration.
    if (invested > 0) {
      holdings.forEach(h => {
        const w = h.value / invested;
        if (w > o.concentrationMax && h.diversified !== true) {
          out.push(finding(
            "concentration:" + slug(h.name), "warn", "P6-diversification",
            h.name + " is " + pct(w, 0) + " of invested money",
            inr(h.value) + " of " + inr(invested) + " sits in one holding. Unless it is itself a broad diversified index, this is risk the market does not pay you for.",
            { holdingValue: h.value, investedTotal: invested, weight: w, max: o.concentrationMax },
            "Direct new money elsewhere; do not add to this holding."
          ));
        }
      });
    }

    // P5: high-cost holdings.
    holdings.forEach(h => {
      if (!(h.expenseRatio >= o.costWarn) || !(h.value > 0)) return;
      const d = F.expenseDrag({ principal: h.value, grossReturn: o.assumedGrossReturn, expenseRatio: h.expenseRatio, years: o.costYears });
      out.push(finding(
        "cost:" + slug(h.name), "warn", "P5-costs-compound",
        h.name + " costs " + pct(h.expenseRatio, 2) + " a year",
        "At an assumed " + pct(o.assumedGrossReturn, 0) + " gross return, this cost reduces " + inr(h.value) + " by about " + inr(d.lost) + " over " + o.costYears + " years (" + pct(d.lostOfGainsPct, 0) + " of the gains).",
        { expenseRatio: h.expenseRatio, years: o.costYears, assumedGross: o.assumedGrossReturn, withoutFees: d.withoutFees, withFees: d.withFees, lost: d.lost, lostOfGainsPct: d.lostOfGainsPct, plan: h.plan || null },
        h.plan === "regular" ? "Switch to the direct plan of the same fund." : "Compare with a lower-cost fund in the same category."
      ));
    });

    // P12: how much of the portfolio is locked.
    if (invested > 0 && metrics.lockedShare > o.illiquidMax) {
      out.push(finding(
        "illiquid-share", runway < o.emergencyMonths ? "warn" : "info", "P12-illiquidity-needs-compensation",
        pct(metrics.lockedShare, 0) + " of invested money is locked in",
        inr(lockedTotal) + " of " + inr(invested) + " cannot be withdrawn yet" + (runway < o.emergencyMonths ? ", and liquid cash is below target, so there is no fallback if income stops." : "."),
        { lockedValue: lockedTotal, investedTotal: invested, lockedShare: metrics.lockedShare, max: o.illiquidMax, runwayMonths: runway },
        "Build liquid reserves first; stage redemptions as lock-ins expire."
      ));
    }
    holdings.forEach(h => {
      if (h.contributing === true && lockedOf(h) > 0 && !h.lockInBenefit) {
        out.push(finding(
          "lock-in-new-money:" + slug(h.name), "warn", "P12-illiquidity-needs-compensation",
          "New money into " + h.name + " is locked with no stated benefit",
          "Each new instalment is locked again and no tax or other benefit is recorded for it.",
          { holdingValue: h.value, lockedValue: lockedOf(h) },
          "Stop new contributions unless the lock-in earns you something specific."
        ));
      }
    });

    // P11: allocation drift.
    if (s.targets && invested > 0) {
      const rb = F.rebalance(byClass, s.targets, { allowSell: true });
      if (rb.maxDrift > o.driftBand) {
        out.push(finding(
          "allocation-drift", "warn", "P11-rules-over-discretion",
          "Allocation is " + pct(rb.maxDrift, 1) + " away from target",
          "Largest gap between actual and target weight exceeds the " + pct(o.driftBand, 0) + " band.",
          { weightsBefore: rb.weightsBefore, targets: s.targets, band: o.driftBand, maxDrift: rb.maxDrift, fullRebalanceTrades: rb.trades },
          "Send new contributions to the underweight class first; sell only if drift persists (consider tax)."
        ));
      }
    }

    // P4, P7, P9: goals.
    goals.forEach(g => {
      const months = F.monthsBetween(s.asOf, g.targetDate);
      const id = "goal:" + slug(g.name);
      if (months <= 0) {
        out.push(finding(id + ":date", "warn", "P7-horizon-matching", g.name + ": target date is today or past",
          "No time left to compound.", { months }, "Fund the shortfall from savings or move the date."));
        return;
      }
      const years = months / 12;
      const r = g.expectedReturn !== undefined ? g.expectedReturn : o.goalReturn;
      const targetNominal = g.targetInTodaysMoney ? F.inflate(g.targetAmount, o.inflation, years) : g.targetAmount;
      const saved = g.currentSaved || 0;
      const have = F.fv(saved, r, years);
      const haveStress = F.fv(saved, r - o.goalStress, years);
      const contrib = g.monthlyContribution || 0;
      const need = targetNominal - have;
      const needStress = targetNominal - haveStress;
      const req = need > 0 ? F.sipRequired(need, r, months) : 0;
      const reqStress = needStress > 0 ? F.sipRequired(needStress, r - o.goalStress, months) : 0;
      const numbers = { months, assumedReturn: r, stressReturn: r - o.goalStress, targetNominal, currentSaved: saved, requiredSip: req, requiredSipStress: reqStress, currentSip: contrib, shortfall: Math.max(0, req - contrib), inflation: g.targetInTodaysMoney ? o.inflation : null };

      if (contrib >= req && contrib >= reqStress) {
        out.push(finding(id + ":on-track", "info", "P4-compounding-and-time", g.name + " is on track",
          "Current contribution of " + inr(contrib) + "/month covers the " + inr(req) + " needed at " + pct(r, 1) + ", and still holds at " + pct(r - o.goalStress, 1) + ".",
          numbers, "Keep contributing; review yearly."));
      } else if (contrib >= req) {
        out.push(finding(id + ":thin", "warn", "P8-volatility-drag", g.name + " is on track only if returns hold",
          "Needs " + inr(req) + "/month at " + pct(r, 1) + " but " + inr(reqStress) + " if returns are " + pct(o.goalStress, 0) + " lower. You contribute " + inr(contrib) + ".",
          numbers, "Raise the contribution toward " + inr(reqStress) + " or lengthen the horizon."));
      } else {
        out.push(finding(id + ":short", "warn", "P4-compounding-and-time", g.name + " is short by " + inr(req - contrib) + "/month",
          "Reaching " + inr(targetNominal) + " in " + months + " months at " + pct(r, 1) + " needs " + inr(req) + "/month; you contribute " + inr(contrib) + ".",
          numbers, "Raise the contribution to " + inr(req) + ", extend the date, or reduce the target. Starting later costs more."));
      }
      if (g.assetClass === "equity" && months < o.shortHorizonMonths) {
        out.push(finding(id + ":horizon", "warn", "P7-horizon-matching", g.name + " is " + months + " months away but held in equity",
          "Equity can fall 30 to 50% and take years to recover; money needed within " + o.shortHorizonMonths + " months should not depend on it.",
          { months, shortHorizonMonths: o.shortHorizonMonths },
          "Shift this goal's money to debt or liquid instruments as the date approaches."));
      }
    });

    out.sort((a, b) => SEV_ORDER[a.severity] - SEV_ORDER[b.severity]);
    const counts = { critical: 0, warn: 0, info: 0 };
    out.forEach(f => { counts[f.severity]++; });

    return { asOf: s.asOf, metrics, findings: out, assumptions, counts };
  }

  return { analyze, DEFAULTS };
});
