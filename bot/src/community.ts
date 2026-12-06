// When and how the agent talks (PANDUAN §0b B, C, E). Moderation runs before this: removed messages never get here.
//  B1 other bots ignored · B2 private chat: always answered · B3 mention / reply to the agent: answered
//  B4 a reply to another member: their conversation, silent · B5 questions answered · B6 greetings: one short warm line
//  B7 praise: thanks · B8 doubt ("dead", "rug", "scam"): ONE calm answer with live facts · B9 new accounts (<3 days) with empty hype: silent
//  B10 bursts from one member merged (6 s quiet, max 20 s) · B11 1 reply / member / 8 s, ≤ 40 AI replies / group / 10 min, daily LLM cap
//  C  dev called directly or a reply to an admin's post → silent + DM to the owner (1 / member / 3 h);
//     "stop bot / want a real dev" → silent to that member for 12 h + DM to the owner. Group replies carry a small "auto reply" label.
import type { Bot, Context } from 'grammy';
import { ADDR_URL, cfg, log, PROOF_URL } from './config.js';
import { ago, esc, link } from './format.js';
import { brainAnswer, isHard, liveState, llmOn } from './llm.js';
import type { Feed, Health } from './api.js';
import { currentCa, refreshCa } from './api.js';
import { caMsg, linksMsg } from './commands.js';
import { isAdmin, isGroup } from './moderate.js';
import { appendCapped, appendJsonl, readJson, writeJson } from './store.js';
import { joinedAt } from './join.js';
import { dmOwners, once } from './owner.js';
import { type TeamAnswer } from './llm.js';

const opts = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

// ---------------------------------------------------------------- what the member said
const ID_WORDS = /\b(aku|saya|gw|gue|kamu|gak|ga|nggak|ngga|enggak|yang|apa|apakah|kapan|gimana|bagaimana|bisa|ini|itu|dong|nih|aja|udah|sudah|masih|kok|sih|banget|tolong|kenapa|mau|dan|atau|devnya|tidak|belum|pagi|malam|siang|sore|keren|mantap)\b/i;
export const isIndonesian = (t: string) => ID_WORDS.test(t);

export const QWORDS = /^(what|whats|what's|how|when|wen|where|why|who|which|is|are|can|could|does|do|did|will|should|any|anyone|apa|apakah|kapan|gimana|bagaimana|berapa|dimana|di mana|kenapa|mengapa|siapa|bisa|boleh)\b/i;
export const TOPIC_Q = /\b(ca|contract|kontrak|dev|devs|roadmap|listing|listed|price|harga|rug|rugged|scam|dex|lp|liquidity|gas|launch\w*|token|airdrop|chart|mc|market ?cap)\b/i;
export const isQuestion = (t: string) => /\?/.test(t) || QWORDS.test(t.trim()) || /\b(wen|kapan|gimana|berapa)\b/i.test(t) || TOPIC_Q.test(t);

export const GREETING = /^(gm+|gn+|good (morning|night|evening|afternoon)|hi+|hey+|hello+|hallo|halo+|yo+|sup|wassup|pagi|selamat (pagi|siang|sore|malam)|malam|met (pagi|malam)|morning|evening)\b[\s!.,a-z]{0,20}$/i;
export const PRAISE = /\b(bullish|gem|mantap|keren|lfg|amazing|great|love|nice|based|solid|goat|cool|awesome|insane|sick|gila|josss?|top)\b/i;
const PROJECT_REF = /\b(qflip|\$qflip|project|proyek|dev|devs|team|tim|this|agent|site|web|flip|draw|it)\b/i;
export const DOUBT = /\b(dead|rug(ged|pull)?|scam(mer)?|dev (ran|left|gone|kabur|ngilang)|kabur|mati|abandoned|exit ?scam|ponzi|fake|honeypot)\b/i;
export const DEV_ACTIVE = /\b(dev|devs|devnya|developer|team|tim)\b.{0,25}\b(active|alive|here|around|working|still|aktif|masih|ada|building)\b|\b(is|are)\b.{0,10}\b(the )?(dev|devs|team)\b.{0,10}\b(active|alive|here|around)\b|\b(any|ada) (dev|devs)\b|\bstill building\b/i;
export const BOT_Q = /\b(are|r) (you|u) (a |an )?(bot|ai|robot|real|human|person|agent)\b|\b(kamu|lu|lo|elu) (itu )?(bot|ai|robot|manusia|orang)\b|\bis this (a )?(bot|ai)\b|\bu a bot\b/i;
/** calling the dev directly: "@dev …", "dev, …", "dev pls", "hey dev" */
export const DEV_CALL = /(^|\s)@dev\b|^(hey |hi |yo |oi |halo |bro )?(dev|devs|developer)\s*[,:!]|^(hey |hi |yo |oi |halo )(dev|devs)\b|\bdev,? (pls|please|tolong|plz)\b/i;
export const WANT_HUMAN = /\b(stop|shut up|diam)\b.{0,10}\b(bot|agent|ai)\b|\b(want|need|mau|minta)\b.{0,15}\b(real|actual|asli|human|manusia)\b.{0,10}\b(dev|person|human|orang)?\b|\bspeak as a human\b|\bwhere('?s| is) the (real )?dev\b|\bdev (ke ?mana|dimana)\b|\bno more bot\b/i;
export const HYPE_ONLY = /^[\s\p{Extended_Pictographic}\u{FE0F}!.🚀🔥💎]*(pump( it)?|lfg+|moon|send it|wagmi|let'?s go+|to the moon|ape)?[\s\p{Extended_Pictographic}\u{FE0F}!.🚀🔥💎]*$/iu;
export const FEEDBACK = /\b(bug|broken|error|doesn'?t work|not working|stuck|issue|problem|slow|crash\w*|fail(s|ed|ing)?|should (add|have|support)|please add|feature request|suggest(ion)?|idea|would be (nice|great|cool)|can you add|feedback)\b|\b(saran|usul|usulan|lemot|ga bisa|gak bisa|nggak bisa|tidak bisa|masukan|keluhan|rusak|gagal|ribet|bingung)\b/i;

export type Route = 'silent' | 'answer' | 'quick' | 'dev' | 'agent' | 'doubt' | 'greet' | 'praise' | 'devcall' | 'wanthuman';
export interface RouteCtx { private: boolean; toAgent: boolean; replyToOther: boolean; replyToAdmin: boolean; senderIsAdmin: boolean; newAccount: boolean }

/** pure routing for one (merged) member message */
export function route(text: string, o: RouteCtx): Route {
  const t = text.trim();
  if (!t) return 'silent';
  if (o.private) return quickReply(t) ? 'quick' : DEV_ACTIVE.test(t) ? 'dev' : BOT_Q.test(t) ? 'agent' : 'answer';
  if (o.senderIsAdmin && !o.toAgent) return 'silent';
  if (WANT_HUMAN.test(t)) return 'wanthuman';
  if (!o.toAgent && (DEV_CALL.test(t) || o.replyToAdmin)) return 'devcall';
  if (o.replyToOther && !o.toAgent) return 'silent';
  if (quickReply(t)) return 'quick';
  if (DEV_ACTIVE.test(t)) return 'dev';
  if (BOT_Q.test(t)) return 'agent';
  if (o.toAgent) return 'answer';
  if (DOUBT.test(t) && !/\?\s*$/.test(t) || /\b(project|this|it|dev) (is )?(dead|a scam|a rug|rugged)\b/i.test(t)) return 'doubt';
  if (isQuestion(t)) return 'answer';
  if (GREETING.test(t)) return 'greet';
  if (o.newAccount && HYPE_ONLY.test(t)) return 'silent';
  if (PRAISE.test(t) && PROJECT_REF.test(t)) return 'praise';
  return 'silent';
}

/** one-word link requests get the official link at once */
export function quickReply(text: string, ca = currentCa()): string | null {
  const k = text.trim().toLowerCase().replace(/[?!.\s]+$/g, '').replace(/^(the |your |ur |pls |please )/, '');
  if (/^(x|twitter|x link|twitter link|link x|socials?)$/.test(k)) return `Our X: ${link('https://x.com/qflipHQ', 'x.com/qflipHQ')}`;
  if (/^(ca|contract|contract address|token address)$/.test(k)) return caMsg(ca);
  if (/^(web|website|site|link web|app)$/.test(k)) return `Website: ${link(cfg.site, 'qflip.xyz')} · draw: ${link(cfg.site + '/draw', 'qflip.xyz/draw')} · or just send /flip here.`;
  if (/^(chart|dex|dexscreener)$/.test(k)) return ca ? linksMsg(ca) : 'No chart yet: $QFLIP is not launched. The CA will be posted only in the pinned message, on qflip.xyz and x.com/qflipHQ.';
  if (/^(links?|all links|official links?|info)$/.test(k)) return linksMsg(ca);
  if (/^(proof|verify)$/.test(k)) return `Recheck any result: ${link(cfg.site + '/proof', 'qflip.xyz/proof')} · or /recheck &lt;number&gt; here.`;
  return null;
}

// ---------------------------------------------------------------- fixed answers (no LLM needed)
const pick = <T,>(a: T[]) => a[Math.floor(Math.random() * a.length)];
export const AGENT_ANSWER = {
  en: "I'm the Qflip agent, an AI agent run by the team. I answer here around the clock, and the dev is active and reads the chat.",
  id: 'Aku agent Qflip, AI agent yang dijalankan tim. Aku jawab di sini 24 jam, dan dev-nya aktif dan baca chat ini.',
};
export const DEV_ANSWER = {
  en: 'Yes, the dev is active, watches the community and is building the site and the project right now. What you can check yourself:',
  id: 'Iya, dev aktif, terus memantau komunitas dan sedang membangun situs dan project-nya. Yang bisa kamu cek sendiri:',
};
export const DOUBT_ANSWER = {
  en: "Fair to want proof before trusting anything. Here's what's checkable right now:",
  id: 'Wajar mau bukti dulu. Ini yang bisa dicek sekarang:',
};
export const GREETS = { en: ['gm, good to have you here.', 'Hey, welcome by. /flip is open if you want a qubit to decide something.', 'Good to see you. Ask anything about Qflip.'],
  id: ['Pagi juga, senang kamu di sini.', 'Halo, coba /flip kalau mau qubit yang mutusin.', 'Hai, tanya aja soal Qflip.'] };
export const THANKS = { en: ['Thanks, that means a lot to the team.', 'Appreciate it. Tell a friend to /flip.', 'Glad you like it. The dev reads this too.'],
  id: ['Makasih, berarti banget buat tim.', 'Makasih! Ajak teman coba /flip.', 'Senang kamu suka. Dev-nya baca ini juga.'] };
export const FEEDBACK_ANSWER = { en: 'Thanks, logged for the dev. Every idea and bug here gets read.', id: 'Makasih, sudah dicatat untuk dev. Setiap ide dan bug di sini dibaca.' };

/** keyword FAQ from qflip.xyz (used when the LLM is off or fails) */
export const FAQ: [RegExp, string][] = [
  [/\b(real|really|actual|beneran|asli)\b.{0,30}\b(quantum|ibm|qubit)|\bquantum computer\b/i, 'Yes. Qflip runs a one-qubit circuit (a Hadamard gate, then a measurement) on IBM Quantum hardware. The job ID and backend of every batch are public on qflip.xyz/proof, with the raw bits it returned.'],
  [/\b(many|batch|batches|one job|shots?)\b/i, 'IBM queues can take minutes, so Qflip runs one job with thousands of shots and gives each result the next unused bit. Every bit is used once, and each result shows its job ID and exact bit position.'],
  [/\b(on-?chain|ledger|contract|recorded|record)\b/i, 'Each result is two events on Robinhood Chain: Requested, then Fulfilled with the result, the IBM job ID, the backend and the bit offset. The contract holds no funds and charges nothing. /ledger shows it live.'],
  [/\b(rig|rigged|pick|cheat|manipulat\w*|fair|curang)\b/i, 'The bits are fetched before anyone asks, published in full and handed out strictly in order. A skipped or reused bit would show as a gap or repeat in the on-chain offsets, which anyone can check on qflip.xyz/proof.'],
  [/\b(ibm)\b.{0,20}\b(down|offline|queue|slow)\b/i, 'If the IBM queue stops, flips pause until the next job finishes. If a public quantum random source is ever used instead, it is named on the result.'],
  [/\b(wallet|gas|fee|cost|pay|bayar|gratis|free)\b/i, "No wallet and no fee. Send /flip here or press Flip on qflip.xyz; the Qflip keeper pays the gas and signs both transactions."],
  [/\b(draw|giveaway|raffle|winner|undian)\b/i, 'Send /draw with the entries one per line (2 to 2000), or reply /draw to a message holding the list. The list hash goes on-chain first, then quantum bits pick the winner. Same on qflip.xyz/draw.'],
  [/\b(verify|recheck|proof|check)\b/i, 'Open qflip.xyz/proof, enter a result number and press Recheck: your browser reads the on-chain event, downloads the job bits and recomputes the result. Here: /recheck <number>.'],
  [/\b(price|harga|moon|pump|mc|market ?cap|buy|beli)\b/i, "Nobody can tell you where a price goes, and we won't guess. The tool stays free and works without the token."],
  [/\b(roadmap|next|coming|planned|building)\b/i, 'Live now: coin flip, fair draw, the proof page and /flip + /draw here. Being built: shareable result pages with a card image, and draws opened from other contracts. No dates promised.'],
  [/\b(how|cara|gimana)\b.{0,30}\b(work|works|kerja|flip)\b/i, 'One qubit starts in |0⟩, a Hadamard gate puts it in an equal mix of 0 and 1, and measuring it on IBM hardware gives a bit nobody can predict. Your flip takes the next unused bit; 0 is heads, 1 is tails.'],
];
export function faqAnswer(text: string): string | null {
  for (const [re, a] of FAQ) if (re.test(text)) return a;
  return null;
}
export const NOT_IN_SOURCES = { en: "That one isn't in my sources yet; the team will answer here. Meanwhile qflip.xyz/docs covers how it works.", id: 'Itu belum ada di sumber saya; tim akan jawab di sini. Sementara itu, qflip.xyz/docs menjelaskan cara kerjanya.' };

/** live proof lines read right now (empty when the API cannot be reached) */
export function publicLines(h: Health | null, f: Feed | null): string[] {
  const out: string[] = [];
  if (h) {
    out.push(h.ledger ? `Ledger contract live on Robinhood Chain: ${link(ADDR_URL(h.ledger), 'QflipLedger')}` : 'Ledger contract: deploying for launch; flips record on-chain as soon as it is live.');
    if (h.pool?.jobId) out.push(`Current IBM job <code>${esc(h.pool.jobId)}</code> on <code>${esc(h.pool.backend ?? '?')}</code>, ${esc(h.pool.remainingBits)} unused bits.`);
  }
  if (f && f.total > 0) {
    const r = f.rows?.[0];
    out.push(`Results recorded: ${esc(f.total)}${r?.at ? `, latest #${esc(r.id)} ${esc(ago(Date.parse(r.at) / 1000))}` : ''}.`);
  }
  return out;
}
export async function proofLines(): Promise<string[]> {
  const { h, f } = await liveState().catch(() => ({ h: null, f: null }));
  return publicLines(h, f);
}
export async function proofAnswer(head: string): Promise<string> {
  const lines = await proofLines();
  return [esc(head), ...lines, `Check it yourself: ${link(cfg.site + '/proof', 'qflip.xyz/proof')} · /ledger`].join('\n');
}

export async function fixedAnswer(r: Route, text: string): Promise<string> {
  const lang = isIndonesian(text) ? 'id' : 'en';
  if (r === 'dev') return proofAnswer(DEV_ANSWER[lang]);
  if (r === 'agent') return proofAnswer(AGENT_ANSWER[lang]);
  if (r === 'doubt') return proofAnswer(DOUBT_ANSWER[lang]);
  if (r === 'greet') return esc(pick(GREETS[lang]));
  if (r === 'praise') return esc(pick(THANKS[lang]));
  if (FEEDBACK.test(text)) return esc(FEEDBACK_ANSWER[lang]);
  if (/\b(ca|contract address|token address|launch\w*)\b/i.test(text)) return caMsg();
  const f = faqAnswer(text);
  return f ? esc(f) : esc(NOT_IN_SOURCES[lang]);
}

// ---------------------------------------------------------------- limits
export class Limits {
  private last = new Map<string, number>();
  private ai: number[] = [];
  /** per key: allowed once per windowMs */
  ok(key: string, windowMs: number, now = Date.now()): boolean { return (this.last.get(key) ?? -Infinity) <= now - windowMs; }
  mark(key: string, now = Date.now()) { this.last.set(key, now); if (this.last.size > 20000) this.last.clear(); }
  aiOk(now = Date.now()) { this.ai = this.ai.filter((t) => t > now - 10 * 60_000); return this.ai.length < 40; }
  aiMark(now = Date.now()) { this.ai.push(now); }
}
const H = 3600_000;
export const KIND_LIMITS: Partial<Record<Route, { member: number; group: number }>> = {
  greet: { member: 6 * H, group: 10 * 60_000 }, praise: { member: H, group: 10 * 60_000 }, doubt: { member: 6 * H, group: 15 * 60_000 },
};
/** check (and on success mark) the limits for one reply; pure enough to test */
export function allowReply(l: Limits, r: Route, user: number, now = Date.now()): boolean {
  if (!l.ok(`u:${user}`, 8_000, now)) return false;
  const k = KIND_LIMITS[r];
  if (k && (!l.ok(`${r}:u:${user}`, k.member, now) || !l.ok(`${r}:g`, k.group, now))) return false;
  l.mark(`u:${user}`, now);
  if (k) { l.mark(`${r}:u:${user}`, now); l.mark(`${r}:g`, now); }
  return true;
}

// ---------------------------------------------------------------- silence ("stop bot") 12 h, persisted
const silence: Record<string, number> = readJson<Record<string, number>>(cfg.silenceFile, {});
export const silenced = (user: number, now = Date.now()) => (silence[String(user)] ?? 0) > now;
function silenceFor(user: number, ms: number) {
  silence[String(user)] = Date.now() + ms;
  for (const [k, v] of Object.entries(silence)) if (v < Date.now()) delete silence[k];
  try { writeJson(cfg.silenceFile, silence); } catch { /* ignore */ }
}

// ---------------------------------------------------------------- team answers (F3): admin replies in the group, 14 days
function saveTeamAnswer(q: string | undefined, a: string) {
  const list = readJson<TeamAnswer[]>(cfg.teamAnswersFile, []).filter((t) => Date.parse(t.at) > Date.now() - 14 * 86400_000);
  list.push({ at: new Date().toISOString(), q: q?.slice(0, 300), a: a.slice(0, 600) });
  try { writeJson(cfg.teamAnswersFile, list.slice(-200)); } catch { /* ignore */ }
}

const msgLink = (c: { id: number; username?: string }, id: number) => c.username ? `https://t.me/${c.username}/${id}` : `https://t.me/c/${String(c.id).replace(/^-100/, '')}/${id}`;

/** photos in this message or the replied-to one, as data URLs for the model (F5); only when the LLM is on */
async function images(bot: Bot, ctx: Context): Promise<string[]> {
  if (!llmOn()) return [];
  const m = ctx.msg; if (!m) return [];
  const ids: string[] = [];
  for (const x of [m, m.reply_to_message]) {
    if (!x) continue;
    if (x.photo?.length) ids.push(x.photo[x.photo.length - 1].file_id);
    else if (x.document?.mime_type?.startsWith('image/')) ids.push(x.document.file_id);
    else if (x.sticker && !x.sticker.is_animated && !x.sticker.is_video) ids.push(x.sticker.file_id);
    else if (x.video?.thumbnail) ids.push(x.video.thumbnail.file_id);
    else if (x.animation?.thumbnail) ids.push(x.animation.thumbnail.file_id);
  }
  const out: string[] = [];
  for (const id of ids.slice(0, 2)) {
    try {
      const f = await bot.api.getFile(id);
      if (!f.file_path || (f.file_size ?? 0) > 5_000_000) continue;
      const r = await fetch(`https://api.telegram.org/file/bot${bot.token}/${f.file_path}`, { signal: AbortSignal.timeout(15_000) });
      if (!r.ok) continue;
      const mime = f.file_path.endsWith('.png') ? 'image/png' : f.file_path.endsWith('.webp') ? 'image/webp' : 'image/jpeg';
      out.push(`data:${mime};base64,${Buffer.from(await r.arrayBuffer()).toString('base64')}`);
    } catch { /* skip */ }
  }
  return out;
}

export function installCommunity(bot: Bot) {
  bot.command(['nextshot', 'idea'], async (ctx) => {
    const t = String(ctx.match ?? '').trim();
    const rp = ctx.msg ? { message_id: ctx.msg.message_id, allow_sending_without_reply: true } : undefined;
    if (!t) return ctx.reply('Send it like this: <code>/nextshot let me pick 3 winners in one draw</code>', { ...opts, reply_parameters: rp });
    const from = ctx.from;
    const entry = { kind: 'idea', chat: ctx.chat?.id, from: from?.username ?? from?.id, msg: ctx.msg?.message_id, text: t.slice(0, 1000) };
    appendJsonl(cfg.feedbackFile, entry);
    void dmOwners(bot, { label: 'Next shot (idea)', from: from?.username ? '@' + from.username : String(from?.id), link: ctx.chat && ctx.msg && ctx.chat.type !== 'private' ? msgLink(ctx.chat as { id: number; username?: string }, ctx.msg.message_id) : undefined, text: t });
    return ctx.reply(isIndonesian(t) ? 'Sudah dicatat untuk dev. Makasih!' : 'Logged for the dev. Thanks, every idea gets read.', { ...opts, reply_parameters: rp });
  });

  const limits = new Limits();
  const buffers = new Map<string, { texts: string[]; first: number; timer: NodeJS.Timeout | null; ctx: Context }>();

  bot.on('message', async (ctx: Context, next) => {
    const c = ctx.chat; const m = ctx.msg; const from = ctx.from;
    if (!c || !m || !from) return next();
    const text = (m.text ?? m.caption ?? '').trim();
    if (text.startsWith('/')) return next();
    if (from.is_bot && !m.sender_chat) return; // B1
    const priv = c.type === 'private';
    if (!priv && !isGroup(c)) return;
    if (!priv) appendCapped(cfg.tgLogFile, { chat: c.id, msg: m.message_id, from: from.id, username: from.username ?? null, text: text.slice(0, 2000) || undefined, media: !!(m.photo || m.video || m.document || m.sticker) || undefined, reply_to: m.reply_to_message?.message_id ?? null }, 3000);
    const anonAdmin = !priv && m.sender_chat?.id === c.id;
    if (!priv && m.sender_chat && !anonAdmin) return; // linked channel / other channels
    const admin = !priv && (anonAdmin || await isAdmin(bot, c.id, from.id));
    // F3: admin replies are the team's own answers
    if (admin && text.length >= 15) saveTeamAnswer(m.reply_to_message?.text ?? m.reply_to_message?.caption, text);
    if (!priv && silenced(from.id)) return;
    if (!text && !(m.photo || m.document || m.sticker)) return;

    // B10: merge a burst from the same member (6 s quiet, max 20 s)
    const key = `${c.id}:${from.id}`;
    const b = buffers.get(key) ?? { texts: [], first: Date.now(), timer: null, ctx };
    if (text) b.texts.push(text);
    b.ctx = ctx;
    if (b.timer) clearTimeout(b.timer);
    const wait = Math.max(0, Math.min(priv ? 1500 : 6000, b.first + 20_000 - Date.now()));
    b.timer = setTimeout(() => { buffers.delete(key); void handle(b.ctx, b.texts.join('\n'), admin, anonAdmin).catch((e) => log('community', (e as Error).message)); }, wait);
    buffers.set(key, b);
  });

  async function handle(ctx: Context, text: string, admin: boolean, anonAdmin: boolean) {
    const c = ctx.chat!; const m = ctx.msg!; const from = ctx.from!;
    const priv = c.type === 'private';
    const rt = m.reply_to_message;
    const toAgent = rt?.from?.id === ctx.me.id || text.toLowerCase().includes('@' + cfg.botUsername.toLowerCase());
    const rtIsOtherHuman = !!rt && !rt.from?.is_bot && rt.from?.id !== from.id && !(rt.sender_chat && rt.sender_chat.id !== c.id) && !rt.forum_topic_created;
    const replyToAdmin = !priv && rtIsOtherHuman && (rt!.sender_chat?.id === c.id || (!!rt!.from && await isAdmin(bot, c.id, rt!.from.id)));
    const ja = joinedAt(from.id);
    const r = route(text || '(image)', { private: priv, toAgent, replyToOther: rtIsOtherHuman, replyToAdmin, senderIsAdmin: admin, newAccount: !!ja && Date.now() - ja < 3 * 86400_000 });
    const who = from.username ? '@' + from.username : `${from.first_name ?? ''} (${from.id})`;
    const where = priv ? undefined : msgLink(c, m.message_id);

    if (!priv && FEEDBACK.test(text) && !admin) {
      appendJsonl(cfg.feedbackFile, { kind: 'chat', chat: c.id, from: from.username ?? from.id, msg: m.message_id, link: where, text: text.slice(0, 1000) });
      if (once(`fb:${from.id}`, H)) void dmOwners(bot, { label: 'Feedback in the group', from: who, link: where, text });
    }
    if (r === 'silent') return;
    if (r === 'devcall') {
      appendJsonl(cfg.chatLogFile, { dir: 'devcall', chat: c.id, msg: m.message_id, user: from.id });
      if (once(`devcall:${from.id}`, 3 * H)) void dmOwners(bot, { label: 'A member is calling the dev', from: who, link: where, text });
      return;
    }
    if (r === 'wanthuman') {
      silenceFor(from.id, 12 * H);
      appendJsonl(cfg.chatLogFile, { dir: 'wanthuman', chat: c.id, msg: m.message_id, user: from.id });
      void dmOwners(bot, { label: 'This member wants the dev, not the agent', from: who, link: where, text: `${text}\n\nThe agent stays quiet to them for 12 h. A few words from you would land better.` });
      return;
    }
    if (!anonAdmin && !priv && !allowReply(limits, r, from.id)) return;
    let html: string | null = null; let source = 'fixed';
    if (r === 'quick') html = quickReply(text);
    else if (r === 'answer') {
      if (llmOn() && (priv || limits.aiOk())) {
        try {
          await ctx.replyWithChatAction('typing').catch(() => {});
          await refreshCa();
          const imgs = await images(bot, ctx);
          const a = await brainAnswer(c.id, text || '(sent an image)', { name: from.first_name, quoted: rt ? (rt.text ?? rt.caption ?? '') || undefined : undefined, quotedFromAgent: rt?.from?.id === ctx.me.id, images: imgs });
          if (a) { html = esc(a); source = 'llm'; if (!priv) limits.aiMark(); }
        } catch (e) { log('llm', (e as Error).message); }
      }
      html ??= await fixedAnswer(r, text);
    } else html = await fixedAnswer(r, text);
    if (!html) return;
    if (!priv) html += '\n<i>auto reply</i>';
    appendJsonl(cfg.chatLogFile, { dir: 'reply', chat: c.id, to: m.message_id, route: r, source, hard: isHard(text) });
    await ctx.reply(html, { ...opts, reply_parameters: { message_id: m.message_id, allow_sending_without_reply: true } })
      .then(() => log(`community: ${r} (${source}) → ${m.message_id}`)).catch((e) => log('reply failed', e.message));
  }
}

export { PROOF_URL };
