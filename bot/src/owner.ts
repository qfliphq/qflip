// DMs to the owner (OWNER_TG_ID). Empty = nothing is sent; the event is still logged to chat-log.jsonl.
// The owner must have pressed Start in a private chat with @qflipbot once, or Telegram refuses the DM.
import type { Bot } from 'grammy';
import { cfg, log } from './config.js';
import { esc, link } from './format.js';
import { appendJsonl } from './store.js';

const opts = { parse_mode: 'HTML' as const, link_preview_options: { is_disabled: true } };

/** rate limit by key: allow once per windowMs */
const last = new Map<string, number>();
export function once(key: string, windowMs: number, now = Date.now()): boolean {
  if ((last.get(key) ?? -Infinity) > now - windowMs) return false;
  last.set(key, now);
  if (last.size > 5000) last.clear();
  return true;
}

export async function dmOwners(bot: Bot, e: { label: string; from?: string; link?: string; text: string }) {
  appendJsonl(cfg.chatLogFile, { dir: 'owner-dm', label: e.label, from: e.from ?? null, link: e.link ?? null, text: e.text.slice(0, 1500), sent: cfg.ownerIds.size > 0 });
  for (const id of cfg.ownerIds) {
    await bot.api.sendMessage(Number(id), `<b>${esc(e.label)}</b>${e.from ? ` · ${esc(e.from)}` : ''}${e.link ? ` · ${link(e.link, 'open')}` : ''}\n\n${esc(e.text.slice(0, 1500))}`, opts)
      .catch((err) => log('owner DM failed', err.message));
  }
}
