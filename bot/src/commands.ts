// Fixed texts: help, menu, CA, links. Public text: English, UTC, "agent" (never the other word, except the handle).
import { cfg, CHART_URL, PONS_BUY, X_URL, TG_URL } from './config.js';
import { currentCa } from './api.js';
import { code, esc, link } from './format.js';

export const ABOUT = 'Qflip is a free coin flip and fair draw. A real IBM Quantum computer measures a qubit, and every result is recorded on Robinhood Chain with the IBM job ID, the backend and the exact bit, so anyone can recheck it.';

export const HELP = [
  `<b>Qflip</b> · ${esc(ABOUT)}`,
  '',
  '/flip · heads or tails from a measured qubit',
  '/draw · pick one winner: entries one per line after /draw, or reply /draw to a list',
  '/recheck &lt;number&gt; · look up any recorded result',
  '/ledger · the on-chain ledger and the current IBM job',
  '/ca · the $QFLIP contract address',
  '/nextshot &lt;idea&gt; · send an idea or a bug to the dev',
  '/noise · reply to a message to report it',
  '/gates · group rules · /links · official links',
  '',
  `Web: ${link(cfg.site, 'qflip.xyz')} · Draw: ${link(cfg.site + '/draw', 'qflip.xyz/draw')} · Proof: ${link(cfg.site + '/proof', 'qflip.xyz/proof')} · X: ${link(X_URL, '@qflipHQ')}`,
  'Questions here are answered by the Qflip agent, an AI agent run by the team; the dev reads along. Admins never DM first and never ask for keys. Times are UTC.',
].join('\n');

/** Telegram command menu (setMyCommands): Qflip's own words; /idea /report /rules /start /help still work as aliases */
export const MENU = [
  { command: 'flip', description: 'Heads or tails from a measured qubit' },
  { command: 'draw', description: 'Pick a winner: one entry per line' },
  { command: 'recheck', description: 'Look up a recorded result: /recheck <number>' },
  { command: 'ledger', description: 'On-chain ledger and current IBM job' },
  { command: 'ca', description: '$QFLIP contract address' },
  { command: 'nextshot', description: 'Send an idea or a bug to the dev' },
  { command: 'noise', description: 'Reply to a message to report it' },
  { command: 'gates', description: 'Group rules' },
  { command: 'links', description: 'Official links' },
  { command: 'help', description: 'What the Qflip agent can do' },
];

export const PRE_LAUNCH_CA = '$QFLIP is not launched yet. The CA will be posted only in the pinned message here, on qflip.xyz and on x.com/qflipHQ. Any address you see before that is not ours.';

export function caMsg(ca = currentCa()): string {
  if (!ca) return esc(PRE_LAUNCH_CA);
  return [`<b>$QFLIP</b> (Pons, Robinhood Chain)`, code(ca), `${link(PONS_BUY(ca), 'Pons')} · ${link(CHART_URL(ca), 'Chart')} · ${link(cfg.site, 'qflip.xyz')}`,
    'Only trust this address. The tool stays free and works without the token. Nothing here is financial advice.'].join('\n');
}

export function linksMsg(ca = currentCa()): string {
  return [`Website: ${link(cfg.site, 'qflip.xyz')} · Draw: ${link(cfg.site + '/draw', 'qflip.xyz/draw')}`,
    `Proof: ${link(cfg.site + '/proof', 'qflip.xyz/proof')} · Docs: ${link(cfg.site + '/docs', 'qflip.xyz/docs')}`,
    `X: ${link(X_URL, 'x.com/qflipHQ')} · Group: ${link(TG_URL, 't.me/qflipHQ')}`,
    ca ? `Chart: ${link(CHART_URL(ca), 'DexScreener')} · Pons: ${link(PONS_BUY(ca), 'Pons')}` : 'CA: not launched yet (/ca)'].join('\n');
}
