// All handlers in order (shared by main.ts and tests): chat log → join check → moderation → command limit → commands → community.
import type { Bot, Context } from 'grammy';
import { installModeration } from './moderate.js';
import { installChatLog } from './chatlog.js';
import { installAdmin } from './admin.js';
import { installJoin } from './join.js';
import { installCommunity } from './community.js';
import { installQflip } from './qflip.js';
import { HELP, caMsg, linksMsg } from './commands.js';
import { refreshCa } from './api.js';

export const opts = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

export function installAll(bot: Bot) {
  installChatLog(bot);
  installJoin(bot);
  installModeration(bot);

  const reply = (ctx: Context, html: string) => ctx.reply(html, { ...opts, reply_parameters: ctx.msg ? { message_id: ctx.msg.message_id, allow_sending_without_reply: true } : undefined });

  // per-member command limit (6 a minute) so nobody can make the agent flood the group
  const cmdHits = new Map<number, number[]>();
  bot.use(async (ctx, next) => {
    const t = ctx.msg?.text ?? '';
    if (!t.startsWith('/') || !ctx.from || ctx.msg?.sender_chat) return next();
    const now = Date.now(); const h = (cmdHits.get(ctx.from.id) || []).filter((x) => x > now - 60_000);
    if (h.length >= 6) return; h.push(now); cmdHits.set(ctx.from.id, h);
    if (cmdHits.size > 10000) cmdHits.clear();
    return next();
  });

  bot.command(['start', 'help'], (ctx) => reply(ctx, HELP));
  bot.command('ca', async (ctx) => { await refreshCa(); return reply(ctx, caMsg()); });
  bot.command('links', (ctx) => reply(ctx, linksMsg()));
  installQflip(bot);
  installAdmin(bot);
  installCommunity(bot);
}
