'use strict';

const { setWriteCors } = require('../lib/utils/http');
const { authorizeWrite, rateLimit, clientId } = require('../lib/utils/security');

// Lets the UI verify the write key and see which optional integrations are configured.
module.exports = async function handler(req, res) {
  setWriteCors(req, res, 'POST, OPTIONS');
  res.setHeader('Content-Type', 'application/json');
  if (req.method === 'OPTIONS') return res.status(204).end();
  if (req.method !== 'POST') return res.status(405).json({ ok:false, error:'METHOD_NOT_ALLOWED' });
  const limit = rateLimit(`auth:${clientId(req)}`, 10, 60 * 1000);
  if (!limit.allowed) {
    res.setHeader('Retry-After', String(limit.retryAfterSec));
    return res.status(429).json({ ok:false, error:'RATE_LIMITED' });
  }
  if (!authorizeWrite(req, res, (code, body) => res.status(code).json(body))) return;
  return res.status(200).json({
    ok:true,
    ntfyConfigured:Boolean(String(process.env.NTFY_TOPIC || '').trim()),
    supabaseConfigured:Boolean(process.env.SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY),
  });
};
