'use strict';

const crypto = require('node:crypto');
const { authorizeWrite } = require('../lib/utils/security');
const { recordSession } = require('../lib/runtime/flowRecorder');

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
  const report = await recordSession({ date:date || undefined });
  const ok = report.idx.status === 'ok' || report.ipot.status === 'ok';
  return res.status(200).json({ ok, ...report });
};
