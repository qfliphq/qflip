// data/agenda.json: hand-edited dated notes the bot may talk about, newest facts first. Items expire on their own.
//   [{ "from": "2026-11-23T00:00Z", "until": "2026-11-30T00:00Z", "text": "Example note. No date given." }]
// from / until are optional (open-ended). The text is said as written: no extra dates, no promises beyond it.
import { cfg } from './config.js';
import { readJson } from './store.js';

export interface AgendaItem { from?: string; until?: string; text: string }

export function activeAgenda(items: unknown, now = Date.now()): AgendaItem[] {
  if (!Array.isArray(items)) return [];
  return items
    .filter((i): i is AgendaItem => !!i && typeof (i as AgendaItem).text === 'string' && (i as AgendaItem).text.trim() !== '')
    .filter((i) => {
      const f = i.from ? Date.parse(i.from) : -Infinity; const u = i.until ? Date.parse(i.until) : Infinity;
      return (Number.isNaN(f) || f <= now) && (Number.isNaN(u) || now < u);
    })
    .sort((a, b) => (Date.parse(b.from ?? '') || 0) - (Date.parse(a.from ?? '') || 0));
}

export const loadAgenda = (now = Date.now()) => activeAgenda(readJson<unknown>(cfg.agendaFile, []), now);
export const agendaText = (items: AgendaItem[]) => items.map((i) => `- ${i.text.trim()}`).join('\n');
