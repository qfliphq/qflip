// The product core in Telegram: /flip, /draw, /recheck <id>, /ledger. Pure formatting is exported for tests.
import type { Bot, Context } from 'grammy';
import { cfg, log, PROOF_URL, TX_URL } from './config.js';
import { ApiError, draw, flip, getFeed, getHealth, getResult, type Feed, type Health, type Result } from './api.js';
import { ago, code, esc, link } from './format.js';
import { appendJsonl } from './store.js';

const opts = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

/** friendly English for any API failure; never a stack trace */
export function errorText(e: unknown): string {
  const status = e instanceof ApiError ? e.status : 0;
  const msg = e instanceof Error ? e.message : '';
  if (status === 503 && /ledger not live/i.test(msg)) return "The Qflip ledger isn't live on Robinhood Chain yet, so results can't be recorded. Flips open the moment it is. Watch x.com/qflipHQ.";
  if (status === 503) return 'The quantum bit pool is refilling from IBM Quantum. Give it a few minutes and try again.';
  if (status === 429 && /busy/i.test(msg)) return 'Lots of flips in the queue right now. Try again in a moment.';
  if (status === 429) return 'One at a time: wait a few seconds, then try again.';
  if (status === 400) return esc(msg.charAt(0).toUpperCase() + msg.slice(1)) + '.';
  if (status === 0 && msg === 'timeout') return 'The chain took too long to confirm. Your result may still land: check the live feed on qflip.xyz in a minute.';
  return "Couldn't reach the flip service right now. Try again in a minute, or use qflip.xyz.";
}

const bitLine = (r: Result) => {
  const src = r.source === 'ibm' || !r.source ? 'IBM job' : 'Job';
  return [`${src} ${code(r.jobId ?? '?')}`, `backend ${code(r.backend ?? '?')}`, `bit #${esc(r.bitOffset ?? '?')}`].join(' · ');
};
const proofLine = (r: Result) => [r.fulfillTx ? link(TX_URL(r.fulfillTx), 'On-chain record') : null, link(PROOF_URL(r.id), 'Recheck it')].filter(Boolean).join(' · ');

export function flipHtml(r: Result): string {
  const face = r.outcome === 'heads' ? 'HEADS |0⟩' : r.outcome === 'tails' ? 'TAILS |1⟩' : `result ${esc(r.result)}`;
  return [`<b>${face}</b>`, bitLine(r), `Flip #${esc(r.id)} · ${proofLine(r)}`].join('\n');
}

export function drawHtml(r: Result, entries: string[]): string {
  const i = Number(r.result);
  const n = r.entries ?? entries.length;
  const winner = r.winner ?? entries[i] ?? '?';
  const h = r.listHash ? `${r.listHash.slice(0, 10)}…${r.listHash.slice(-6)}` : '?';
  return [`<b>Winner: ${esc(winner)}</b>`, `#${esc(i + 1)} of ${esc(n)} · list hash ${code(h)}`, bitLine(r), `Draw #${esc(r.id)} · ${proofLine(r)}`].join('\n');
}

/** entries from the text after /draw (one per line; a single line may use commas) or from a replied-to message */
export function parseEntries(text: string): string[] {
  const t = text.replace(/^\/draw(@\w+)?/i, '').trim();
  if (!t) return [];
  let parts = t.split(/\r?\n/);
  if (parts.length === 1 && parts[0].includes(',')) parts = parts[0].split(',');
  return parts.map((s) => s.replace(/^\s*(?:\d{1,4}[.)]|[-*•])\s+/, '').trim()).filter(Boolean);
}

export function drawProblem(entries: string[]): string | null {
  if (entries.length < 2) return 'Send the entries one per line after /draw (at least 2), or reply /draw to a message that holds the list.\n<code>/draw\nalice\nbob\ncarol</code>';
  if (entries.length > 2000) return `That's ${entries.length} entries; a draw takes up to 2000.`;
  if (entries.some((e) => e.length > 100)) return 'Each entry can be up to 100 characters.';
  return null;
}

export function ledgerHtml(h: Health | null, f: Feed | null): string {
  const lines = ['<b>Qflip ledger</b>'];
  if (h?.ledger) lines.push(`Contract on Robinhood Chain: ${link(`${cfg.explorer}/address/${h.ledger}`, 'QflipLedger')} (no funds, no fee)`);
  else lines.push("The ledger contract isn't live yet.");
  if (f) lines.push(`Results recorded: <b>${esc(f.total)}</b> (${esc(f.flips)} flips, ${esc(f.draws)} draws)`);
  const last = f?.rows?.[0];
  if (last?.at) lines.push(`Latest: ${last.kind === 'draw' ? 'draw' : esc(last.outcome ?? 'flip')} #${esc(last.id)}, ${esc(ago(Date.parse(last.at) / 1000))}`);
  if (h?.pool) {
    const p = h.pool;
    lines.push(p.jobId ? `Current job ${code(p.jobId)} on ${code(p.backend ?? '?')} · ${esc(p.remainingBits)} unused bits` : `Quantum bit pool: ${p.fetching ? 'a new IBM job is running' : 'waiting for the next IBM job'}`);
  }
  lines.push(`Check it yourself: ${link(cfg.site + '/proof', 'qflip.xyz/proof')}`);
  return lines.join('\n');
}

export function recheckHtml(r: Result): string {
  const what = r.kind === 'draw' ? `Draw #${esc(r.id)}: winner ${esc(r.winner ?? `#${Number(r.result) + 1}`)} of ${esc(r.entries)}` : `Flip #${esc(r.id)}: <b>${r.outcome === 'heads' ? 'HEADS |0⟩' : r.outcome === 'tails' ? 'TAILS |1⟩' : 'pending'}</b>`;
  return [what, bitLine(r), proofLine(r)].join('\n');
}

/** per-member in-flight guard: one flip/draw at a time per member */
const inFlight = new Set<number>();

export function installQflip(bot: Bot) {
  const rp = (ctx: Context) => (ctx.msg ? { message_id: ctx.msg.message_id, allow_sending_without_reply: true } : undefined);

  async function measured(ctx: Context, kind: 'flip' | 'draw', run: () => Promise<string>) {
    const uid = ctx.from?.id;
    if (!uid || !ctx.chat) return;
    if (inFlight.has(uid)) return void ctx.reply('Your last one is still being measured.', { reply_parameters: rp(ctx) }).catch(() => {});
    inFlight.add(uid);
    const wait = await ctx.reply(kind === 'flip' ? 'Measuring a qubit…' : 'Drawing with quantum bits…', { reply_parameters: rp(ctx) }).catch(() => null);
    let html: string;
    try { html = await run(); appendJsonl(cfg.chatLogFile, { dir: kind, chat: ctx.chat.id, user: uid, ok: true }); }
    catch (e) {
      html = errorText(e);
      appendJsonl(cfg.chatLogFile, { dir: kind, chat: ctx.chat.id, user: uid, ok: false, status: e instanceof ApiError ? e.status : null, err: (e as Error).message?.slice(0, 120) });
      log(`${kind}: ${e instanceof ApiError ? e.status : '?'} ${(e as Error).message}`);
    } finally { inFlight.delete(uid); }
    if (wait) await bot.api.editMessageText(ctx.chat.id, wait.message_id, html, opts).catch(() => ctx.reply(html, { ...opts, reply_parameters: rp(ctx) }).catch(() => {}));
    else await ctx.reply(html, { ...opts, reply_parameters: rp(ctx) }).catch(() => {});
  }

  bot.command('flip', (ctx) => measured(ctx, 'flip', async () => flipHtml(await flip(ctx.from!.id))));

  bot.command('draw', async (ctx) => {
    let entries = parseEntries(ctx.msg?.text ?? '');
    if (entries.length === 0 && ctx.msg?.reply_to_message) entries = parseEntries('/draw ' + (ctx.msg.reply_to_message.text ?? ctx.msg.reply_to_message.caption ?? ''));
    const bad = drawProblem(entries);
    if (bad) return void ctx.reply(bad, { ...opts, reply_parameters: rp(ctx) }).catch(() => {});
    return measured(ctx, 'draw', async () => drawHtml(await draw(ctx.from!.id, entries), entries));
  });

  bot.command('recheck', async (ctx) => {
    const id = Number(String(ctx.match ?? '').trim().replace(/^#/, ''));
    if (!Number.isInteger(id) || id < 0) return void ctx.reply(`Send it like this: <code>/recheck 12</code>, or open ${link(cfg.site + '/proof', 'qflip.xyz/proof')}.`, { ...opts, reply_parameters: rp(ctx) });
    try { await ctx.reply(recheckHtml(await getResult(id)), { ...opts, reply_parameters: rp(ctx) }); }
    catch (e) { await ctx.reply(e instanceof ApiError && e.status === 404 ? `No result #${id} yet.` : errorText(e), { ...opts, reply_parameters: rp(ctx) }).catch(() => {}); }
  });

  bot.command('ledger', async (ctx) => {
    const [h, f] = await Promise.all([getHealth().catch(() => null), getFeed(1).catch(() => null)]);
    await ctx.reply(ledgerHtml(h, f), { ...opts, reply_parameters: rp(ctx) }).catch(() => {});
  });
}
