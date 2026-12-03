'use strict';

const crypto = require('node:crypto');
const { authorizeWrite } = require('../lib/utils/security');
const { recordSession, backfillStep } = require('../lib/runtime/flowRecorder');

// Vercel Cron sends "Authorization: Bearer $CRON_SECRET". API_WRITE_KEY is also accepted for manual runs.
function cronAuthorized(req) {
  const secret = String(process.env.CRON_SECRET || '');
  const auth = String(req.headers?.authorization || '');
  if (secret.length < 16 || !/^Bearer\s+/i.test(auth)) return false;
  const a = crypto.createHash('sha256').update(auth.replace(/^Bearer\s+/i, '').trim()).digest();
  const b = crypto.createHash('sha256').update(secret).digest();
  return crypto.timingSafeEqual(a, b);
}

module.exports = async function handler(req, res) {
  res.setHeader('Content-Type', 'application/json');
  res.setHeader('Cache-Control', 'no-store');
  if (req.method !== 'GET' && req.method !== 'POST') return res.status(405).json({ ok:false, error:'METHOD_NOT_ALLOWED' });
  if (!cronAuthorized(req) && !authorizeWrite(req, res, (code, body) => res.status(code).json(body))) return;
  const date = String(req.query?.date || '');
  if (date && !/^\d{4}-\d{2}-\d{2}$/.test(date)) return res.status(400).json({ ok:false, error:'INVALID_DATE' });
  if (req.query?.mode === 'backfill') {
    const backfill = await backfillStep({ budgetMs:50000, maxDays:10 });
    return res.status(200).json({ ok:!['source_failed', 'write_failed'].includes(backfill.stopped), backfill });
  }
  const report = await recordSession({ date:date || undefined, budgetMs:20000 });
  const ok = report.idx.status === 'ok' || report.ipot.status === 'ok';
  // Today's source failed -> do not also hit it for history in the same run.
  const backfill = !date && report.idx.status !== 'source_failed' && process.env.FLOW_BACKFILL !== '0'
    ? await backfillStep({ budgetMs:28000 }) : null;
  return res.status(200).json({ ok, ...report, backfill });
};
