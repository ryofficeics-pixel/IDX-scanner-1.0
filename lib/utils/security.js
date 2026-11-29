'use strict';

const crypto = require('node:crypto');

const MIN_KEY_LENGTH = 16;

function configuredKey() {
  const key = String(process.env.API_WRITE_KEY || '').trim();
  return key.length >= MIN_KEY_LENGTH ? key : '';
}

function safeEqual(a, b) {
  const ha = crypto.createHash('sha256').update(String(a)).digest();
  const hb = crypto.createHash('sha256').update(String(b)).digest();
  return crypto.timingSafeEqual(ha, hb);
}

function presentedKey(req) {
  const headers = req.headers || {};
  const direct = headers['x-api-key'];
  if (direct) return String(direct).trim();
  const auth = String(headers.authorization || '');
  return /^Bearer\s+/i.test(auth) ? auth.replace(/^Bearer\s+/i, '').trim() : '';
}

/**
 * Fail-closed shared-secret check for state-changing endpoints.
 * Returns true when the request may proceed; otherwise sends the response.
 */
function authorizeWrite(req, res, respond) {
  const expected = configuredKey();
  if (!expected) {
    respond(503, { ok:false, status:'error', error:'AUTH_NOT_CONFIGURED', message:'Set API_WRITE_KEY (min 16 chars) to enable this endpoint.' });
    return false;
  }
  const given = presentedKey(req);
  if (!given || !safeEqual(given, expected)) {
    respond(401, { ok:false, status:'error', error:'UNAUTHORIZED' });
    return false;
  }
  return true;
}

// Best-effort per-instance sliding-window limiter. Serverless instances do not
// share memory, so this bounds abuse per warm instance rather than globally.
const buckets = new Map();
function rateLimit(key, max, windowMs, now = Date.now()) {
  const hits = (buckets.get(key) || []).filter((t) => now - t < windowMs);
  if (hits.length >= max) {
    buckets.set(key, hits);
    return { allowed:false, retryAfterSec:Math.max(1, Math.ceil((windowMs - (now - hits[0])) / 1000)) };
  }
  hits.push(now);
  buckets.set(key, hits);
  if (buckets.size > 5000) {
    for (const [k, v] of buckets) if (!v.length || now - v[v.length - 1] >= windowMs) buckets.delete(k);
  }
  return { allowed:true, retryAfterSec:0 };
}

function clientId(req) {
  const fwd = String((req.headers && req.headers['x-forwarded-for']) || '').split(',')[0].trim();
  return fwd || (req.socket && req.socket.remoteAddress) || 'unknown';
}

class BodyError extends Error {
  constructor(code, message) { super(message); this.code = code; }
}

async function readJsonBody(req, maxBytes = 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    if (typeof req.body === 'string') {
      if (Buffer.byteLength(req.body) > maxBytes) throw new BodyError('PAYLOAD_TOO_LARGE', 'body too large');
      return JSON.parse(req.body || '{}');
    }
    if (Buffer.isBuffer(req.body)) {
      if (req.body.length > maxBytes) throw new BodyError('PAYLOAD_TOO_LARGE', 'body too large');
      return JSON.parse(req.body.toString('utf8') || '{}');
    }
    return req.body;
  }
  const chunks = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > maxBytes) throw new BodyError('PAYLOAD_TOO_LARGE', 'body too large');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

/** Debug fault-injection is off in production unless ALLOW_DEBUG=1. */
function debugAllowed() {
  if (process.env.ALLOW_DEBUG === '1') return true;
  return process.env.VERCEL_ENV !== 'production';
}

module.exports = { authorizeWrite, rateLimit, clientId, readJsonBody, BodyError, debugAllowed, safeEqual, MIN_KEY_LENGTH };
