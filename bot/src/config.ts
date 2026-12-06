// Runtime config from env (prefix QFLIP_). Secrets come from the systemd EnvironmentFile only (TG_BOT_TOKEN in
// /etc/qflip/tg.env, OPENROUTER_API_KEY in /opt/qflip/agent.env): never in the repo, never printed, never logged.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const env = process.env;
const dataDir = env.QFLIP_DATA || './data';
const list = (s: string | undefined) => (s || '').split(',').map((x) => x.trim().toLowerCase()).filter(Boolean);
const addr = (s: string | undefined) => (s && /^0x[0-9a-fA-F]{40}$/.test(s.trim()) ? s.trim().toLowerCase() : '');
const on = (v: string | undefined, d: string) => !/^(0|false|no|off)$/i.test(v ?? d);

export const cfg = {
  /** Qflip API: on us1 http://127.0.0.1:4293 (routes /api/…) */
  api: (env.QFLIP_API || 'http://127.0.0.1:4293').replace(/\/+$/, ''),
  site: (env.QFLIP_SITE || 'https://qflip.xyz').replace(/\/+$/, ''),
  /** community group: @username or numeric id; the numeric id is resolved at start (groupId) */
  group: (env.QFLIP_TG_GROUP || '@qflipHQ').trim(),
  groupId: 0 as number,
  groupUsername: 'qflipHQ',
  botUsername: 'qflipbot',
  xHandle: 'qflipHQ',
  explorer: (env.QFLIP_EXPLORER || 'https://explorer.mainnet.chain.robinhood.com').replace(/\/+$/, ''),
  /** QflipLedger address, read from /api/health at run time (null until deployed) */
  ledger: '' as string,
  llmModel: env.QFLIP_LLM_MODEL || 'anthropic/claude-haiku-5.5',
  llmModelStrong: env.QFLIP_LLM_MODEL_STRONG || 'anthropic/claude-sonnet-5.5',
  llmTimeoutMs: Number(env.QFLIP_LLM_TIMEOUT_MS) || 30_000,
  /** daily cost brake: max LLM calls per UTC day (PANDUAN §0b B11) */
  llmMaxCallsDay: Number(env.QFLIP_LLM_MAX_CALLS_DAY) || 600,
  /** dry run: every Telegram write is logged instead of sent. Default OFF here (the agent is live at launch). */
  dryRun: on(env.QFLIP_DRY_RUN, '0'),
  joinVerify: on(env.QFLIP_JOIN_VERIFY, '1'),
  joinTimeoutSec: Number(env.QFLIP_JOIN_TIMEOUT_SEC) || 120,
  /** owner(s) for dev-call DMs, feedback and alerts: OWNER_TG_ID (comma list allowed). Empty = nothing is forwarded. */
  ownerIds: new Set(list(env.OWNER_TG_ID || env.QFLIP_OWNER_IDS)),
  /** $QFLIP CA: QFLIP_CA env, else the first 0x… in QFLIP_CA_FILE (written by tg-ca.sh), else /api/config ca. Empty = not launched. */
  caOverride: addr(env.QFLIP_CA),
  caFile: env.QFLIP_CA_FILE || '/etc/qflip/qflip-ca.txt',
  flipTimeoutMs: Number(env.QFLIP_FLIP_TIMEOUT_MS) || 120_000,
  dataDir,
  feedbackFile: join(dataDir, 'feedback.jsonl'),
  chatLogFile: join(dataDir, 'chat-log.jsonl'),
  tgLogFile: join(dataDir, 'telegram-log.jsonl'),
  reportsFile: join(dataDir, 'reports.jsonl'),
  strikesFile: join(dataDir, 'strikes.json'),
  joinPendingFile: join(dataDir, 'join-pending.json'),
  joinTimesFile: join(dataDir, 'join-times.json'),
  teamAnswersFile: join(dataDir, 'team-answers.json'),
  silenceFile: join(dataDir, 'silence.json'),
  agendaFile: env.QFLIP_AGENDA_FILE || './config/agenda.json',
  rulesFile: env.QFLIP_RULES_FILE || './config/gates.txt',
  xPostsFile: env.QFLIP_X_POSTS_FILE || './config/x-posts.json',
  /** team wallets: never shown in any message. Env only. */
  exclude: new Set(list(env.QFLIP_EXCLUDE).filter((a) => /^0x[0-9a-f]{40}$/.test(a))),
};

export const TX_URL = (h: string) => `${cfg.explorer}/tx/${h}`;
export const ADDR_URL = (a: string) => `${cfg.explorer}/address/${a}`;
export const PROOF_URL = (id: number | string) => `${cfg.site}/proof?id=${encodeURIComponent(String(id))}#verify`;
export const PONS_BUY = (ca: string) => `https://ponsfamily.com/launchpad/${ca}`;
export const CHART_URL = (ca: string) => `https://dexscreener.com/robinhood/${ca}`;
export const X_URL = 'https://x.com/qflipHQ';
export const TG_URL = 'https://t.me/qflipHQ';

export const log = (...a: unknown[]) => console.log(new Date().toISOString().slice(0, 19) + 'Z', ...a);

/** Telegram token from env TG_BOT_TOKEN (systemd EnvironmentFile). Never printed. */
export function loadToken(): string {
  const tok = (env.TG_BOT_TOKEN || '').trim();
  if (!/^\d+:[\w-]{30,}$/.test(tok)) { console.error('qflip-agent: TG_BOT_TOKEN is missing or not a BotFather token.'); process.exit(1); }
  return tok;
}

/** OpenRouter key for THIS project (env OPENROUTER_API_KEY). Empty = fixed answers, no LLM. */
export function openrouterKey(): string | null {
  const v = (env.OPENROUTER_API_KEY || '').trim();
  return v ? v : null;
}

/** CA from env or the CA file (re-read on every call; cheap) */
export function caFromFile(): string {
  if (cfg.caOverride) return cfg.caOverride;
  try { const m = readFileSync(cfg.caFile, 'utf8').match(/0x[0-9a-fA-F]{40}/); return m ? m[0].toLowerCase() : ''; } catch { return ''; }
}
