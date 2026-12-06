// Telegram HTML helpers. Every dynamic value goes through esc().
export function esc(s: unknown): string {
  return String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
export const link = (href: string, text: string) => `<a href="${esc(href)}">${esc(text)}</a>`;
export const code = (s: string) => `<code>${esc(s)}</code>`;
export const short = (a: string) => (a && a.length > 12 ? `${a.slice(0, 6)}…${a.slice(-4)}` : a);
export const isAddr = (s: string) => /^0x[0-9a-fA-F]{40}$/.test(s);
export const isTx = (s: string) => /^0x[0-9a-fA-F]{64}$/.test(s);

const MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const p2 = (n: number) => String(n).padStart(2, '0');
/** "22 Nov 2026 15:20 UTC" (input: unix seconds, ms, ISO or Date) */
export function utc(t: string | number | Date): string {
  const d = typeof t === 'number' ? new Date(t < 1e12 ? t * 1000 : t) : new Date(t);
  if (Number.isNaN(d.getTime())) return '—';
  return `${d.getUTCDate()} ${MON[d.getUTCMonth()]} ${d.getUTCFullYear()} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())} UTC`;
}
export const usd = (n: number | null | undefined) =>
  n === null || n === undefined || !Number.isFinite(n) ? '—'
    : n >= 1000 ? `$${Math.round(n).toLocaleString('en-US')}` : n >= 1 ? `$${n.toFixed(2)}` : `$${n.toPrecision(3)}`;
export const compact = (n: number) => n >= 1e9 ? `${(n / 1e9).toFixed(2)}B` : n >= 1e6 ? `${(n / 1e6).toFixed(2)}M` : n >= 1e3 ? `${(n / 1e3).toFixed(1)}K` : n.toFixed(n < 10 ? 2 : 0);
export const ethAmt = (n: number): string => (n === 0 ? '0' : n < 0.01 ? ethPrice(n) : (n >= 1 ? n.toFixed(3) : n.toFixed(4)).replace(/(\.\d*?)0+$/, '$1').replace(/\.$/, ''));

/** wei (decimal string or bigint) → ETH number */
export const weiToEth = (w: string | bigint | number | null | undefined): number | null => {
  if (w === null || w === undefined || w === '') return null;
  try { const b = BigInt(String(w)); return Number(b / 10n ** 9n) / 1e9 + Number(b % 10n ** 9n) / 1e18; } catch { return null; }
};
/** a Pons coin price in ETH per token, with 4 significant digits and no exponent: 0.0000001535 */
export function ethPrice(n: number | null): string {
  if (n === null || !Number.isFinite(n) || n <= 0) return '—';
  if (n >= 1) return n.toFixed(4).replace(/\.?0+$/, '');
  const zeros = Math.max(0, -Math.floor(Math.log10(n)) - 1);
  return n.toFixed(Math.min(zeros + 4, 20)).replace(/0+$/, '').replace(/\.$/, '');
}
/** "3 min ago", "2 h ago", "4 days ago" (unix seconds) */
export function ago(ts: number, now = Date.now() / 1000): string {
  const s = Math.max(0, Math.round(now - ts));
  if (s < 90) return `${s} s ago`;
  if (s < 90 * 60) return `${Math.round(s / 60)} min ago`;
  if (s < 36 * 3600) return `${Math.round(s / 3600)} h ago`;
  return `${Math.round(s / 86400)} days ago`;
}
