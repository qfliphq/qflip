// Small file helpers: append-only jsonl logs (rotated at 20 MB) and atomic JSON state files.
import { appendFileSync, mkdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { dirname } from 'node:path';

const MAX = 20 * 1024 * 1024;

export function appendJsonl(file: string, entry: Record<string, unknown>) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    try { if (statSync(file).size > MAX) renameSync(file, file + '.1'); } catch { /* new file */ }
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n');
  } catch (e) { console.log('jsonl write failed', file, (e as Error).message); }
}

export function readJson<T>(file: string, fallback: T): T {
  try { return JSON.parse(readFileSync(file, 'utf8')) as T; } catch { return fallback; }
}

export function writeJson(file: string, v: unknown) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file + '.tmp', JSON.stringify(v, null, 1));
  renameSync(file + '.tmp', file);
}

/** append to a jsonl file kept at most `max` lines, chmod 600 (PANDUAN §0b F8: data/telegram-log.jsonl) */
let cappedWrites = 0;
export function appendCapped(file: string, entry: Record<string, unknown>, max: number) {
  try {
    mkdirSync(dirname(file), { recursive: true });
    appendFileSync(file, JSON.stringify({ at: new Date().toISOString(), ...entry }) + '\n', { mode: 0o600 });
    if (++cappedWrites % 100 === 0) {
      const lines = readFileSync(file, 'utf8').split('\n').filter(Boolean);
      if (lines.length > max) writeFileSync(file, lines.slice(-max).join('\n') + '\n', { mode: 0o600 });
    }
  } catch (e) { console.log('log write failed', file, (e as Error).message); }
}
