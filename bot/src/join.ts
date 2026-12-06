// Join check (PANDUAN §0b D1–D3):
//  - new member muted at once; the agent asks a sum (e.g. 7 + 5) with 4 answer buttons only that member can press
//  - right → unmuted, the check turns into a welcome with link buttons (deleted after 10 min)
//  - wrong → one more sum; wrong twice or no answer in 2 min → removed (can rejoin), join + check messages deleted
//  - pending checks are saved to a file so a restart keeps the clock
//  - bots added by a non-admin are removed; names posing as Qflip/staff or selling promo are banned at the door
import type { Bot, Context } from 'grammy';
import type { ChatPermissions } from 'grammy/types';
import { cfg, log } from './config.js';
import { esc } from './format.js';
import { appendJsonl, readJson, writeJson } from './store.js';
import { claimsStaff, impersonates, isAdmin, isGroup, promoName, unglyph } from './moderate.js';

export interface Pending { user: number; chat: number; prompt: number; joinMsg: number | null; until: number; name: string; answer: number; tries: number }

const MUTED: ChatPermissions = {
  can_send_messages: false, can_send_audios: false, can_send_documents: false, can_send_photos: false, can_send_videos: false,
  can_send_video_notes: false, can_send_voice_notes: false, can_send_polls: false, can_send_other_messages: false, can_add_web_page_previews: false,
};

export const mention = (id: number, name: string) => `<a href="tg://user?id=${id}">${esc(name.slice(0, 40) || 'there')}</a>`;

/** a sum with 4 distinct options, one of them right (rand injectable for tests) */
export function makeSum(rand = Math.random): { a: number; b: number; answer: number; options: number[] } {
  const a = 2 + Math.floor(rand() * 8); const b = 2 + Math.floor(rand() * 8); const answer = a + b;
  const opts = new Set<number>([answer]);
  while (opts.size < 4) { const d = 1 + Math.floor(rand() * 4); const v = rand() < 0.5 ? answer - d : answer + d; if (v > 0) opts.add(v); }
  return { a, b, answer, options: [...opts].sort(() => rand() - 0.5) };
}

export const welcomeHtml = (id: number, name: string) => [
  `Measured: human. Welcome, ${mention(id, name)}.`,
  'Qflip is a free coin flip and fair draw called by a real IBM Quantum computer, with every result on Robinhood Chain. Try /flip right here.',
  'The CA comes only from the pinned message, qflip.xyz or x.com/qflipHQ. We never DM first and never ask for keys.',
].join('\n');

export const promptHtml = (id: number, name: string, a: number, b: number, sec: number, retry = false) =>
  `${retry ? 'Not quite. One more try' : `Hi ${mention(id, name)}, quick check before you can chat`}: what is <b>${a} + ${b}</b>? Tap the answer within ${Math.round(sec / 60)} min.`;

const keyboard = (user: number, options: number[]) => ({ inline_keyboard: [options.map((v) => ({ text: String(v), callback_data: `q:${user}:${v}` }))] });
const welcomeButtons = { inline_keyboard: [[{ text: 'Flip on qflip.xyz', url: 'https://qflip.xyz' }, { text: 'Run a draw', url: 'https://qflip.xyz/draw' }], [{ text: 'Proof', url: 'https://qflip.xyz/proof' }, { text: 'X', url: 'https://x.com/qflipHQ' }]] };

export const joinBlocked = (display: string, username = '') => { const who = unglyph(`${display} ${username}`); return impersonates(who) || claimsStaff(display) || promoName(display); };

export function sweep(list: Pending[], now = Date.now()): { expired: Pending[]; keep: Pending[] } {
  return { expired: list.filter((p) => p.until <= now), keep: list.filter((p) => p.until > now) };
}

/** first-seen times of members (for "new account < 3 days" in reply rules) */
const joinTimes: Record<string, number> = readJson<Record<string, number>>(cfg.joinTimesFile, {});
export const joinedAt = (user: number): number | null => joinTimes[String(user)] ?? null;
function noteJoin(user: number) {
  joinTimes[String(user)] = Date.now();
  const cut = Date.now() - 30 * 86400_000;
  for (const [k, v] of Object.entries(joinTimes)) if (v < cut) delete joinTimes[k];
  try { writeJson(cfg.joinTimesFile, joinTimes); } catch { /* ignore */ }
}

export function installJoin(bot: Bot) {
  let pending: Pending[] = readJson<Pending[]>(cfg.joinPendingFile, []);
  const save = () => { try { writeJson(cfg.joinPendingFile, pending); } catch (e) { log('join save failed', (e as Error).message); } };
  let groupPerms: { at: number; p: ChatPermissions } | null = null;
  const defaults = async (chat: number): Promise<ChatPermissions> => {
    if (groupPerms && Date.now() - groupPerms.at < 10 * 60_000) return groupPerms.p;
    const c = await bot.api.getChat(chat);
    const p = ('permissions' in c && c.permissions) ? c.permissions : { can_send_messages: true };
    groupPerms = { at: Date.now(), p };
    return p;
  };
  const kick = async (chat: number, user: number) => {
    await bot.api.banChatMember(chat, user, { until_date: Math.floor(Date.now() / 1000) + 60 }).catch(() => {});
    await bot.api.unbanChatMember(chat, user, { only_if_banned: true }).catch(() => {});
  };
  const fail = async (p: Pending, why: string) => {
    pending = pending.filter((x) => x.user !== p.user); save();
    await kick(p.chat, p.user);
    await bot.api.deleteMessage(p.chat, p.prompt).catch(() => {});
    if (p.joinMsg) await bot.api.deleteMessage(p.chat, p.joinMsg).catch(() => {});
    appendJsonl(cfg.chatLogFile, { dir: 'join-fail', chat: p.chat, user: p.user, why });
    log(`join: ${p.user} removed (${why})`);
  };

  bot.on('message:new_chat_members', async (ctx: Context, next) => {
    const c = ctx.chat; const m = ctx.msg;
    if (!c || !m || !isGroup(c)) return next();
    const adder = m.from;
    const addedByAdmin = !!adder && !(m.new_chat_members ?? []).some((u) => u.id === adder.id) && await isAdmin(bot, c.id, adder.id);
    for (const u of m.new_chat_members ?? []) {
      if (u.id === ctx.me.id) continue;
      if (u.is_bot) { // D2: only admins may add other bots
        if (!addedByAdmin) {
          await bot.api.banChatMember(c.id, u.id).catch((e) => log('bot kick failed', e.message));
          appendJsonl(cfg.chatLogFile, { dir: 'act', action: 'ban', verdict: 'bot-added', why: 'added by a non-admin', chat: c.id, user: u.id, by: adder?.id ?? null });
        }
        continue;
      }
      if (addedByAdmin) { noteJoin(u.id); continue; }
      const name = [u.first_name, u.last_name].filter(Boolean).join(' ');
      if (joinBlocked(name, u.username ?? '')) {
        await bot.api.banChatMember(c.id, u.id).catch((e) => log('join ban failed', e.message));
        await bot.api.deleteMessage(c.id, m.message_id).catch(() => {});
        appendJsonl(cfg.chatLogFile, { dir: 'act', action: 'ban', verdict: 'join-name', why: 'name poses as staff or sells promo', chat: c.id, user: u.id, username: u.username ?? null, name });
        log(`join: banned ${u.id} at the door`);
        continue;
      }
      noteJoin(u.id);
      appendJsonl(cfg.chatLogFile, { dir: 'join', chat: c.id, user: u.id, username: u.username ?? null, name });
      if (!cfg.joinVerify) {
        const w = await bot.api.sendMessage(c.id, welcomeHtml(u.id, name), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: welcomeButtons }).catch(() => null);
        if (w) setTimeout(() => { void bot.api.deleteMessage(c.id, w.message_id).catch(() => {}); }, 10 * 60_000);
        continue;
      }
      try {
        await bot.api.restrictChatMember(c.id, u.id, MUTED, { use_independent_chat_permissions: true });
        const s = makeSum();
        const p = await bot.api.sendMessage(c.id, promptHtml(u.id, name, s.a, s.b, cfg.joinTimeoutSec), { parse_mode: 'HTML', reply_markup: keyboard(u.id, s.options) });
        pending = pending.filter((x) => x.user !== u.id);
        pending.push({ user: u.id, chat: c.id, prompt: p.message_id, joinMsg: m.message_id, until: Date.now() + cfg.joinTimeoutSec * 1000, name, answer: s.answer, tries: 0 });
        save();
        log(`join: ${u.id} muted, sum asked`);
      } catch (e) { log('join check failed', (e as Error).message); }
    }
  });

  bot.callbackQuery(/^q:(\d+):(\d+)$/, async (ctx) => {
    const id = Number(ctx.match[1]); const val = Number(ctx.match[2]);
    if (ctx.from.id !== id) return ctx.answerCallbackQuery({ text: 'This check is for the new member.' });
    const p = pending.find((x) => x.user === id);
    if (!p) return ctx.answerCallbackQuery({ text: 'Nothing to unlock here.' }); // never lift a mute an admin set
    if (val !== p.answer) {
      p.tries++;
      if (p.tries >= 2) { await ctx.answerCallbackQuery({ text: 'Two wrong answers. You can join again and retry.' }).catch(() => {}); return fail(p, 'wrong twice'); }
      const s = makeSum(); p.answer = s.answer; save();
      await ctx.answerCallbackQuery({ text: 'Not quite, one more try.' }).catch(() => {});
      await bot.api.editMessageText(p.chat, p.prompt, promptHtml(id, p.name, s.a, s.b, Math.max(60, (p.until - Date.now()) / 1000), true), { parse_mode: 'HTML', reply_markup: keyboard(id, s.options) }).catch(() => {});
      return;
    }
    try {
      await bot.api.restrictChatMember(p.chat, id, await defaults(p.chat), { use_independent_chat_permissions: false });
      pending = pending.filter((x) => x.user !== id); save();
      await ctx.answerCallbackQuery({ text: 'Welcome in.' }).catch(() => {});
      await bot.api.editMessageText(p.chat, p.prompt, welcomeHtml(id, p.name), { parse_mode: 'HTML', link_preview_options: { is_disabled: true }, reply_markup: welcomeButtons }).catch(() => {});
      setTimeout(() => { void bot.api.deleteMessage(p.chat, p.prompt).catch(() => {}); }, 10 * 60_000);
      appendJsonl(cfg.chatLogFile, { dir: 'join-ok', chat: p.chat, user: id });
      log(`join: ${id} verified`);
    } catch (e) { log('join unlock failed', (e as Error).message); await ctx.answerCallbackQuery({ text: 'Something went wrong, an admin will let you in.' }).catch(() => {}); }
  });

  setInterval(async () => {
    const { expired } = sweep(pending);
    for (const p of expired) await fail(p, 'no answer in time');
  }, 10_000).unref?.();
}
