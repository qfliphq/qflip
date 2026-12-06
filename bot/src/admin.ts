// Group tools:
//   /gates (/rules)    the group rules (config/gates.txt)
//   /noise (/report)   reply to a message: the agent judges it with the moderation rules (PANDUAN §0b D5). Enough evidence →
//                      removed + strike; otherwise the owner is told. An admin's /noise always removes it.
//   /ban               admins (incl. the anonymous admin), reply to a message: delete + ban
//   /id                your Telegram user id (private chat), for OWNER_TG_ID
import { readFileSync } from 'node:fs';
import type { Bot, Context } from 'grammy';
import { cfg } from './config.js';
import { esc } from './format.js';
import { classify, enforce, isAdmin, isGroup } from './moderate.js';
import { appendJsonl } from './store.js';
import { dmOwners } from './owner.js';

const opts = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };
const rp = (ctx: Context) => (ctx.msg ? { message_id: ctx.msg.message_id, allow_sending_without_reply: true } : undefined);
const autoDelete = (bot: Bot, chat: number, id: number, ms = 60_000) => setTimeout(() => { void bot.api.deleteMessage(chat, id).catch(() => {}); }, ms);

export function rulesText(file = cfg.rulesFile): string {
  try { return readFileSync(file, 'utf8').trim(); } catch { return 'Talk about Qflip. No promo, no outside links, no "DM me". Admins never DM first and never ask for keys.'; }
}

export async function senderIsAdmin(bot: Bot, ctx: Context): Promise<boolean> {
  const c = ctx.chat; const m = ctx.msg;
  if (!c || !m) return false;
  if (m.sender_chat?.id === c.id) return true;
  return !!ctx.from && await isAdmin(bot, c.id, ctx.from.id);
}

export function installAdmin(bot: Bot) {
  bot.command(['gates', 'rules'], (ctx) => ctx.reply(esc(rulesText()), { ...opts, reply_parameters: rp(ctx) }));
  bot.command('id', (ctx) => {
    if (ctx.chat?.type !== 'private') return;
    return ctx.reply(`Your Telegram user id: <code>${esc(ctx.from?.id)}</code>`, opts);
  });

  bot.command(['noise', 'report'], async (ctx) => {
    const c = ctx.chat; const from = ctx.from; const m = ctx.msg;
    if (!c || !from || !m || !isGroup(c)) return;
    await bot.api.deleteMessage(c.id, m.message_id).catch(() => {});
    const target = m.reply_to_message;
    if (!target?.from || target.from.is_bot || target.sender_chat?.id === c.id) {
      const w = await ctx.reply('Reply to the message you want to report, then send /noise.').catch(() => null);
      if (w) autoDelete(bot, c.id, w.message_id, 20_000);
      return;
    }
    if (target.from.id === from.id) return; // §0b D6: nobody needs to report their own post
    if (await isAdmin(bot, c.id, target.from.id)) return;
    const admin = await senderIsAdmin(bot, ctx);
    const t = target.from;
    const v = classify({ text: target.text, caption: target.caption, forwarded: !!target.forward_origin, who: `${t.first_name ?? ''} ${t.last_name ?? ''} ${t.username ?? ''}`, display: `${t.first_name ?? ''} ${t.last_name ?? ''}`.trim() });
    appendJsonl(cfg.reportsFile, { chat: c.id, msg: target.message_id, target: t.id, by: from.id, admin, verdict: v, text: (target.text ?? target.caption ?? '').slice(0, 500) });
    if (admin || v) {
      await enforce(bot, c.id, target.message_id, t, admin ? 'reported' : v!, admin ? 'admin report' : 'member report, rule match');
      return;
    }
    const w = await ctx.reply('Thanks, noted. It doesn\'t break a rule on its face, so an admin will take a look.').catch(() => null);
    if (w) autoDelete(bot, c.id, w.message_id, 20_000);
    const link = c.username ? `https://t.me/${c.username}/${target.message_id}` : undefined;
    void dmOwners(bot, { label: 'Report to check', from: from.username ? '@' + from.username : String(from.id), link, text: `Reported message from ${t.username ? '@' + t.username : t.id}: ${(target.text ?? target.caption ?? '(media)').slice(0, 800)}` });
  });

  bot.command('ban', async (ctx) => {
    const c = ctx.chat; const m = ctx.msg;
    if (!c || !m || !isGroup(c) || !(await senderIsAdmin(bot, ctx))) return;
    const target = m.reply_to_message?.from;
    await bot.api.deleteMessage(c.id, m.message_id).catch(() => {});
    if (!target || target.id === ctx.me.id || target.is_bot || await isAdmin(bot, c.id, target.id)) return;
    await enforce(bot, c.id, m.reply_to_message!.message_id, target, 'admin', `/ban by ${m.sender_chat?.id === c.id ? 'anonymous admin' : ctx.from?.id}`);
  });
}
