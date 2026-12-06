// Qflip server: public API + keeper + event indexer in one process (all keeper work is serialized).
//   POST /api/flip              -> on-chain request + fulfill with the next quantum bit
//   POST /api/draw {entries}    -> on-chain request(listHash) + fulfill with a quantum-uniform index
//   GET  /api/feed              -> latest results, read from Fulfilled/Requested events
//   GET  /api/result/:id        -> one result with its proof
//   GET  /api/job/:jobId        -> a quantum job: bits already used (all bits once retired) + SHA-256 of the full bitstream
//   GET  /api/jobs              -> all jobs and how many bits of each were used
//   GET  /api/list/:hash        -> the entry list behind a draw
//   GET  /api/health            -> chain, indexer, keeper and pool status
import http from "node:http";
import fs from "node:fs";
import path from "node:path";
import {
  createPublicClient, createWalletClient, http as vhttp, fallback, defineChain, parseAbi, keccak256, toHex,
  stringToHex, hexToString, decodeEventLog, parseEventLogs,
} from "viem";
import { privateKeyToAccount } from "viem/accounts";
import { createPool } from "./pool.mjs";
import { createHolders } from "./holders.mjs";

const env = process.env;
const CFG = {
  port: Number(env.PORT || 4293),
  host: env.HOST || "127.0.0.1",
  dataDir: env.DATA_DIR || "/opt/qflip/data",
  chainId: Number(env.CHAIN_ID || 4663),
  rpcUrls: (env.RPC_URLS || "https://rpc.mainnet.chain.robinhood.com,https://robinhood-rpc.publicnode.com").split(",").map((s) => s.trim()).filter(Boolean),
  explorer: env.EXPLORER || "https://explorer.mainnet.chain.robinhood.com",
  ledger: /^0x[0-9a-fA-F]{40}$/.test(env.LEDGER || "") ? env.LEDGER.toLowerCase() : null,
  startBlock: env.START_BLOCK ? BigInt(env.START_BLOCK) : null,
  keeperKey: /^0x[0-9a-fA-F]{64}$/.test((env.KEEPER_KEY || "").trim()) ? env.KEEPER_KEY.trim() : null,
  refill: env.REFILL_CMD ? env.REFILL_CMD.split(" ") : null,
  minBits: Number(env.MIN_BITS || 512),
  flipCooldownMs: Number(env.FLIP_COOLDOWN_MS || 6000),
  maxQueue: Number(env.MAX_QUEUE || 25),
};
fs.mkdirSync(path.join(CFG.dataDir, "lists"), { recursive: true });
const log = (...a) => console.log(new Date().toISOString(), ...a);

// ---------- chain ----------
const chain = defineChain({ id: CFG.chainId, name: "Robinhood Chain", nativeCurrency: { name: "Ether", symbol: "ETH", decimals: 18 }, rpcUrls: { default: { http: CFG.rpcUrls } } });
const transport = fallback(CFG.rpcUrls.map((u) => vhttp(u, { timeout: 15_000 })), { rank: false, retryCount: 2 });
const pub = createPublicClient({ chain, transport, pollingInterval: 400 });
const account = CFG.keeperKey ? privateKeyToAccount(CFG.keeperKey) : null;
const wallet = account ? createWalletClient({ chain, transport, account }) : null;
const abi = parseAbi([
  "event Requested(uint256 indexed id, address indexed sender, bytes32 listHash, uint8 kind)",
  "event Fulfilled(uint256 indexed id, uint256 result, bytes32 jobId, bytes32 backend, uint64 bitOffset)",
  "function request(bytes32 listHash, uint8 kind) returns (uint256)",
  "function fulfill(uint256 id, uint256 result, bytes32 jobId, bytes32 backend, uint64 bitOffset)",
  "function requests(uint256) view returns (address sender, uint8 kind, bool fulfilled, uint64 requestedAt, bytes32 listHash)",
]);
const b32 = (s) => stringToHex(String(s).slice(0, 32), { size: 32 });
const unb32 = (h) => hexToString(h, { size: 32 }).replace(/\0+$/, "");

// ---------- store (events + local meta) ----------
const storePath = path.join(CFG.dataDir, "store.json");
let store = { lastBlock: null, results: {}, lastIndexedAt: null, lastTxAt: null };
try { store = { ...store, ...JSON.parse(fs.readFileSync(storePath, "utf8")) }; } catch {}
let dirty = false;
const persist = () => { if (!dirty) return; fs.writeFileSync(storePath + ".tmp", JSON.stringify(store)); fs.renameSync(storePath + ".tmp", storePath); dirty = false; };
setInterval(persist, 2000);
const row = (id) => (store.results[id] ??= { id: Number(id) });

const TOKEN = /^0x[0-9a-fA-F]{40}$/.test(env.TOKEN_CA || "") ? env.TOKEN_CA.toLowerCase() : null;
const holders = createHolders({ pub, dataDir: CFG.dataDir, token: TOKEN, startBlock: env.TOKEN_START_BLOCK ? Number(env.TOKEN_START_BLOCK) : null, log });
const pool = createPool({ dataDir: CFG.dataDir, minBits: CFG.minBits, refillCmd: CFG.refill, log });

// ---------- serialized keeper queue ----------
let chainQ = Promise.resolve();
let queued = 0;
const enqueue = (fn) => { queued++; const p = chainQ.then(fn).finally(() => { queued--; }); chainQ = p.catch(() => {}); return p; };

async function sendAndWait(fn, args) {
  const hash = await wallet.writeContract({ address: CFG.ledger, abi, functionName: fn, args });
  const rcpt = await pub.waitForTransactionReceipt({ hash, timeout: 60_000 });
  if (rcpt.status !== "success") throw new Error(`${fn} reverted`);
  store.lastTxAt = new Date().toISOString(); dirty = true;
  return rcpt;
}

// pick the outcome for a request that is already on-chain, then write it
async function fulfillOnChain(id, kind, entries) {
  const r = row(id);
  if (r.fulfilled) return r;
  const out = kind === 0 ? pool.flip() : pool.draw(entries.length);
  if (!out) throw Object.assign(new Error("quantum pool empty, refilling"), { status: 503 });
  Object.assign(r, { result: out.result, jobId: out.jobId, backend: out.backend, source: out.source, bitOffset: out.bitOffset, bitsUsed: out.bitsUsed, jobFinished: out.jobFinished });
  dirty = true;
  const rcpt = await sendAndWait("fulfill", [BigInt(id), BigInt(out.result), b32(out.jobId), b32(out.backend), BigInt(out.bitOffset)]);
  Object.assign(r, { fulfilled: true, fulfillTx: rcpt.transactionHash, fulfillBlock: Number(rcpt.blockNumber), fulfilledAt: new Date().toISOString() });
  dirty = true;
  return r;
}

async function run(kind, entries = null, meta = null) {
  if (!CFG.ledger || !wallet) throw Object.assign(new Error("ledger not live yet"), { status: 503 });
  // never open an on-chain request that cannot be fulfilled right away
  if (pool.status().remainingBits < 64) throw Object.assign(new Error("the quantum bit pool is refilling from IBM, try again in a few minutes"), { status: 503 });
  const listHash = kind === 1 ? keccak256(toHex(entries.join("\n"))) : `0x${"0".repeat(64)}`;
  if (kind === 1) fs.writeFileSync(path.join(CFG.dataDir, "lists", `${listHash}.json`), JSON.stringify(entries));
  if (kind === 1 && meta) fs.writeFileSync(path.join(CFG.dataDir, "lists", `${listHash}.meta.json`), JSON.stringify(meta));
  return enqueue(async () => {
    const rcpt = await sendAndWait("request", [listHash, kind]);
    const ev = parseEventLogs({ abi, logs: rcpt.logs, eventName: "Requested" })[0];
    const id = Number(ev.args.id);
    Object.assign(row(id), { kind, listHash: kind === 1 ? listHash : null, entries: kind === 1 ? entries.length : null, sender: "qflip.web", requestTx: rcpt.transactionHash, requestBlock: Number(rcpt.blockNumber), requestedAt: new Date().toISOString(), web: true, listSource: meta?.source ?? null });
    dirty = true;
    return fulfillOnChain(id, kind, entries);
  });
}

// ---------- indexer: events from the chain are the source of truth for the feed ----------
async function indexOnce() {
  if (!CFG.ledger) return;
  const head = await pub.getBlockNumber();
  let from = store.lastBlock != null ? BigInt(store.lastBlock) + 1n : (CFG.startBlock ?? head);
  while (from <= head) {
    const to = from + 4999n < head ? from + 4999n : head;
    const logs = await pub.getLogs({ address: CFG.ledger, events: abi.filter((x) => x.type === "event"), fromBlock: from, toBlock: to });
    for (const l of logs) {
      const r = row(Number(l.args.id));
      if (l.eventName === "Requested") {
        r.kind = Number(l.args.kind); r.requestTx ??= l.transactionHash; r.requestBlock ??= Number(l.blockNumber);
        r.listHash = r.kind === 1 ? l.args.listHash : null;
        r.onchainRequested = true;
        if (!r.web && account && l.args.sender.toLowerCase() !== account.address.toLowerCase()) r.external = true;
      } else {
        Object.assign(r, { fulfilled: true, onchainResult: Number(l.args.result), onchainJobId: unb32(l.args.jobId), onchainBackend: unb32(l.args.backend), onchainBitOffset: Number(l.args.bitOffset), fulfillTx: r.fulfillTx ?? l.transactionHash, fulfillBlock: r.fulfillBlock ?? Number(l.blockNumber) });
      }
    }
    store.lastBlock = Number(to); store.lastIndexedAt = new Date().toISOString(); dirty = true;
    from = to + 1n;
  }
  // requests opened directly on-chain by anyone else get fulfilled too (draws only once their list is known)
  for (const r of Object.values(store.results)) {
    // any request on-chain that is still open (direct requests, or ours after a failed fulfill) gets fulfilled
    if (r.fulfilled || r.pendingExternal || !r.onchainRequested) continue;
    if (!r.external && !r.web) continue;
    if (r.web && r.requestedAt && Date.now() - Date.parse(r.requestedAt) < 90_000) continue; // in-flight
    if (pool.status().remainingBits < 64) continue;
    if (r.kind === 1) {
      const p = path.join(CFG.dataDir, "lists", `${r.listHash}.json`);
      if (!fs.existsSync(p)) continue;
      r.pendingExternal = true;
      enqueue(() => fulfillOnChain(r.id, 1, JSON.parse(fs.readFileSync(p, "utf8")))).catch((e) => log("ext draw", r.id, e.message)).finally(() => { r.pendingExternal = false; });
    } else {
      r.pendingExternal = true;
      enqueue(() => fulfillOnChain(r.id, 0)).catch((e) => log("ext flip", r.id, e.message)).finally(() => { r.pendingExternal = false; });
    }
  }
}
let indexErr = null;
let tick = 0;
(async function loop() {
  for (;;) {
    try { await indexOnce(); indexErr = null; } catch (e) { indexErr = e.shortMessage || e.message; }
    try { pool.maybeRefill(); } catch (e) { log("refill", e.message); }
    if (TOKEN && ++tick % 5 === 0) await holders.sync();
    await new Promise((r) => setTimeout(r, 3000));
  }
})();

// ---------- http ----------
const pub_ = (r) => ({
  id: r.id,
  kind: r.kind === 1 ? "draw" : "flip",
  result: r.onchainResult ?? r.result ?? null,
  outcome: r.kind === 1 ? null : (r.onchainResult ?? r.result) === 0 ? "heads" : (r.onchainResult ?? r.result) === 1 ? "tails" : null,
  entries: r.entries ?? null,
  listHash: r.listHash ?? null,
  jobId: r.onchainJobId ?? r.jobId ?? null,
  backend: r.onchainBackend ?? r.backend ?? null,
  source: r.source ?? ((r.onchainBackend || "").startsWith("qrng") ? "qrng" : "ibm"),
  bitOffset: r.onchainBitOffset ?? r.bitOffset ?? null,
  bitsUsed: r.bitsUsed ?? null,
  jobFinished: r.jobFinished ?? null,
  fulfilled: !!r.fulfilled,
  requestTx: r.requestTx ?? null,
  fulfillTx: r.fulfillTx ?? null,
  block: r.fulfillBlock ?? r.requestBlock ?? null,
  at: r.fulfilledAt ?? r.requestedAt ?? null,
  external: !!r.external,
  listSource: r.listSource ?? null,
});

const lastHit = new Map();
setInterval(() => { const t = Date.now(); for (const [k, v] of lastHit) if (t - v > 60_000) lastHit.delete(k); }, 60_000);

function send(res, code, body, extra = {}) {
  const s = JSON.stringify(body);
  res.writeHead(code, { "content-type": "application/json; charset=utf-8", "cache-control": "no-store", ...extra });
  res.end(s);
}
const readBody = (req) => new Promise((ok, bad) => {
  let s = ""; req.on("data", (d) => { s += d; if (s.length > 64_000) { bad(Object.assign(new Error("body too large"), { status: 413 })); req.destroy(); } });
  req.on("end", () => { try { ok(s ? JSON.parse(s) : {}); } catch { bad(Object.assign(new Error("bad json"), { status: 400 })); } });
});

function gate(req) {
  const ip = req.headers["x-real-ip"] || req.socket.remoteAddress;
  const t = Date.now();
  if (t - (lastHit.get(ip) || 0) < CFG.flipCooldownMs) throw Object.assign(new Error("one at a time: wait a few seconds"), { status: 429 });
  if (queued >= CFG.maxQueue) throw Object.assign(new Error("busy, try again in a moment"), { status: 429 });
  lastHit.set(ip, t);
}

http.createServer(async (req, res) => {
  const url = new URL(req.url, "http://x");
  const p = url.pathname;
  try {
    if (req.method === "POST" && p === "/api/flip") {
      gate(req);
      return send(res, 200, pub_(await run(0)));
    }
    if (req.method === "POST" && p === "/api/draw") {
      const body = await readBody(req);
      const entries = (Array.isArray(body.entries) ? body.entries : String(body.entries || "").split(/\r?\n/))
        .map((s) => String(s).trim()).filter(Boolean);
      if (entries.length < 2) throw Object.assign(new Error("add at least 2 entries"), { status: 400 });
      if (entries.length > 2000 || entries.some((e) => e.length > 100)) throw Object.assign(new Error("max 2000 entries, 100 chars each"), { status: 400 });
      gate(req);
      const r = pub_(await run(1, entries));
      return send(res, 200, { ...r, winner: entries[r.result] });
    }
    if (req.method === "POST" && p === "/api/draw/holders") {
      if (!TOKEN) throw Object.assign(new Error("holder draws open once $QFLIP is live"), { status: 503 });
      if (holders.pending() > 0) await holders.sync();
      const entries = holders.wallets();
      if (entries.length < 2) throw Object.assign(new Error("not enough holder wallets yet"), { status: 409 });
      gate(req);
      const meta = { source: "qflip-holders", token: TOKEN, snapshotBlock: holders.lastBlock(), rule: "wallets (no contract code) with balance > 0, sorted by address" };
      const r = pub_(await run(1, entries, meta));
      return send(res, 200, { ...r, winner: entries[r.result], snapshot: meta });
    }
    if (req.method !== "GET") return send(res, 405, { error: "method" });
    if (p === "/api/holders") return send(res, 200, { ...holders.status(), sample: TOKEN ? holders.wallets().length : 0 });
    if (p === "/api/feed") {
      const n = Math.min(100, Number(url.searchParams.get("limit")) || 30);
      const rows = Object.values(store.results).filter((r) => r.fulfilled).sort((a, b) => b.id - a.id).slice(0, n).map(pub_);
      const all = Object.values(store.results);
      return send(res, 200, { ledger: CFG.ledger, explorer: CFG.explorer, total: all.filter((r) => r.fulfilled).length, flips: all.filter((r) => r.fulfilled && r.kind !== 1).length, draws: all.filter((r) => r.fulfilled && r.kind === 1).length, rows });
    }
    let m;
    if ((m = p.match(/^\/api\/result\/(\d+)$/))) {
      const r = store.results[m[1]];
      if (!r) return send(res, 404, { error: "not found" });
      const out = pub_(r);
      if (r.kind === 1 && r.listHash) { try { const e = JSON.parse(fs.readFileSync(path.join(CFG.dataDir, "lists", `${r.listHash}.json`), "utf8")); out.winner = e[out.result]; } catch {} }
      return send(res, 200, out);
    }
    if ((m = p.match(/^\/api\/job\/([\w-]{4,64})$/))) {
      const j = pool.job(m[1]);
      return j ? send(res, 200, j, { "cache-control": "no-store" }) : send(res, 404, { error: "not found" });
    }
    if (p === "/api/jobs") return send(res, 200, { jobs: pool.jobs() });
    if ((m = p.match(/^\/api\/list\/(0x[0-9a-f]{64})$/))) {
      const f = path.join(CFG.dataDir, "lists", `${m[1]}.json`);
      if (!fs.existsSync(f)) return send(res, 404, { error: "not found" });
      const mf = path.join(CFG.dataDir, "lists", `${m[1]}.meta.json`);
      return send(res, 200, { listHash: m[1], entries: JSON.parse(fs.readFileSync(f, "utf8")), meta: fs.existsSync(mf) ? JSON.parse(fs.readFileSync(mf, "utf8")) : null });
    }
    if (p === "/api/config") {
      // token CA / Pons link / repo are runtime values (golive.sh writes them to the env file)
      const ca = /^0x[0-9a-fA-F]{40}$/.test(env.TOKEN_CA || "") ? env.TOKEN_CA : null;
      return send(res, 200, { ca, pons: ca ? (env.PONS_URL || null) : null, repo: /^https:\/\/github\.com\/[\w.-]+\/[\w.-]+$/.test(env.REPO_URL || "") ? env.REPO_URL : null, commit: env.GIT_COMMIT || null });
    }
    if (p === "/api/health") {
      const lastIdx = store.lastIndexedAt ? Date.now() - Date.parse(store.lastIndexedAt) : null;
      let gasOk = null;
      if (account) { try { gasOk = (await pub.getBalance({ address: account.address })) > 30_000_000_000_000n; } catch {} }
      return send(res, 200, {
        ok: !!CFG.ledger && !indexErr && lastIdx !== null && lastIdx < 30_000 && pool.status().remainingBits > 0,
        chainId: CFG.chainId, ledger: CFG.ledger, startBlock: CFG.startBlock?.toString() ?? null,
        indexer: { lastBlock: store.lastBlock, lastIndexedAt: store.lastIndexedAt, error: indexErr ? "rpc error, retrying" : null },
        keeper: { live: !!wallet, queued, lastTxAt: store.lastTxAt, gasOk },
        pool: pool.status(),
        holders: holders.status(),
        commit: env.GIT_COMMIT || null,
        now: new Date().toISOString(),
      });
    }
    return send(res, 404, { error: "not found" });
  } catch (e) {
    const status = e.status || 500;
    if (status === 500) log("error", p, e.shortMessage || e.message);
    return send(res, status, { error: status === 500 ? "keeper error, try again" : e.message });
  }
}).listen(CFG.port, CFG.host, () => log(`qflip api on ${CFG.host}:${CFG.port} ledger=${CFG.ledger ?? "none"}`));
