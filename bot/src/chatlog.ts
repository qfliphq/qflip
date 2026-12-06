// Every incoming message and every agent write goes to data/chat-log.jsonl, so the owner can review what the agent said.
// Dry run (QFLIP_DRY_RUN=1): writes (send, edit, delete, ban, restrict…) are logged with "dry": true and not sent.
import type { Bot, Context } from 'grammy';
import { cfg, log } from './config.js';
import { appendJsonl } from './store.js';

export const WRITES = new Set(['sendMessage', 'sendPhoto', 'sendVideo', 'sendDocument', 'editMessageText', 'deleteMessage', 'banChatMember',
  'unbanChatMember', 'restrictChatMember', 'pinChatMessage', 'setMyCommands', 'answerCallbackQuery', 'sendChatAction']);

let fakeId = 0;
/** fake Telegram result for a write in dry-run mode */
export function fakeResult(method: string, payload: Record<string, unknown>): unknown {
  if (method.startsWith('send') && method !== 'sendChatAction') {
    return { message_id: --fakeId, date: Math.floor(Date.now() / 1000), chat: { id: Number(payload.chat_id) || 0, type: 'supergroup' }, text: payload.text ?? payload.caption ?? '' };
  }
  if (method === 'editMessageText') return { message_id: payload.message_id, date: Math.floor(Date.now() / 1000), chat: { id: Number(payload.chat_id) || 0, type: 'supergroup' }, text: payload.text };
  return true;
}

export function installChatLog(bot: Bot) {
  bot.api.config.use(async (prev, method, payload, signal) => {
    const p = (payload ?? {}) as Record<string, unknown>;
    if (WRITES.has(method) && method !== 'sendChatAction' && method !== 'answerCallbackQuery') {
      const text = typeof p.text === 'string' ? p.text : typeof p.caption === 'string' ? p.caption : undefined;
      appendJsonl(cfg.chatLogFile, { dir: 'out', method, chat: p.chat_id ?? null, reply_to: (p.reply_parameters as { message_id?: number } | undefined)?.message_id ?? null,
        target: p.user_id ?? p.message_id ?? null, text: text?.slice(0, 4000), dry: cfg.dryRun || undefined });
    }
    if (cfg.dryRun && WRITES.has(method)) {
      if (method !== 'sendChatAction') log(`[dry] ${method} ${String(p.chat_id ?? '')}`);
      return { ok: true, result: fakeResult(method, p) } as never;
    }
    return prev(method, payload, signal);
  });

  bot.use(async (ctx: Context, next) => {
    const m = ctx.msg; const c = ctx.chat; const f = ctx.from;
    if (ctx.callbackQuery) {
      appendJsonl(cfg.chatLogFile, { dir: 'in', type: 'callback', chat: c?.id ?? null, from: ctx.from?.id ?? null, data: ctx.callbackQuery.data ?? null });
    } else if (m && c) {
      appendJsonl(cfg.chatLogFile, { dir: 'in', chat: c.id, type: c.type, msg: m.message_id, from: f?.id ?? null, username: f?.username ?? null,
        name: [f?.first_name, f?.last_name].filter(Boolean).join(' ') || null, text: (m.text ?? m.caption ?? '').slice(0, 4000) || undefined,
        reply_to: m.reply_to_message?.message_id ?? null, media: !!(m.photo || m.video || m.document || m.sticker) || undefined,
        edited: !!ctx.editedMessage || undefined });
    }
    return next();
  });
}
