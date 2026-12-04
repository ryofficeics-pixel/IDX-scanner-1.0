# Scoring & signal model

Code: `engines/scoring/composite.js` — INDEPENDENT model shaped by observed behaviour.

Observed (E-080/E-081): 11 components; groups Fundamental and Technical; "Kelengkapan data"; missing component weight forfeited, not zero; ratings Lemah/Netral/Baik; drivers "menaikkan/menurunkan".

Model:
1. Component score sᵢ ∈ [0,100] by piecewise-linear mapping (`linear(v, bad, good)`) or tanh of sector premium (`relative`).
2. Group score = Σ wᵢsᵢ / Σ wᵢ over components with data.
3. Overall = mean of available group scores (H-11).
4. Completeness = Σ w(available) / Σ w(all) (H-13).
5. Rating bands default Baik ≥ 62, Netral ≥ 44, else Lemah (H-12; configurable).
6. Drivers = top-3 by weight·(s − 50).

Default components (weights): ROE 1.2, ROA 0.8, Piotroski 1, earnings growth 0.8, DER 0.8, PE premium 0.8, PBV premium 0.6, trend 1, RSI 0.6, 60d momentum 0.8, 20d net-foreign share 0.8. These weights are NOT Vestora's (U-02) and must be calibrated by out-of-sample rank-IC before use as a gate.

Signal semantics: score is a ranking feature, not a buy/sell call. Buy/watch/avoid labels must come from validated rules (event study + backtest), and correlations are not causal.
