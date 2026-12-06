// Group moderation (PANDUAN-GRUP-TELEGRAM §3), decided in code, never by the LLM:
//   promo / listing / "DM me" / collab / get-trending / follow-back / call channels / shilling other coins / links outside the
//   official domains / forwards / impersonators / scams (seed phrase, "validate your wallet", fake airdrops) from non-admins.
// First offence: delete + a warning that deletes itself after 60 s. Second offence within 24 h, a scam, or a name posing as
// Qflip admin/support/dev: delete + ban. Admin messages, the bot's own messages, plain addresses and commands are never touched.
import type { Bot, Context } from 'grammy';
import { cfg, log } from './config.js';
import { currentCa } from './api.js';
import { appendJsonl, readJson, writeJson } from './store.js';

// promo vocabulary (English + Indonesian). A bare 0x… address never matches.
export const PROMO = new RegExp([
  String.raw`\bpromot(e|es|ed|ion|ions|ing|er)\b`, String.raw`\bpromosi(kan)?\b`, String.raw`\bmarketing\b`, String.raw`\bmarketer\b`,
  String.raw`\blisting(s)?\b`, String.raw`\bpartner(ship)?s?\b`, String.raw`\bcollab(oration|orate|s)?\b`, String.raw`\bkerja ?sama\b`,
  String.raw`\bshill(er|ers|ing)?\b`, String.raw`\bkols?\b`, String.raw`\bvolume bots?\b`,
  String.raw`\b(get|got|put|make|getting)\b.{0,25}\btrending\b`, String.raw`\bdex ?screener (trend|boost)`, String.raw`\bcmc\b`, String.raw`\bcoingecko listing\b`,
  String.raw`\b(dm|inbox|pm|message|chat|text) me\b`, String.raw`\bcheck (my |your )?(dm|inbox|pm)s?\b`, String.raw`\bcontact me\b`, String.raw`\bhire me\b`,
  String.raw`\b(dm|pm|chat) (aku|saya|gw|gue)\b`, String.raw`\bjapri\b`, String.raw`\bhubungi (aku|saya|kami)\b`, String.raw`\bcek (dm|inbox)\b`,
  String.raw`\bgrow(th)? (your|the) (project|community)\b`, String.raw`\bboost (your|the)\b`, String.raw`\bjasa (promo|promosi|marketing|trending|listing)\b`,
  String.raw`\bjoin\b.{0,20}@(?!${cfg.groupUsername}\b|${cfg.botUsername}\b)\w{4,}`, String.raw`\bhit me up\b`, String.raw`\bsend me a (message|dm|pm)\b`,
  // vote / trending sellers: "I can add 150-300 rocket votes", "deliver the first 100 votes before pay", "featured on CoinTrending"
  String.raw`\b(rocket|fire|bullish)?\s*votes?\b.{0,40}\b(project|token|coin|pay|paid|payment|before|start|real)\b`,
  String.raw`\b(add|get|bring|deliver|take|boost)\b.{0,30}\b\d{2,5}\b.{0,15}\bvotes?\b`,
  String.raw`\breal (people|users|holders|engagement|members|buyers)\b`, String.raw`\bmore eyes on\b`, String.raw`\bbefore (you )?pay(ment)?\b`,
  String.raw`\b(feature[ds]?|listed|trending|spotlight)\b.{0,25}\b(coin ?trending|cointrending|coinsniper|coinvote|coinmooner|dextools|top100token|gemfinder)\b`,
  String.raw`\bcoin ?trending\b`, String.raw`@\w*(trending|promo|calls|listing|marketing|shill|votes?)\w*`,
  String.raw`\bcalls? (channel|group|chat)s?\b`, String.raw`\bfollow ?(back|4 ?follow|for ?follow)\b`, String.raw`\bf4f\b`, String.raw`\bsub4sub\b`,
  String.raw`\b(i|we) can (bring|get|give) (you )?(more |real |active )?(holders|buyers|volume|members|investors)\b`,
  String.raw`\b(give|giving) your (project|token|coin) an? (solid |real |big |massive )?(push|boost)\b`, String.raw`\binstant (chart )?volume\b`,
  String.raw`\bpaid (promo|promotion|post|posts|call|calls|ads?)\b`, String.raw`\b(pump|raid) (group|team|service)\b`,
].join('|'), 'i');

// scams: asking for keys, fake support, wallet "validation", fake airdrop claims → ban on sight
export const SCAM = new RegExp([
  String.raw`\b(send|share|enter|give|drop|paste|import|type|submit|kirim)\b.{0,25}\b(seed|private key|recovery phrase|secret phrase|mnemonic|12 words|24 words)\b`,
  String.raw`\b(validate|rectify|synchroni[sz]e|restore|unlock)\b.{0,6}\b(your|ur) wallets?\b`,
  String.raw`\bwallet ?connect\b.{0,30}\b(fix|sync|issue|support|validate)\b`,
  String.raw`\bclaim (your|free|ur)\b.{0,20}\b(airdrop|reward|rewards|allocation|giveaway)\b`,
  String.raw`\b(support|help) ?(desk|ticket|team)\b.{0,30}\b(dm|inbox|contact|message|link)\b`,
  String.raw`\b(double|2x) your (eth|crypto|tokens)\b`,
  // fake migrations / redeploys / "register for the airdrop"
  String.raw`\bre-?deploy(ing|ed|ment)?\b.{0,30}\b(ca|contract|token)\b`,
  String.raw`\b(migrat(e|ion|ing)|relaunch(ing)?|new ca|v2 token)\b.{0,60}\b(airdrop\w*|snapshot|holders?|regist\w*|claim)\b`,
  String.raw`\b(to )?regist(er|ration)\b.{0,40}\b(airdrop|wallet|holders?)\b`,
  // "private holders / whales group, message me and I'll add you"
  String.raw`\bprivate\b.{0,15}\b(holders?|whales?|vip|alpha|investors?)\b.{0,10}\b(group|chat|channel)\b`,
  String.raw`\bwhales? (chat|group|channel)\b`,
  String.raw`\b(send|dm|message|text|pm)\b.{0,4}\bme\b.{0,40}\b(add(ed)?|invite)\b`,
].join('|'), 'i');

/** undo common look-alike tricks before matching: "hoIders" (capital I) → "holders" */
export const unglyph = (t: string) => t.normalize('NFKC').replace(/(?<=[a-z])I(?=[a-z])/g, 'l').replace(/[\u200B-\u200D\uFEFF]/g, '');

/** display names / usernames of promo sellers: "Rubi Promo Owner", "Marketing Manager", "KOLs & Influencer", "AltDeck Sales" */
export const PROMO_NAME = /\b(promo(s|tion|ter)?|marketing|marketer|kols?|influencers?|shill(er|ers)?|listings?|trending|votes?|callers?|read ?bio|\d{2,5} ?x|sales ?\d{1,3}|sales (team|agent|manager))\b|caller\b|readbio/i;
export const promoName = (who: string) => PROMO_NAME.test(unglyph(who).replace(/[|_·•()&]+/g, ' '));

/** display names that claim a staff role: Owner, Admin, Dev, Founder, Co-Founder, CEO, Support, Mod… */
export const STAFF_NAME = /\b(owner|admin|administrator|dev|developer|founder|co-?founder|ceo|cto|coo|team|support|moderator|mod|official)\b/i;

// shilling another coin: a cashtag that is not $QFLIP (or a stranger 0x address) next to gem / moon / 100x talk.
const OTHER_TAG = /\$(?!qflip\b|eth\b|usd\b|btc\b)[a-z][a-z0-9]{1,9}\b/i;
const SHILL_WORDS = /\b(ape|aped|aping|gem|gems|moon|moons|mooning|presale|stealth|next \d+x|\d{2,4}x|send it|lfg|don'?t miss)\b/i;

// anything that looks like a link: scheme URLs, www., t.me / telegram.me, bare domains with a common TLD
const LINK = /\b(?:https?:\/\/[^\s<>"]+|www\.[^\s<>"]+|(?:t|telegram)\.me\/[^\s<>"]*|(?:[a-z0-9-]+\.)+(?:com|io|xyz|net|org|app|gg|fun|me|co|ai|dev|finance|live|pro|site|online|club|info|link|vip|cc|tv|to|ly|biz|money|exchange|trade)(?:\/[^\s<>"]*)?)/gi;

/** true when the link points to an official place: qflip.xyz, x.com/qflipHQ, t.me/qflipHQ / t.me/qflipbot, the Robinhood Chain
 *  explorers, IBM Quantum (job pages), plus the $QFLIP page on Pons / Dexscreener once the CA is known */
export function officialLink(raw: string, ca = currentCa()): boolean {
  let s = raw.trim().replace(/[).,!?;:'"\]]+$/, '');
  if (!/^https?:\/\//i.test(s)) s = 'https://' + s;
  let u: URL;
  try { u = new URL(s); } catch { return false; }
  const host = u.hostname.toLowerCase().replace(/^www\./, '');
  const seg = (u.pathname.split('/')[1] || '').toLowerCase();
  if (host === 'qflip.xyz') return true;
  if (host === 'explorer.mainnet.chain.robinhood.com' || host === 'robinhoodchain.blockscout.com') return true;
  if (host === 'quantum.ibm.com' || host === 'quantum.cloud.ibm.com') return true;
  if ((host === 'x.com' || host === 'twitter.com') && seg === cfg.xHandle.toLowerCase()) return true;
  if ((host === 't.me' || host === 'telegram.me') && (seg === cfg.groupUsername.toLowerCase() || seg === cfg.botUsername)) return true;
  if (ca && (host === 'ponsfamily.com' || host === 'dexscreener.com') && u.pathname.toLowerCase().includes(ca)) return true;
  return false;
}

export const outsideLinks = (text: string, ca = currentCa()) => (text.match(LINK) || []).filter((l) => !officialLink(l, ca));

/** name / username claims to be Qflip (0→o, 1/!/|→l/i, separators ignored) */
export function impersonates(who: string): boolean {
  const n = who.toLowerCase().replace(/0/g, 'o').replace(/[1!|]/g, 'i').replace(/[^a-z]/g, '');
  return n.includes('qflip') || n.includes('qfiip');
}

/** name poses as Qflip staff (Qflip + admin/support/dev/team/official…): obvious scam */
export function impersonatesStaff(who: string): boolean {
  return impersonates(who) && /admin|support|help|dev|team|official|mod|staff|care|service/i.test(who.replace(/qflip/ig, ''));
}

/** a non-admin whose display name claims a staff role (admins are skipped before this matters) */
const STAFF_SEGMENT = /^(the |official |project )?(owner|admin|administrator|dev|developer|founder|co-?founder|ceo|cto|coo|support|moderator|mod|team|official)( team| official)?$/i;
export const claimsStaff = (display: string) => {
  const name = unglyph(display).replace(/[\p{Extended_Pictographic}\u{FE0F}]/gu, ' ').trim();
  const segs = name.split(/\s*(?:[|•·()\[\]{}\/_]+|\s[-–—]\s)\s*/).map((s) => s.replace(/[^\p{L}\p{N}\s-]/gu, '').replace(/\s+/g, ' ').trim()).filter(Boolean);
  if (segs.some((s) => STAFF_SEGMENT.test(s))) return true;
  return /\s(admin|administrator|support|moderator|official)$/i.test(name);
};

export type Verdict = null | 'promo' | 'link' | 'forward' | 'impersonation' | 'scam';

/** copy used only for scam/promo matching: "re.launching t0kens" → "relaunching tokens" (addresses stay raw elsewhere) */
export const squash = (t: string) => t.replace(/(?<=\p{L})[.\-_*](?=\p{L})/gu, '').replace(/(?<=\p{L})0(?=\p{L})|(?<=\b[a-z]{1,3})0(?=[a-z]{2})/giu, 'o')

// extra promo shapes seen in the Tolsey group (24 Nov, project 265), kept for every project: CTO-group spam, signal shills, other coins' bots
export const PROMO2 = new RegExp([
  String.raw`@\w*cto\b`, String.raw`\bcommunity take ?over\b`, String.raw`(^|\s)cto\s*$`,
  String.raw`\b(follow|join)\b.{0,15}\b(him|her|them|this guy|my guy)\b`, String.raw`\b(gives?|shares?|drops?|posts?)\b.{0,20}\b(good |quality |great |early |best )?(signals?|calls|alpha|plays)\b`,
  String.raw`\b(early plays|catching early|he'?s legit|his legit|she'?s legit)\b`,
  String.raw`\bape\b.{0,25}\balready\b`, String.raw`@(?!${cfg.botUsername}\b)\w+bot\b`, String.raw`\badd\b.{0,25}\bbot\b.{0,40}\b(buy|vote|voted|trend\w*|multi)\b`,
  String.raw`\b(check|chek|cek)\s+(out\s+)?(your|ur|my)\s+(dm|dms|inbox|pm)\b`, String.raw`\bi('?ll| will)? send (you|u) something\b`,
  // listing / trending services and listing requests (owner: delete + ban on sight)
  String.raw`\b(gem ?pump|diamond ?trend\w*|dexvra|fourtis\w*|coin ?hunt|coinscope|coinboom|coin ?moon|freshcoins|coinalpha|cmc ?trend\w*)\b`,
  String.raw`\b(should|must|need to|needs to|gotta|pls|please|gonna|will)\b.{0,20}\b(be )?(listed|list it|trend(ing)?)\b`,
  String.raw`\b(list|listing|listed)\b.{0,15}\b(on|in)\b.{0,15}\b(coinmarketcap|coingecko|cmc|cg|trending)\b`,
  // brag / signal shills: "read bio", "$100 → $120,900", "171x done", "increase your portfolio"
  String.raw`\b(read|check|see)\s+(my\s+)?bio\b`, String.raw`\bincrease (your|ur) portfolio\b`, String.raw`\$\s?\d[\d,.]*k?\s*(→|->|=>|to)\s*\$\s?\d`,
  String.raw`\b\d{2,5}\s?(x\b|❎).{0,40}\b(profit|done|printed|entry|gains?|plays?)\b`,
].join('|'), 'iu');
const SCAM2 = new RegExp([
  String.raw`\bclean ca\b`, String.raw`\b(swap|exchange|migrate|convert)\b.{0,30}\bold\b.{0,15}\btokens?\b`,
  String.raw`\b(relaunch\w*|v2 tokens?)\b.{0,120}\b(airdrop\w*|swap|holding)\b`,
  // giveaway bait (25 Nov leak: "my birthday, giving out free SOL to the first 3 people to private me")
  String.raw`\b(giv(e|ing)\s*(away|out)|free)\b.{0,40}\b(sol|eth|btc|usdt|usdc|usdg|crypto|tokens?|coins?|airdrop)\b.{0,60}\b(first|private|dm|pm|inbox|message|text|contact)\b`,
  String.raw`\b(private|dm|pm|inbox|message|text)\s+me\b.{0,40}\b(free|giv(e|ing)|send|reward|bonus)\b`,
  String.raw`\b(birthday|bday)\b.{0,60}\b(giv(e|ing)|free|send)\b`,
  // "I can teach you" money bait (26 Nov leak: "made $10k from rugpull ... I can teach you dm now")
  String.raw`\b(i can|i will|i'?ll|let me)\s+(teach|show|help|mentor|coach)\s+(you|u)\b.{0,60}\b(dm|pm|inbox|message|text|contact)\b`,
  String.raw`\b(made|make|earn(ed)?|profit(ed)?)\b.{0,20}\$?\d+[\d,.]*\s*k?\b.{0,60}\b(dm|pm|inbox)\s*(me|now)?\b`,
  String.raw`\b(learn|teach)\w*\b.{0,30}\b(rug ?pull|rugging|scam|drain)\w*\b`,
].join('|'), 'iu');

/** promo inside a command's words: narrower than PROMO so "/idea promote it more" stays an idea */
/** a handle that sells calls/promo (@Crypto_KingCall) or a push to contact "big investors" (24 Nov leak) */
const HANDLE_PROMO = /@\w*(calls?|caller|trending|promo|listing|shill|signals?|pumps?)\w*|\b(call|contact|dm|ping|message)\s+(the\s+)?(big\s+)?(investors|whales|kols?|callers)\b/iu;
const CMD_PROMO = /\bcoin ?trending\b|\bcmc\b|@\w*(trending|promo|calls|listing|marketing|shill|votes?)\w*|\b(dm|pm|inbox|text) me\b|\bjasa (promo|promosi|marketing|trending|listing)\b/iu;

/** same text 3+ times within 2 h from one member = flood */
export class Repeats {
  private m = new Map<number, { text: string; times: number[] }>();
  hit(user: number, text: string, now = Date.now()): number {
    const k = text.trim().toLowerCase().replace(/\s+/g, ' ')
    if (k.length < 4) return 0
    const e = this.m.get(user)
    const times = e && e.text === k ? e.times.filter((t) => t > now - 2 * 3600_000) : []
    times.push(now); this.m.set(user, { text: k, times })
    if (this.m.size > 5000) this.m.clear()
    return times.length
  }
}
const repeats = new Repeats()

/** Pure decision for one non-admin message. Commands (text starting with "/") are left alone. */
/** commands the bot really has; anything else starting with "/" is plain text and gets checked */
export const COMMANDS = /^\/(start|help|flip|draw|recheck|ledger|ca|links|gates|rules|nextshot|idea|noise|report|ban|id)(@\w+)?(\s|$)/i;
const QUESTION = /\?\s*$|^(how|what|when|where|why|who|is|are|can|could|will|would|did|does|do|should|any|apa|apakah|kapan|gimana|bagaimana)\b/i;
const BAIT = /(https?:\/\/|www\.|t\.me\/|@\w{4,})|\b(dm|pm|inbox|message|text|send) me\b|\bhit me up\b/i;

export function classify(m: { text?: string; caption?: string; forwarded?: boolean; who?: string; display?: string }, ca = currentCa()): Verdict {
  const text = unglyph(`${m.text ?? ''}\n${m.caption ?? ''}`.trim());
  const sq = squash(text);
  const isCmd = COMMANDS.test(m.text ?? '');
  // a question about airdrops / migrations / whale chats is a member asking, not a scammer, unless it carries bait
  const asking = QUESTION.test(text.trim()) && !BAIT.test(text);
  const scam = !!text && !isCmd && !asking && (SCAM.test(sq) || SCAM2.test(sq)) && !/\b(never|don'?t|do not|dont|jangan|no one|nobody|beware|hati[- ]hati|is this a scam|scam\?)/i.test(text);
  const who = m.who ? unglyph(m.who) : '';
  if (who && impersonates(who)) return scam ? 'scam' : 'impersonation';
  if (claimsStaff(m.display ?? m.who ?? '') && !isCmd) return scam ? 'scam' : 'impersonation';
  if (who && promoName(who) && !isCmd) return scam ? 'scam' : 'promo';
  if (m.forwarded) return 'forward';
  if (!text) return null;
  if (isCmd) { // a real command: only the words after it are checked (/idea list us on CoinTrending)
    const raw = (m.text ?? '').replace(COMMANDS, ' ').trim();
    // a /draw list is names / handles by nature: only scams and invite links inside it count
    if (/^\/draw/i.test(m.text ?? '')) {
      if (SCAM.test(squash(unglyph(raw))) && !asking) return 'scam';
      if (/(t\.me|telegram\.(me|dog)|discord\.(gg|com\/invite))\//i.test(raw) && outsideLinks(raw, ca).length) return 'promo';
      return null;
    }
    const body = squash(unglyph(raw));
    if (body && (PROMO2.test(body) || CMD_PROMO.test(body))) return 'promo';
    // invite links or outside links inside an idea / report are promo dressed as a command
    if (body && /(t\.me|telegram\.(me|dog)|discord\.(gg|com\/invite))\//i.test(raw) && outsideLinks(raw, ca).length) return 'promo';
    return null;
  }
  if (scam) return 'scam';
  if (PROMO.test(sq) || PROMO2.test(sq) || HANDLE_PROMO.test(text)) return 'promo';
  if (SHILL_WORDS.test(text) && (OTHER_TAG.test(text) || strangerAddress(text, ca))) return 'promo';
  if (outsideLinks(text, ca).length) return 'link';
  return null;
}

function strangerAddress(text: string, ca: string): boolean {
  const known = new Set([cfg.ledger, ca].filter(Boolean));
  return (text.match(/0x[0-9a-fA-F]{40}\b/g) || []).some((a) => !known.has(a.toLowerCase()));
}

export function warning(v: Exclude<Verdict, null>, name: string): string {
  if (v === 'scam') return `Removed and banned ${name}: that was a scam (we never ask for keys or seed phrases, and nobody needs to "validate" a wallet).`;
  if (v === 'impersonation') return `Removed a message from ${name}: the account name poses as Qflip or its staff. The official agent is @${cfg.botUsername}. Admins never DM first and never ask for keys.`;
  if (v === 'forward') return `Removed a forwarded message from ${name}: forwards from other chats are not allowed here.`;
  if (v === 'link') return `Removed a message from ${name}: links outside qflip.xyz, x.com/qflipHQ and the Robinhood Chain explorer are not allowed here.`;
  return `Removed a message from ${name}: promo, listing, collab and "DM me" offers are not allowed here. Admins never DM first.`;
}

export const isGroup = (chat: { id: number; username?: string } | undefined) =>
  !!chat && (String(chat.id) === String(cfg.groupId) || String(chat.id) === cfg.group || ('@' + (chat.username || '').toLowerCase()) === cfg.group.toLowerCase());

const adminCache = new Map<number, { at: number; ok: boolean }>();
export async function isAdmin(bot: Bot, chatId: number, userId: number): Promise<boolean> {
  const hit = adminCache.get(userId);
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.ok;
  let ok = false;
  try { const m = await bot.api.getChatMember(chatId, userId); ok = m.status === 'creator' || m.status === 'administrator'; } catch { ok = false; }
  adminCache.set(userId, { at: Date.now(), ok });
  return ok;
}

// ---------------------------------------------------------------- strikes (24 h window, persisted)
export class Strikes {
  private m: Record<string, number[]>;
  constructor(private file?: string) { this.m = file ? readJson<Record<string, number[]>>(file, {}) : {}; }
  /** add one strike; returns the number of strikes in the last 24 h (this one included) */
  add(user: number, now = Date.now()): number {
    const k = String(user);
    const list = (this.m[k] || []).filter((t) => t > now - 24 * 3600_000);
    list.push(now); this.m[k] = list;
    for (const [u, l] of Object.entries(this.m)) if (!l.some((t) => t > now - 24 * 3600_000)) delete this.m[u];
    if (this.file) { try { writeJson(this.file, this.m); } catch (e) { log('strikes save failed', (e as Error).message); } }
    return list.length;
  }
}

/** what to do with a removed message: warn on a first offence, ban on a repeat, a scam or a fake staff account */
export function decide(v: Exclude<Verdict, null>, strikes24h: number, who = ''): 'warn' | 'ban' {
  if (v === 'scam') return 'ban'; // PANDUAN §0b D4: clear scams = ban; anything else: 1st = delete + warning, 2nd within 24 h = ban
  if (v === 'impersonation' && impersonatesStaff(who)) return 'ban';
  return strikes24h >= 2 ? 'ban' : 'warn';
}

export const strikes = new Strikes(cfg.strikesFile);

/** delete a message, add a strike, warn or ban. Used by auto-moderation, /report and /ban. */
export async function enforce(bot: Bot, chatId: number, msgId: number | null, user: { id: number; username?: string; first_name?: string; last_name?: string },
  v: Exclude<Verdict, null> | 'reported' | 'admin', why: string): Promise<'warn' | 'ban'> {
  const name = user.username ? '@' + user.username : (user.first_name || 'that account');
  const who = `${user.first_name ?? ''} ${user.last_name ?? ''} ${user.username ?? ''}`;
  if (msgId) await bot.api.deleteMessage(chatId, msgId).catch((e) => log('delete failed', e.message));
  const n = strikes.add(user.id);
  const action = v === 'admin' ? 'ban' : v === 'reported' ? (n >= 2 ? 'ban' : 'warn') : decide(v, n, who);
  if (action === 'ban') await bot.api.banChatMember(chatId, user.id).catch((e) => log('ban failed', e.message));
  appendJsonl(cfg.chatLogFile, { dir: 'act', action, verdict: v, why, chat: chatId, user: user.id, username: user.username ?? null, msg: msgId, strikes24h: n });
  log(`moderation: ${action} ${user.id} (${v}, strike ${n})`);
  const text = action === 'ban'
    ? (v === 'scam' ? warning('scam', name) : v === 'promo' ? `Removed ${name} from the chat: promo, listing and shill offers are not allowed here.` : `Removed ${name} from the chat (${v === 'admin' ? 'by an admin' : 'repeat offence within 24 h'}).`)
    : v === 'reported' ? `Removed a message from ${name} after reports from the chat. Next one within 24 h is a ban.`
    : `${warning(v as Exclude<Verdict, null>, name)} Next one within 24 h is a ban.`;
  const w = await bot.api.sendMessage(chatId, text, { link_preview_options: { is_disabled: true } }).catch(() => null);
  if (w) setTimeout(() => { void bot.api.deleteMessage(chatId, w.message_id).catch(() => {}); }, 60_000).unref?.();
  return action;
}

export function installModeration(bot: Bot) {
  bot.on(['message', 'edited_message'], async (ctx: Context, next) => {
    const m = ctx.msg; const chat = ctx.chat;
    if (!m || !chat || !isGroup(chat)) return next();
    const from = m.from;
    if (!from || from.id === ctx.me.id) return next();
    if (m.sender_chat?.id === chat.id || m.is_automatic_forward) return next(); // anonymous admin / linked channel
    const who = `${from.first_name ?? ''} ${from.last_name ?? ''} ${from.username ?? ''}`;
    const display = `${from.first_name ?? ''} ${from.last_name ?? ''}`.trim();
    // hidden links and mentions live in entities, not in the visible text
    const ents = [...(m.entities ?? []), ...(m.caption_entities ?? [])] as { type: string; url?: string }[];
    const hidden = ents.filter((e) => e.type === 'text_link' && e.url).map((e) => e.url).join(' ');
    const v = classify({ text: [m.text, hidden].filter(Boolean).join('\n'), caption: m.caption, forwarded: !!m.forward_origin, who, display });
    if (!v) {
      // the same long line pasted 3 times in 2 h: removed, no strike (people repeat short questions, that is fine)
      const t = (m.text ?? '').trim();
      if (t.length >= 20 && !COMMANDS.test(t) && repeats.hit(from.id, t) >= 3 && !(await isAdmin(bot, chat.id, from.id))) {
        await ctx.api.deleteMessage(chat.id, m.message_id).catch(() => {});
        appendJsonl(cfg.chatLogFile, { dir: 'act', action: 'delete', verdict: 'flood', why: 'auto', chat: chat.id, user: from.id, username: from.username ?? null, msg: m.message_id });
        return;
      }
      return next();
    }
    if (await isAdmin(bot, chat.id, from.id)) return next();
    if (m.sender_chat) { // a channel posting in the group: remove the message and the channel
      await ctx.api.deleteMessage(chat.id, m.message_id).catch(() => {});
      if (v === 'scam' || v === 'promo') await ctx.api.banChatSenderChat(chat.id, m.sender_chat.id).catch(() => {});
      appendJsonl(cfg.chatLogFile, { dir: 'act', action: 'ban-channel', verdict: v, why: 'auto', chat: chat.id, user: m.sender_chat.id, msg: m.message_id });
      return;
    }
    try { await enforce(bot, chat.id, m.message_id, from, v, 'auto'); }
    catch (e) { log('moderation failed', (e as Error).message); }
    // a removed message never reaches commands or community replies
  });
}
