#!/usr/bin/env node
'use strict';

// Backfill the flow archive from the IDX daily stock summary, one trading day at a time.
// Run from your own computer (IDX blocks most cloud IPs). Polite by default: one request
// every 4 s. Re-running is safe (upsert); use --from to resume. Holiday data covers 2026+ only;
// earlier holidays are requested and simply yield no rows.
//
//   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... node scripts/backfillFlow.js --from 2021-01-04 --to 2026-12-02
//   node scripts/backfillFlow.js --from 2024-01-02 --to 2024-01-31 --out flow.jsonl   (file only, no Supabase)

const fs = require('fs');
const { getStockSummaryForDate } = require('../lib/providers/idxProvider');
const archive = require('../lib/store/flowArchive');
const { isTradingDay } = require('../lib/market/holidays');

function arg(name, fallback) {
  const i = process.argv.indexOf(`--${name}`);
  return i > 0 ? process.argv[i + 1] : fallback;
}
const addDay = (iso) => new Date(Date.parse(iso + 'T00:00:00Z') + 86400000).toISOString().slice(0, 10);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function main() {
  const from = arg('from'), to = arg('to', new Date().toISOString().slice(0, 10));
  const out = arg('out'), delayMs = Math.max(2000, Number(arg('delay-ms', 4000)));
  if (!/^\d{4}-\d{2}-\d{2}$/.test(from || '') || !/^\d{4}-\d{2}-\d{2}$/.test(to)) throw new Error('Usage: --from YYYY-MM-DD [--to YYYY-MM-DD] [--out file.jsonl] [--delay-ms 4000]');
  if (!out && !archive.config()) throw new Error('Set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY, or pass --out');
  let failures = 0;
  for (let d = from; d <= to; d = addDay(d)) {
    if (!isTradingDay(d)) continue;
    let line;
    try {
      const rows = (await getStockSummaryForDate(d)).filter((r) => !r.tradeDate || r.tradeDate === d);
      const db = rows.map((r) => archive.dailyRow(r, d, 'idx-stock-summary')).filter(Boolean);
      const withForeign = db.filter((r) => r.foreign_buy != null).length;
      if (!db.length) line = `${d} no rows for this date`;
      else if (out) { fs.appendFileSync(out, db.map((r) => JSON.stringify(r)).join('\n') + '\n'); line = `${d} saved ${db.length} rows (${withForeign} with foreign)`; }
      else {
        const w = await archive.upsertDaily(db);
        line = w.ok ? `${d} upserted ${w.written} rows (${withForeign} with foreign)` : `${d} WRITE FAILED ${w.error} ${w.upstreamStatus || ''}`;
        if (!w.ok) throw Object.assign(new Error(line), { logged:true });
      }
      failures = 0;
    } catch (e) {
      failures++;
      line = e.logged ? e.message : `${d} SOURCE FAILED ${e.message}`;
    }
    console.log(line);
    if (failures >= 5) { console.error('Stopping after 5 consecutive failures. Resume later with --from', d); process.exitCode = 1; return; }
    await sleep(delayMs);
  }
}

main().catch((e) => { console.error(e.message); process.exitCode = 1; });
