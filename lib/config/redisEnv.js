'use strict';

// Upstash REST credentials under every name they commonly arrive with:
// manual setup (UPSTASH_REDIS_REST_*), Vercel's Upstash integration (KV_REST_API_*),
// or legacy REDIS_URL/REDIS_TOKEN. Only an https URL works with the REST client;
// Vercel also injects REDIS_URL as rediss:// (TCP), which must be ignored.
function redisEnv(env = process.env) {
  const https = (value) => (/^https:\/\//i.test(String(value || '').trim()) ? String(value).trim() : '');
  const url = https(env.UPSTASH_REDIS_REST_URL) || https(env.KV_REST_API_URL) || https(env.REDIS_URL);
  const token = String(env.UPSTASH_REDIS_REST_TOKEN || env.KV_REST_API_TOKEN || env.REDIS_TOKEN || '').trim();
  return { url, token, configured:Boolean(url && token) };
}

module.exports = { redisEnv };
