// Qflip community agent (@qflipbot) for t.me/qflipHQ. Long polling (no webhook).
import { autoRetry } from '@grammyjs/auto-retry';
import { Bot } from 'grammy';
import { cfg, loadToken, log, openrouterKey } from './config.js';
import { MENU } from './commands.js';
import { refreshCa, refreshLedger } from './api.js';
import { installAll } from './app.js';

const bot = new Bot(loadToken());
bot.api.config.use(autoRetry({ maxRetryAttempts: 2, maxDelaySeconds: 30 }));
installAll(bot);
bot.catch((e) => log('handler error', e.error instanceof Error ? e.error.message : String(e.error)));

const me = await bot.api.getMe();
// resolve the group id once; checks the agent's rights (PANDUAN §0b G)
try {
  const chat = await bot.api.getChat(cfg.group);
  cfg.groupId = chat.id;
  const m = await bot.api.getChatMember(chat.id, me.id);
  const r = m as unknown as Record<string, boolean>;
  const missing = m.status !== 'administrator' ? ['admin'] : ['can_delete_messages', 'can_restrict_members'].filter((k) => !r[k]);
  log(`group ${cfg.group} = ${chat.id} · agent rights: ${missing.length ? 'MISSING ' + missing.join(', ') : 'ok (delete, restrict/ban)'}`);
} catch (e) { log('group lookup failed:', (e as Error).message); }
if (!me.can_read_all_group_messages) log('WARNING: privacy mode is on (BotFather /setprivacy → Disable), only commands reach the agent');
const ca = await refreshCa(true);
await refreshLedger();
setInterval(() => { void refreshLedger(); }, 60_000).unref?.();
log(`@${me.username} ok · API ${cfg.api} · ledger ${cfg.ledger || 'not deployed yet'} · CA ${ca || 'not launched'} · LLM ${openrouterKey() ? `${cfg.llmModel} / ${cfg.llmModelStrong}` : 'off (OPENROUTER_API_KEY empty): fixed answers'} · owners ${cfg.ownerIds.size}${cfg.dryRun ? ' · DRY RUN' : ''} · join check ${cfg.joinVerify ? 'on' : 'off'}`);
await bot.api.setMyCommands(MENU).catch((e) => log('setMyCommands failed', e.message));

const stop = () => { void bot.stop(); setTimeout(() => process.exit(0), 1500); };
process.once('SIGINT', stop); process.once('SIGTERM', stop);
let first = true;
for (;;) {
  try {
    await bot.start({ allowed_updates: ['message', 'edited_message', 'callback_query'], drop_pending_updates: first, onStart: () => log('polling') });
    break;
  } catch (e) { first = false; log('polling stopped:', (e as Error).message, '- retry in 15 s'); await new Promise((r) => setTimeout(r, 15_000)); }
}
