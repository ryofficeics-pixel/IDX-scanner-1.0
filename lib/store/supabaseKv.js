'use strict';

// Minimal Redis-like store (get / set with nx+px|ex / del) over the Supabase RPC
// public.stockbit_kv, which guards a private table with a shared secret.
// Env: STOCKBIT_KV_URL (Supabase project URL) plus either
//   SUPABASE_SERVICE_ROLE_KEY (server-side key; preferred), or
//   STOCKBIT_KV_KEY (publishable key) + STOCKBIT_KV_SECRET (shared secret; Supabase stores its SHA-256).

// New-format keys (sb_secret_/sb_publishable_) are not JWTs: Supabase rejects them
// in Authorization (401); send them only as apikey.
const isJwt = (k) => /^eyJ/.test(k);

function supabaseKvEnv(env = process.env) {
  const url = String(env.STOCKBIT_KV_URL || '').trim().replace(/\/$/, '');
  const serviceKey = String(env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  const key = serviceKey || String(env.STOCKBIT_KV_KEY || '').trim();
  const secret = serviceKey ? '' : String(env.STOCKBIT_KV_SECRET || '').trim();
  const https = /^https:\/\//.test(url);
  return { url, key, secret, serviceRole:Boolean(serviceKey), configured:https && (Boolean(serviceKey) || (Boolean(key) && secret.length >= 32)) };
}

function createSupabaseKv({ env = process.env, fetchFn = fetch, timeoutMs = 4000 } = {}) {
  const cfg = supabaseKvEnv(env);
  if (!cfg.configured) return null;
  async function rpc(body) {
    const res = await fetchFn(`${cfg.url}/rest/v1/rpc/stockbit_kv`, {
      method:'POST',
      headers:{ apikey:cfg.key, ...(cfg.serviceRole && isJwt(cfg.key) ? { Authorization:`Bearer ${cfg.key}` } : {}), 'Content-Type':'application/json', Accept:'application/json' },
      body:JSON.stringify({ p_secret:cfg.secret || null, ...body }),
      signal:AbortSignal.timeout(timeoutMs),
    });
    if (!res.ok) throw new Error(`STOCKBIT_KV_HTTP_${res.status}`);
    return res.json();
  }
  return {
    get:(key) => rpc({ p_op:'get', p_key:key }),
    async set(key, value, opts = {}) {
      const ttl = opts.px ?? (opts.ex != null ? opts.ex * 1000 : null);
      return rpc({ p_op:'set', p_key:key, p_value:String(value), p_nx:Boolean(opts.nx), p_ttl_ms:ttl == null ? null : Math.round(ttl) });
    },
    async del(...keys) {
      for (const key of keys) await rpc({ p_op:'del', p_key:key });
      return keys.length;
    },
  };
}

module.exports = { createSupabaseKv, supabaseKvEnv, isJwt };
