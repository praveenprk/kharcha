# Kosh investment engine (foundation)

Status: foundation only. Pure maths + deterministic rules + tests. No UI, no AI, no network, no personal data.

## Why it is built this way

An "investment expert" that is only a language model will state plausible numbers it cannot check. So the engine is split in three layers, and the AI (later) sits on top as a narrator, never as the source of numbers.

```
snapshot (your data) --> advisor.analyze() --> findings (numbers + principle id)
                              |                        |
                         finmath.js              principles.js
                       (pure maths)          (first-principles KB)
                                                       |
                                         [LATER] AI layer: explains findings,
                                         answers what-ifs by calling finmath
```

| File | Role |
|---|---|
| `lib/finmath.js` | Pure functions: time value, SIP, XIRR, costs, allocation/rebalance, risk, runway, FI corpus, India equity tax. |
| `lib/principles.js` | 13 ordered first principles. Each names the finmath functions that implement it. |
| `lib/advisor.js` | `analyze(snapshot, opts)` returns findings, each citing a principle with its exact numbers. |
| `test/finmath.test.js`, `test/advisor.test.js` | 75 tests. Reference values were computed independently, not by calling the code under test. |

Run everything: `for t in parser finmath advisor; do node test/$t.test.js; done`

## Principles, in priority order

Earlier ones gate later ones: no return optimisation fixes a missing emergency fund or a 42% credit card.

1. **Surplus is the engine** (savings rate)
2. **Liquidity before risk** (runway months)
3. **Repaying debt is a guaranteed return** (APR vs expected return)
4. **Time in the market dominates** (FV, SIP, cost of delay)
5. **Costs compound against you** (expense-ratio drag)
6. **Do not concentrate unrewarded risk** (diversification)
7. **Match the asset to the horizon** (equity needs 5+ years; under 3 years should not depend on it)
8. **Average return is not the return you get** (volatility drag, about sigma^2/2)
9. **Think in real terms** (Fisher; inflate goals)
10. **Judge returns after tax** (India equity: 20% STCG, 12.5% LTCG above Rs 1.25L, 4% cess)
11. **Automate and use rules** (threshold rebalancing, new money first)
12. **Lock-ins are a cost** (illiquid share, unlock dates)
13. **FI is a ratio** (annual expense / safe withdrawal rate)

## Conventions that matter

- Rates are decimals. Annual rates are effective unless `compounding: "nominal"`.
- SIPs are assumed invested at the start of the month (`timing: "end"` to change).
- Tax parameters live in `finmath.INDIA_TAX` with an `asOf` label (FY2026-27, verified December 2026). Not modelled: surcharge, slab-taxed funds (debt, specified MFs), grandfathering, loss carry-forward.
- Anything the engine cannot compute reliably returns `null` or throws `RangeError`. It never returns NaN.

## Snapshot shape

See the header comment of `lib/advisor.js`. Debts list only balances carried past the due date (a card paid in full each month is not debt).

**Do not commit a real snapshot.** This repo is public. Keep real data in localStorage or a private file.

## Contract for the future AI layer (not built)

1. The model receives `{ snapshot, analyze() result, principles }`.
2. Every number in an answer must appear in `findings[].numbers` or `metrics`. For a new what-if it must call a `finmath` function and quote the result. No mental arithmetic.
3. Explanations cite the `principle` id and its `statement`; no invented rules.
4. State `assumptions` (assumed returns, inflation, tax year) in the answer.
5. Not licensed advice: it explains trade-offs and consequences. It does not pick specific securities or promise returns.
6. Order of work stays: fix findings by severity (critical, warn, info) before discussing optimisation.

## Known limits

- Goal returns are assumptions, not forecasts. The engine always also shows a stress case (2 points lower).
- Correlation and volatility inputs for `portfolioVol` must be supplied by the caller; there is no market data layer yet.
- XIRR can have multiple roots when flows change sign more than once; it returns one bracketed root.
- No CAS import yet, so `holdings` are entered by hand until the parser exists.

## Next steps (in order)

1. "Import as new rows" for CSV, so the data can be restored.
2. CAS PDF parser (in-browser) to fill `holdings`, per-instalment lock-in dates and XIRR.
3. Snapshot builder: Kosh expenses + holdings -> `analyze()` input, shown in a new Insights tab.
4. AI narrator following the contract above.
