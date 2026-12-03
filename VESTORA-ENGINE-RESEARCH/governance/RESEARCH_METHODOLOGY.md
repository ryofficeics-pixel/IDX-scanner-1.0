# Research methodology

Black-box, observation-only. Loop per feature: OBSERVE → EXPERIMENT → INFER → RECONSTRUCT → VALIDATE.

1. **Observe** public pages rendered in headless Chromium (`research/tools/crawl.js`): visible text + same-origin JSON responses the page itself requests. No login, no form submission, no API calls the page did not make, no parameter fuzzing of server endpoints.
2. **Experiment** only where computation runs in the visitor's browser (Vestora states the toolkit "berjalan di peramban — tidak ada angka … dikirim ke server"). `research/tools/calcexp.js` fills the calculator inputs one variable at a time and reads the rendered outputs. Server load: one page load per batch.
3. **Infer**: compete hypotheses numerically (e.g. DCF: n=5 vs n=10, EPS vs DPS cash flow, haircut vs FCF ratio; Gordon: g/2 vs gT+2% vs r−5% caps). Keep the one that fits every case; design the next case to break ties.
4. **Reconstruct** in `engines/` with the evidence ID in comments; **validate** by encoding every observation as a regression test (`engines/test/reference.test.js`).
5. Where only output descriptions exist (score, S/R, patterns), implement an INDEPENDENT model and log the gap.

Rate: ≤1 page per 2.5 s; ~25 page loads in total for this phase.
