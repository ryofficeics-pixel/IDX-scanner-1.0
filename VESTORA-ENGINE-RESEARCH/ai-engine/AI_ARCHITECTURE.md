# AI research engine (INDEPENDENT)

Vestora claim (E-110): Vesta answers by calling read tools (`get_fundamentals`, `get_stock_price`, `get_financial_ratios`) on its D1 database and links each number to a stock page. Not tested (login).

Design (`engines/ai/tools.js`):
1. **Tools, not memory**: the model may only state numbers returned by tools. Tools are deterministic wrappers over the engines (`get_stock_price`, `get_financial_ratios`, `get_valuation`, `get_technicals`).
2. **Provenance**: every tool result = `{value, source:{dataset, symbol, periodEnd, publishedAt, priceDate, model, assumptions}}`.
3. **As-of discipline**: each call carries `asOf`; fundamentals respect publication date.
4. **Post-hoc grounding check**: `verifyNumbers(answerNumbers, toolOutputs)` flags any number not traceable to a tool output (relative tolerance 0.5%); ungrounded answers are rejected or annotated.
5. **Uncertainty**: valuation outputs echo user assumptions; missing data returns null and must be stated as "data tidak tersedia".
6. Model choice and prompting are out of scope here; no hidden-prompt extraction was attempted on Vestora.
