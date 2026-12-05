// finmath.js: pure, dependency-free investing maths.
//
// Conventions (read once, applies everywhere):
//   - Rates are decimals: 0.12 means 12%. Money is a plain number (rupees).
//   - "annualRate" is an EFFECTIVE annual rate unless opts.compounding === "nominal".
//   - SIP contributions are assumed to be made at the START of each month
//     (units are allotted on the debit date) unless opts.timing === "end".
//   - Dates are accepted as Date (read via UTC fields), epoch ms, "YYYY-MM-DD"
//     or Kosh's "DD-Mon-YYYY". All date maths is done at UTC midnight.
//   - Nothing here touches the DOM, storage or network. Works in browser
//     (window.Finmath) and Node (require).
//   - Functions throw RangeError on nonsense input instead of returning NaN.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.Finmath = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const MS_PER_DAY = 86400000;
  const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

  function num(name, v) {
    if (typeof v !== "number" || !Number.isFinite(v)) throw new RangeError(name + " must be a finite number");
    return v;
  }
  function nonNegInt(name, v) {
    num(name, v);
    if (v < 0 || Math.floor(v) !== v) throw new RangeError(name + " must be a non-negative integer");
    return v;
  }

  // ---------------------------------------------------------------- dates
  function parseDate(d) {
    let ms;
    if (d instanceof Date) ms = d.getTime();
    else if (typeof d === "number") ms = d;
    else if (typeof d === "string") {
      const s = d.trim();
      let m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
      if (m) {
        ms = Date.UTC(+m[1], +m[2] - 1, +m[3]);
        const chk = new Date(ms);
        if (chk.getUTCMonth() !== +m[2] - 1 || chk.getUTCDate() !== +m[3]) throw new RangeError("invalid calendar date: " + d);
      } else if ((m = /^(\d{1,2})-([A-Za-z]{3})-(\d{4})$/.exec(s))) {
        const mi = MONTHS.findIndex(x => x.toLowerCase() === m[2].toLowerCase());
        if (mi < 0) throw new RangeError("bad month in date: " + d);
        ms = Date.UTC(+m[3], mi, +m[1]);
        const chk = new Date(ms);
        if (chk.getUTCMonth() !== mi || chk.getUTCDate() !== +m[1]) throw new RangeError("invalid calendar date: " + d);
      } else throw new RangeError("unrecognised date: " + d);
    } else throw new RangeError("unrecognised date");
    if (!Number.isFinite(ms)) throw new RangeError("invalid date");
    const x = new Date(ms);
    return Date.UTC(x.getUTCFullYear(), x.getUTCMonth(), x.getUTCDate());
  }

  // Adds n calendar months, clamping the day to the target month's length.
  function addMonths(dateLike, n) {
    num("months", n);
    if (Math.floor(n) !== n) throw new RangeError("months must be an integer");
    const ms = parseDate(dateLike);
    const d = new Date(ms);
    const total = d.getUTCMonth() + n;
    const ty = d.getUTCFullYear() + Math.floor(total / 12);
    const tm = ((total % 12) + 12) % 12;
    const dim = new Date(Date.UTC(ty, tm + 1, 0)).getUTCDate();
    return Date.UTC(ty, tm, Math.min(d.getUTCDate(), dim));
  }
  // Whole calendar months from a to b (floor). Negative if b is before a.
  function monthsBetween(a, b) {
    const x = new Date(parseDate(a)), y = new Date(parseDate(b));
    let m = (y.getUTCFullYear() - x.getUTCFullYear()) * 12 + (y.getUTCMonth() - x.getUTCMonth());
    if (m > 0 && y.getUTCDate() < x.getUTCDate()) m -= 1;
    else if (m < 0 && y.getUTCDate() > x.getUTCDate()) m += 1;
    return m;
  }

  // ------------------------------------------------- time value of money
  function fv(pv, rate, years) {
    num("pv", pv); num("rate", rate); num("years", years);
    return pv * Math.pow(1 + rate, years);
  }
  function pv(fvAmount, rate, years) {
    num("fv", fvAmount); num("rate", rate); num("years", years);
    return fvAmount / Math.pow(1 + rate, years);
  }
  function cagr(begin, end, years) {
    num("begin", begin); num("end", end); num("years", years);
    if (begin <= 0 || end < 0 || years <= 0) throw new RangeError("cagr needs begin > 0, end >= 0, years > 0");
    return Math.pow(end / begin, 1 / years) - 1;
  }
  // Fisher equation: real = (1+nominal)/(1+inflation) - 1. NOT nominal - inflation.
  function realRate(nominal, inflation) {
    num("nominal", nominal); num("inflation", inflation);
    return (1 + nominal) / (1 + inflation) - 1;
  }
  function inflate(amount, inflation, years) {
    return fv(amount, inflation, years);
  }
  function doublingTime(rate) {
    num("rate", rate);
    if (rate <= 0) return Infinity;
    return Math.log(2) / Math.log(1 + rate);
  }
  function effectiveAnnualRate(nominal, periodsPerYear) {
    num("nominal", nominal); num("periodsPerYear", periodsPerYear);
    if (periodsPerYear <= 0) throw new RangeError("periodsPerYear must be > 0");
    return Math.pow(1 + nominal / periodsPerYear, periodsPerYear) - 1;
  }
  function monthlyRate(annualRate, compounding) {
    num("annualRate", annualRate);
    return compounding === "nominal" ? annualRate / 12 : Math.pow(1 + annualRate, 1 / 12) - 1;
  }

  // ------------------------------------------------------------- SIP maths
  function sipFV(monthly, annualRate, months, opts) {
    num("monthly", monthly); nonNegInt("months", months);
    const o = opts || {};
    const r = monthlyRate(annualRate, o.compounding);
    const annuity = r === 0 ? months : (Math.pow(1 + r, months) - 1) / r;
    return monthly * annuity * (o.timing === "end" ? 1 : 1 + r);
  }
  // Monthly SIP needed to reach `target` in `months`.
  function sipRequired(target, annualRate, months, opts) {
    num("target", target);
    if (months <= 0) throw new RangeError("months must be > 0");
    const unit = sipFV(1, annualRate, months, opts);
    return target / unit;
  }
  // SIP that grows by stepUp (e.g. 0.10) at the start of every 12th month.
  function stepUpSipFV(monthly, annualRate, months, stepUp, opts) {
    num("monthly", monthly); nonNegInt("months", months); num("stepUp", stepUp);
    const o = opts || {};
    const r = monthlyRate(annualRate, o.compounding);
    const end = o.timing === "end";
    let total = 0;
    for (let m = 0; m < months; m++) {
      const amt = monthly * Math.pow(1 + stepUp, Math.floor(m / 12));
      const growthMonths = months - m - (end ? 1 : 0);
      total += amt * Math.pow(1 + r, growthMonths);
    }
    return total;
  }
  // Lump sum + SIP, one number.
  function projectBalance(o) {
    const years = o.months / 12;
    const lump = fv(o.lump || 0, o.annualRate, years);
    const sip = o.stepUp ? stepUpSipFV(o.monthly || 0, o.annualRate, o.months, o.stepUp, o)
      : sipFV(o.monthly || 0, o.annualRate, o.months, o);
    return lump + sip;
  }
  // First month count at which balance >= target, or null within maxMonths.
  function monthsToTarget(o) {
    num("target", o.target);
    const r = monthlyRate(o.annualRate, o.compounding);
    const monthly = o.monthly || 0;
    const end = o.timing === "end";
    const max = o.maxMonths || 1200;
    let bal = o.current || 0;
    if (bal >= o.target) return 0;
    for (let m = 1; m <= max; m++) {
      bal = end ? bal * (1 + r) + monthly : (bal + monthly) * (1 + r);
      if (bal >= o.target) return m;
    }
    return null;
  }
  // What waiting `delayMonths` costs, with the end date held fixed.
  function costOfDelay(o) {
    nonNegInt("delayMonths", o.delayMonths);
    if (o.delayMonths > o.months) throw new RangeError("delayMonths exceeds months");
    const now = sipFV(o.monthly, o.annualRate, o.months, o);
    const later = sipFV(o.monthly, o.annualRate, o.months - o.delayMonths, o);
    return { ifStartNow: now, ifDelayed: later, lost: now - later };
  }

  // ------------------------------------------------------ XNPV / XIRR
  function normFlows(flows) {
    if (!Array.isArray(flows) || flows.length < 2) throw new RangeError("need at least two cash flows");
    const f = flows.map(c => ({ t: parseDate(c.date), amount: num("amount", c.amount) }));
    f.sort((a, b) => a.t - b.t);
    return f;
  }
  // Excel convention: actual days / 365, first flow is t = 0.
  function xnpv(rate, flows) {
    num("rate", rate);
    const f = normFlows(flows);
    const t0 = f[0].t;
    return f.reduce((s, c) => s + c.amount / Math.pow(1 + rate, (c.t - t0) / (365 * MS_PER_DAY)), 0);
  }
  // Returns the annual rate, or null when no root exists in (-99%, ~1e6) or
  // the flows have no sign change. With several sign changes there can be
  // several roots; this returns one bracketed root, not necessarily "the" one.
  function xirr(flows) {
    const f = normFlows(flows);
    if (!f.some(c => c.amount < 0) || !f.some(c => c.amount > 0)) return null;
    const t0 = f[0].t;
    const yrs = f.map(c => (c.t - t0) / (365 * MS_PER_DAY));
    const val = r => f.reduce((s, c, i) => s + c.amount / Math.pow(1 + r, yrs[i]), 0);
    let lo = -0.99, hi = 1;
    let vlo = val(lo), vhi = val(hi);
    while (vlo * vhi > 0) {
      hi *= 2;
      if (hi > 1e6) return null;
      vhi = val(hi);
    }
    if (vlo === 0) return lo;
    if (vhi === 0) return hi;
    for (let i = 0; i < 400 && hi - lo > 1e-13; i++) {
      const mid = (lo + hi) / 2, vm = val(mid);
      if (vm === 0) return mid;
      if (vlo * vm < 0) { hi = mid; vhi = vm; } else { lo = mid; vlo = vm; }
    }
    return (lo + hi) / 2;
  }

  // ------------------------------------------------------------------ costs
  // Net return approximated as gross - expenseRatio (the standard convention).
  function expenseDrag(o) {
    const net = o.grossReturn - o.expenseRatio;
    const withoutFees = fv(o.principal, o.grossReturn, o.years);
    const withFees = fv(o.principal, net, o.years);
    const lost = withoutFees - withFees;
    const gains = withoutFees - o.principal;
    return { withoutFees, withFees, lost, lostOfFinalPct: lost / withoutFees, lostOfGainsPct: gains > 0 ? lost / gains : 0 };
  }
  function expenseDragSip(o) {
    const withoutFees = sipFV(o.monthly, o.grossReturn, o.months, o);
    const withFees = sipFV(o.monthly, o.grossReturn - o.expenseRatio, o.months, o);
    return { withoutFees, withFees, lost: withoutFees - withFees };
  }

  // ------------------------------------------------------------ allocation
  function allocationWeights(values) {
    const keys = Object.keys(values);
    const total = keys.reduce((s, k) => s + num(k, values[k]), 0);
    const w = {};
    keys.forEach(k => { w[k] = total > 0 ? values[k] / total : 0; });
    return { total, weights: w };
  }
  // trades[class] > 0 = buy, < 0 = sell. With allowSell:false only newMoney is
  // deployed (to the most underweight classes, pro rata); nothing is sold.
  function rebalance(current, targets, opts) {
    const o = opts || {};
    const newMoney = o.newMoney || 0;
    const allowSell = o.allowSell !== false;
    const classes = Array.from(new Set(Object.keys(current).concat(Object.keys(targets))));
    const tsum = classes.reduce((s, c) => s + (targets[c] || 0), 0);
    if (Math.abs(tsum - 1) > 1e-6) throw new RangeError("target weights must sum to 1 (got " + tsum + ")");
    const cur = c => current[c] || 0;
    const base = classes.reduce((s, c) => s + cur(c), 0);
    const total = base + newMoney;
    const ideal = {};
    classes.forEach(c => { ideal[c] = (targets[c] || 0) * total - cur(c); });
    const trades = {};
    if (allowSell) {
      classes.forEach(c => { trades[c] = ideal[c]; });
    } else {
      const sumPos = classes.reduce((s, c) => s + Math.max(0, ideal[c]), 0);
      const scale = sumPos > 0 ? Math.min(newMoney, sumPos) / sumPos : 0;
      classes.forEach(c => { trades[c] = ideal[c] > 0 ? ideal[c] * scale : 0; });
    }
    const before = {}, after = {};
    classes.forEach(c => {
      before[c] = base > 0 ? cur(c) / base : 0;
      after[c] = total > 0 ? (cur(c) + trades[c]) / total : 0;
    });
    const maxDrift = classes.reduce((m, c) => Math.max(m, Math.abs(before[c] - (targets[c] || 0))), 0);
    return { total, trades, weightsBefore: before, weightsAfter: after, maxDrift };
  }

  // ------------------------------------------------------------------- risk
  // Arithmetic mean m and volatility s give a geometric (compounded) growth of
  // about m - s^2/2. Same average return, more volatility, lower wealth.
  function volatilityDrag(arithmeticMean, sigma) {
    return { geometric: arithmeticMean - (sigma * sigma) / 2, drag: (sigma * sigma) / 2 };
  }
  function maxDrawdown(series) {
    if (!Array.isArray(series) || series.length < 2) throw new RangeError("need at least two points");
    let peak = series[0], peakIdx = 0, depth = 0, pIdx = 0, tIdx = 0;
    series.forEach((v, i) => {
      num("value", v);
      if (v > peak) { peak = v; peakIdx = i; }
      const dd = peak > 0 ? v / peak - 1 : 0;
      if (dd < depth) { depth = dd; pIdx = peakIdx; tIdx = i; }
    });
    return { depth, peakIndex: pIdx, troughIndex: tIdx };
  }
  function annualisedVol(periodReturns, periodsPerYear) {
    if (!Array.isArray(periodReturns) || periodReturns.length < 2) throw new RangeError("need at least two returns");
    const n = periodReturns.length;
    const mean = periodReturns.reduce((s, x) => s + num("return", x), 0) / n;
    const variance = periodReturns.reduce((s, x) => s + (x - mean) * (x - mean), 0) / (n - 1);
    return Math.sqrt(variance) * Math.sqrt(periodsPerYear);
  }
  function sharpe(annualReturn, riskFree, sigma) {
    if (sigma <= 0) throw new RangeError("sigma must be > 0");
    return (annualReturn - riskFree) / sigma;
  }
  // sigma_p = sqrt(w' * S * w) with S_ij = vol_i * vol_j * corr_ij.
  function portfolioVol(weights, vols, corr) {
    const n = weights.length;
    if (vols.length !== n || corr.length !== n) throw new RangeError("dimension mismatch");
    let v = 0;
    for (let i = 0; i < n; i++) {
      if (corr[i].length !== n) throw new RangeError("corr must be square");
      for (let j = 0; j < n; j++) {
        if (Math.abs(corr[i][j] - corr[j][i]) > 1e-9) throw new RangeError("corr must be symmetric");
        v += weights[i] * weights[j] * vols[i] * vols[j] * corr[i][j];
      }
    }
    return Math.sqrt(Math.max(0, v));
  }

  // ----------------------------------------------- cash flow and resilience
  function savingsRate(netIncome, spend) {
    if (netIncome <= 0) throw new RangeError("netIncome must be > 0");
    return (netIncome - spend) / netIncome;
  }
  function runwayMonths(liquid, monthlyBurn) {
    if (monthlyBurn <= 0) return Infinity;
    return liquid / monthlyBurn;
  }
  function emergencyTarget(monthlyEssential, months) {
    return monthlyEssential * (months === undefined ? 6 : months);
  }
  // Financial-independence corpus = annual spend / safe withdrawal rate.
  // 4% comes from US historical data (Bengen 1994); a lower rate (3 to 3.5%)
  // is the prudent default where inflation and sequence risk run higher.
  function corpusRequired(annualExpense, swr) {
    const w = swr === undefined ? 0.035 : swr;
    if (w <= 0) throw new RangeError("swr must be > 0");
    return annualExpense / w;
  }

  // -------------------------------------------------------------------- tax
  // India, resident individual, listed equity and equity-oriented funds.
  // Verified against FY2026-27 (rates unchanged since 23-Jul-2024). Data, not
  // logic: change this object (or pass your own) when the law changes.
  // NOT modelled: surcharge, slab-taxed assets (debt funds, specified MFs),
  // grandfathering of pre-2018 holdings, carry-forward of losses.
  const INDIA_TAX = Object.freeze({
    asOf: "FY2026-27",
    equity: Object.freeze({ stcgRate: 0.20, ltcgRate: 0.125, ltcgExemption: 125000, longTermMonths: 12 }),
    cess: 0.04
  });

  // Long term when held MORE than `longTermMonths` (sale date strictly after
  // buy date + 12 months).
  function isLongTermEquity(buyDate, sellDate, params) {
    const p = (params || INDIA_TAX).equity;
    return parseDate(sellDate) > addMonths(buyDate, p.longTermMonths);
  }
  // Set-off: short-term loss offsets ST and LT gains; long-term loss offsets
  // only long-term gains. Unused losses are dropped (carry-forward not modelled).
  function equityTax(gains, params) {
    const p = params || INDIA_TAX;
    let st = gains.stcg || 0, lt = gains.ltcg || 0;
    if (st < 0) { lt += st; st = 0; }
    if (lt < 0) lt = 0;
    const taxableLtcg = Math.max(0, lt - p.equity.ltcgExemption);
    const exemptionUsed = Math.min(lt, p.equity.ltcgExemption);
    const stcgTax = st * p.equity.stcgRate;
    const ltcgTax = taxableLtcg * p.equity.ltcgRate;
    const cess = (stcgTax + ltcgTax) * p.cess;
    return { stcgTax, ltcgTax, cess, total: stcgTax + ltcgTax + cess, taxableLtcg, exemptionUsed };
  }
  // How much more long-term gain can be booked this FY with zero tax.
  function taxFreeHarvestRoom(realisedLtcgThisFy, params) {
    const p = params || INDIA_TAX;
    return Math.max(0, p.equity.ltcgExemption - Math.max(0, realisedLtcgThisFy));
  }
  // ELSS and similar: units are free on the lock-in anniversary of allotment.
  function lockInUnlockDate(buyDate, years) {
    return addMonths(buyDate, Math.round((years === undefined ? 3 : years) * 12));
  }

  return {
    INDIA_TAX,
    parseDate, addMonths, monthsBetween,
    fv, pv, cagr, realRate, inflate, doublingTime, effectiveAnnualRate, monthlyRate,
    sipFV, sipRequired, stepUpSipFV, projectBalance, monthsToTarget, costOfDelay,
    xnpv, xirr,
    expenseDrag, expenseDragSip,
    allocationWeights, rebalance,
    volatilityDrag, maxDrawdown, annualisedVol, sharpe, portfolioVol,
    savingsRate, runwayMonths, emergencyTarget, corpusRequired,
    isLongTermEquity, equityTax, taxFreeHarvestRoom, lockInUnlockDate
  };
});
