export type Row = {
  id: number; kind: 'flip' | 'draw'; result: number | null; outcome: 'heads' | 'tails' | null;
  entries: number | null; listHash: string | null; jobId: string | null; backend: string | null; source: string;
  bitOffset: number | null; bitsUsed: number | null; jobFinished: string | null; fulfilled: boolean;
  requestTx: string | null; fulfillTx: string | null; block: number | null; at: string | null; external: boolean; winner?: string;
};
export type Feed = { ledger: string | null; explorer: string; total: number; flips: number; draws: number; rows: Row[] };

async function j<T>(res: Response): Promise<T> {
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error((body as { error?: string }).error || `HTTP ${res.status}`);
  return body as T;
}
export const getFeed = (limit = 30) => fetch(`/api/feed?limit=${limit}`, { cache: 'no-store' }).then((r) => j<Feed>(r));
export const getHealth = () => fetch('/api/health', { cache: 'no-store' }).then((r) => j<any>(r));
export const getConfig = () => fetch('/api/config', { cache: 'no-store' }).then((r) => j<{ ca: string | null; pons: string | null; repo: string | null; commit: string | null }>(r));
export const postFlip = () => fetch('/api/flip', { method: 'POST' }).then((r) => j<Row>(r));
export const postDraw = (entries: string[]) =>
  fetch('/api/draw', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ entries }) }).then((r) => j<Row & { winner: string }>(r));

export type Snapshot = { source: string; token: string; snapshotBlock: number; rule: string };
export const postHolderDraw = () =>
  fetch('/api/draw/holders', { method: 'POST' }).then((r) => j<Row & { winner: string; snapshot: Snapshot }>(r));
export const getHolders = () => fetch('/api/holders', { cache: 'no-store' }).then((r) => j<{ token: string | null; wallets: number; lastBlock: number | null }>(r));

export const shortJob = (id: string | null) => (id ? (id.length > 12 ? id.slice(0, 6) + '…' + id.slice(-4) : id) : '');
export const shortHash = (h: string | null) => (h ? h.slice(0, 8) + '…' + h.slice(-6) : '');
export const ago = (iso: string | null) => {
  if (!iso) return '';
  const s = Math.max(0, (Date.now() - Date.parse(iso)) / 1000);
  if (s < 60) return `${Math.floor(s)}s ago`;
  if (s < 3600) return `${Math.floor(s / 60)}m ago`;
  if (s < 86400) return `${Math.floor(s / 3600)}h ago`;
  return `${Math.floor(s / 86400)}d ago`;
};
export const utc = (iso: string | null) => (iso ? iso.replace('T', ' ').slice(0, 19) + ' UTC' : '');
