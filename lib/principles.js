// principles.js: the first-principles knowledge base behind the advisor.
//
// This is DATA, not prose to be paraphrased freely. Each principle has a
// stable id; advisor findings cite these ids, and the (later) AI layer must
// ground explanations in them rather than inventing rules.
//
// Order = priority. Earlier principles must be satisfied before later ones
// matter: no amount of return optimisation fixes a missing emergency fund or
// a 42% credit card.
//
// `refs` lists real, checkable sources for the underlying idea. Nothing here
// is personalised advice.
(function (root, factory) {
  if (typeof module === "object" && module.exports) module.exports = factory();
  else root.KoshPrinciples = factory();
})(typeof self !== "undefined" ? self : this, function () {
  "use strict";

  const PRINCIPLES = [
    {
      id: "P1-cashflow-first",
      title: "Surplus is the engine",
      statement: "Wealth comes from the gap between income and spending, invested for a long time. A higher return cannot rescue a thin or negative surplus.",
      math: "investable surplus = net income - recurring spend - debt service; savings rate = surplus / net income",
      finmath: ["savingsRate"],
      refs: []
    },
    {
      id: "P2-liquidity-before-risk",
      title: "Liquidity before risk",
      statement: "Hold enough liquid money to cover essential expenses through a job or income gap before taking market risk. Otherwise a shock forces selling risk assets at the worst time.",
      math: "runway (months) = liquid assets / monthly essential spend; target is 6 months, more if income is single-source or contract-based",
      finmath: ["runwayMonths", "emergencyTarget"],
      refs: []
    },
    {
      id: "P3-expensive-debt-first",
      title: "Repaying debt is a guaranteed return",
      statement: "Clearing a debt at rate d earns a certain, risk-free, tax-free return of d. Revolving credit-card debt (about 36-45% a year) beats any investment's expected return. Carry no balance; investing alongside revolving debt is a mistake.",
      math: "hurdle: invest only if expected after-tax, risk-adjusted return > loan rate; interest cost per year ~ balance x APR",
      finmath: [],
      refs: []
    },
    {
      id: "P4-compounding-and-time",
      title: "Time in the market dominates",
      statement: "Growth compounds, so early money does the most work and delay is expensive. Starting later needs a much larger contribution for the same outcome.",
      math: "FV = PV(1+r)^t ; SIP FV = P x [((1+i)^n - 1)/i] x (1+i) with i the monthly rate; doubling time = ln2 / ln(1+r)",
      finmath: ["fv", "sipFV", "sipRequired", "costOfDelay", "doublingTime"],
      refs: []
    },
    {
      id: "P5-costs-compound",
      title: "Costs compound against you",
      statement: "Fees are certain, returns are not. A 1-percentage-point cost difference compounds into a large fraction of final wealth over decades. Prefer low-cost, direct plans unless a higher cost buys something you can verify.",
      math: "drag = FV(gross) - FV(gross - expense ratio)",
      finmath: ["expenseDrag", "expenseDragSip"],
      refs: ["Bogle, The Little Book of Common Sense Investing (2007)"]
    },
    {
      id: "P6-diversification",
      title: "Do not concentrate unrewarded risk",
      statement: "Combining assets that are not perfectly correlated lowers portfolio volatility without lowering expected return. Concentration in one fund, sector or manager adds risk that the market does not pay you for.",
      math: "sigma_p = sqrt(w' S w), S_ij = vol_i vol_j corr_ij; any correlation below 1 gives sigma_p < weighted average of volatilities",
      finmath: ["portfolioVol", "allocationWeights"],
      refs: ["Markowitz, Portfolio Selection, Journal of Finance (1952)"]
    },
    {
      id: "P7-horizon-matching",
      title: "Match the asset to the horizon",
      statement: "Risk is the chance of not having the money when the goal arrives, not only day-to-day volatility. Money needed within about 3 years should not sit in equity; equity needs a 5+ year horizon to make drawdowns survivable.",
      math: "maxDrawdown = min over t of (V_t / running peak - 1); a goal date earlier than the typical recovery time makes that drawdown permanent",
      finmath: ["maxDrawdown"],
      refs: []
    },
    {
      id: "P8-volatility-drag",
      title: "Average return is not the return you get",
      statement: "Compounded growth is lower than the arithmetic average and falls as volatility rises. Quoted average returns overstate what a buy-and-hold investor actually earns.",
      math: "geometric ~ arithmetic - sigma^2 / 2",
      finmath: ["volatilityDrag", "cagr"],
      refs: []
    },
    {
      id: "P9-real-returns",
      title: "Think in real terms",
      statement: "Purchasing power is what matters. Goal amounts must be inflated to the goal date, and returns judged after inflation using the Fisher relation, not by subtraction.",
      math: "real = (1 + nominal) / (1 + inflation) - 1",
      finmath: ["realRate", "inflate"],
      refs: []
    },
    {
      id: "P10-tax-drag",
      title: "Judge returns after tax",
      statement: "Only after-tax money compounds. Holding listed equity past 12 months cuts the rate on gains, and a yearly exemption can be used up tax-free. Lock-ins and slab-taxed products change what a headline return is worth.",
      math: "equity tax = (STCG x 20% + max(0, LTCG - 1.25L) x 12.5%) x (1 + cess); parameters live in finmath.INDIA_TAX with an asOf label",
      finmath: ["equityTax", "taxFreeHarvestRoom", "isLongTermEquity"],
      refs: []
    },
    {
      id: "P11-rules-over-discretion",
      title: "Automate and use rules",
      statement: "Behaviour is the largest controllable source of investor underperformance. Use automatic contributions, a written target allocation, and threshold-based rebalancing instead of reacting to news or recent performance. A short track record (under one full market cycle) is not evidence of skill.",
      math: "rebalance when |weight - target| exceeds a band (default 5 percentage points), preferring new money over selling",
      finmath: ["rebalance"],
      refs: []
    },
    {
      id: "P12-illiquidity-needs-compensation",
      title: "Lock-ins are a cost",
      statement: "Money you cannot withdraw has less option value. Accept a lock-in only for a clear, quantified benefit (tax saving, a discipline you need). Where the benefit is gone, new money into a lock-in is a pure cost.",
      math: "illiquid share = locked value / total invested; unlock date = purchase date + lock-in period per instalment",
      finmath: ["lockInUnlockDate"],
      refs: []
    },
    {
      id: "P13-sustainable-withdrawal",
      title: "Financial independence is a ratio",
      statement: "The corpus that sustains spending is annual expense divided by a safe withdrawal rate. The classic 4% comes from US data; use a lower rate where inflation, longevity and sequence-of-returns risk are higher.",
      math: "corpus = annual expense / SWR; inflate expense to the retirement date first",
      finmath: ["corpusRequired", "inflate"],
      refs: ["Bengen, Determining Withdrawal Rates Using Historical Data, Journal of Financial Planning (1994)"]
    }
  ];

  const byId = {};
  PRINCIPLES.forEach(p => { byId[p.id] = p; });

  function get(id) {
    return byId[id] || null;
  }

  return { PRINCIPLES, get };
});
