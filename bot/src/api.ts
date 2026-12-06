// Qflip API (server/src/api.mjs, on us1 at 127.0.0.1:4293). Flip/draw are POSTs rate-limited by the API per X-Real-IP;
// the agent sends "tg:<telegram user id>" so every Telegram member has their own limit.
import { caFromFile, cfg, log } from './config.js';

export interface Result {
  id: number; kind: 'flip' | 'draw'; result: number | null; outcome: 'heads' | 'tails' | null; entries: number | null; listHash: string | null;
  jobId: string | null; backend: string | null; source: string | null; bitOffset: number | null; bitsUsed: number | null; jobFinished: string | null;
  fulfilled: boolean; requestTx: string | null; fulfillTx: string | null; block: number | null; at: string | null; winner?: string;
}
export interface Feed { ledger: string | null; total: number; flips: number; draws: number; rows: Result[] }
export interface Health {
  ok: boolean; ledger: string | null; indexer: { lastBlock: number | null; lastIndexedAt: string | null; error: string | null };
  keeper: { live: boolean; queued: number; lastTxAt: string | null };
  pool: { source: string | null; jobId: string | null; backend: string | null; jobFinished: string | null; remainingBits: number; jobs: number; fetching: boolean };
}

const UA = { 'user-agent': 'qflip-agent/0.1 (+https://qflip.xyz)' };

/** API error with a status the replies can map to friendly text */
export class ApiError extends Error { constructor(public status: number, msg: string) { super(msg); } }

export async function call<T>(method: 'GET' | 'POST', path: string, o: { body?: unknown; user?: number; timeoutMs?: number } = {}): Promise<T> {
  let r: Response;
  try {
    r = await fetch(cfg.api + path, {
      method, signal: AbortSignal.timeout(o.timeoutMs ?? 12_000),
      headers: { ...UA, ...(o.body !== undefined ? { 'content-type': 'application/json' } : {}), ...(o.user ? { 'x-real-ip': `tg:${o.user}` } : {}) },
      body: o.body !== undefined ? JSON.stringify(o.body) : undefined,
    });
  } catch (e) { throw new ApiError(0, (e as Error).name === 'TimeoutError' ? 'timeout' : 'unreachable'); }
  let body: any = null;
  try { body = await r.json(); } catch { body = null; }
  if (!r.ok) throw new ApiError(r.status, String(body?.error ?? `HTTP ${r.status}`));
  return body as T;
}

export const flip = (user: number) => call<Result>('POST', '/api/flip', { user, timeoutMs: cfg.flipTimeoutMs });
export const draw = (user: number, entries: string[]) => call<Result>('POST', '/api/draw', { user, body: { entries }, timeoutMs: cfg.flipTimeoutMs });
export const getFeed = (limit = 10) => call<Feed>('GET', `/api/feed?limit=${limit}`);
export const getHealth = () => call<Health>('GET', '/api/health');
export const getResult = (id: number) => call<Result>('GET', `/api/result/${id}`);

// ---------------------------------------------------------------- live CA (runtime value, never hard-coded)
let caCache = { at: 0, ca: '' };
export const currentCa = () => caFromFile() || caCache.ca;
export async function refreshCa(force = false): Promise<string> {
  const f = caFromFile();
  if (f) return f;
  if (!force && Date.now() - caCache.at < 60_000) return caCache.ca;
  try {
    const c = await call<{ ca: string | null }>('GET', '/api/config');
    const ca = typeof c.ca === 'string' && /^0x[0-9a-fA-F]{40}$/.test(c.ca) ? c.ca.toLowerCase() : '';
    if (ca && ca !== caCache.ca) log(`$QFLIP CA is now known: ${ca}`);
    caCache = { at: Date.now(), ca: ca || caCache.ca };
  } catch { caCache.at = Date.now() - 45_000; }
  return caCache.ca;
}
/** ledger address from /api/health (cached in cfg.ledger) */
export async function refreshLedger(): Promise<void> {
  try { const h = await getHealth(); cfg.ledger = h.ledger ? h.ledger.toLowerCase() : ''; } catch { /* keep last */ }
}
export const setCaForTest = (ca: string) => { caCache = { at: Date.now(), ca: ca.toLowerCase() }; };
