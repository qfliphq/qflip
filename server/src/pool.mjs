import { createHash } from "node:crypto";
// Quantum bit pool. Job files (from quantum/fetch_bits.py) are consumed strictly in order, bit by bit,
// and every bit is used at most once. The cursor is persisted after every draw, so offsets never repeat
// and anyone can check that consecutive results use contiguous offsets of the same public job.
import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";

export function createPool({ dataDir, minBits = 512, refillCmd, log = console.log }) {
  const jobsDir = path.join(dataDir, "jobs");
  const statePath = path.join(dataDir, "pool-state.json");
  fs.mkdirSync(jobsDir, { recursive: true });

  let state = { order: [], cursor: {}, exhausted: [] };
  try { state = { ...state, ...JSON.parse(fs.readFileSync(statePath, "utf8")) }; } catch {}
  const cache = new Map();

  const save = () => {
    fs.writeFileSync(statePath + ".tmp", JSON.stringify(state));
    fs.renameSync(statePath + ".tmp", statePath);
  };
  const loadJob = (id) => {
    if (!cache.has(id)) cache.set(id, JSON.parse(fs.readFileSync(path.join(jobsDir, `${id}.json`), "utf8")));
    return cache.get(id);
  };

  // pick up new job files, ordered by the time IBM finished them
  function scan() {
    const known = new Set(state.order);
    const fresh = fs.readdirSync(jobsDir)
      .filter((f) => f.endsWith(".json"))
      .map((f) => f.slice(0, -5))
      .filter((id) => !known.has(id))
      .map((id) => loadJob(id))
      .filter((j) => typeof j.bits === "string" && /^[01]+$/.test(j.bits))
      .sort((a, b) => String(a.finished).localeCompare(String(b.finished)));
    for (const j of fresh) { state.order.push(j.job_id); state.cursor[j.job_id] = 0; }
    if (fresh.length) { save(); log(`pool: +${fresh.length} job(s)`); }
  }

  const current = () => state.order.find((id) => !state.exhausted.includes(id)) || null;
  const remainingIn = (id) => loadJob(id).bits.length - state.cursor[id];

  function remaining() {
    return state.order.filter((id) => !state.exhausted.includes(id)).reduce((s, id) => s + remainingIn(id), 0);
  }

  // take `k` bits from the current job (advances the cursor). Returns null if the current job runs out.
  function takeFrom(id, k) {
    if (remainingIn(id) < k) return null;
    const o = state.cursor[id];
    state.cursor[id] = o + k;
    return { bits: loadJob(id).bits.slice(o, o + k), offset: o };
  }

  function exhaust(id) {
    if (!state.exhausted.includes(id)) state.exhausted.push(id);
  }

  /** Flip: one bit. 0 = heads, 1 = tails. */
  function flip() {
    scan();
    for (;;) {
      const id = current();
      if (!id) return null;
      const t = takeFrom(id, 1);
      if (!t) { exhaust(id); continue; }
      if (remainingIn(id) === 0) exhaust(id);
      save();
      const j = loadJob(id);
      return { result: Number(t.bits), jobId: id, backend: j.backend, source: j.source, bitOffset: t.offset, bitsUsed: 1, jobFinished: j.finished };
    }
  }

  /** Draw: uniform index in [0, n) by rejection sampling on k = ceil(log2 n) bits read big-endian. */
  function draw(n) {
    scan();
    if (n < 1) throw new Error("empty list");
    const k = n === 1 ? 0 : Math.ceil(Math.log2(n));
    for (;;) {
      const id = current();
      if (!id) return null;
      const j = loadJob(id);
      if (k === 0) { save(); return { result: 0, jobId: id, backend: j.backend, source: j.source, bitOffset: state.cursor[id], bitsUsed: 0, jobFinished: j.finished }; }
      const start = state.cursor[id];
      let v = null;
      for (;;) {
        const t = takeFrom(id, k);
        if (!t) break;
        const x = parseInt(t.bits, 2);
        if (x < n) { v = x; break; }
      }
      if (v === null) { exhaust(id); save(); continue; } // job ran out mid-draw: restart in the next job
      if (remainingIn(id) === 0) exhaust(id);
      save();
      return { result: v, jobId: id, backend: j.backend, source: j.source, bitOffset: start, bitsUsed: state.cursor[id] - start, jobFinished: j.finished };
    }
  }

  // refill in the background when the pool runs low (at most one fetch at a time, ≥10 min apart on failure)
  let fetching = false, lastFail = 0, lastError = null;
  function maybeRefill() {
    scan();
    if (!refillCmd || fetching || remaining() >= minBits || Date.now() - lastFail < 10 * 60_000) return;
    fetching = true;
    log("pool: low, fetching a new quantum job");
    const p = spawn(refillCmd[0], refillCmd.slice(1), { env: process.env, stdio: ["ignore", "pipe", "pipe"] });
    let err = "";
    p.stderr.on("data", (d) => { err += d; });
    p.on("close", (code) => {
      fetching = false;
      if (code === 0) { lastError = null; scan(); log("pool: refill ok"); }
      else { lastFail = Date.now(); lastError = err.trim().split("\n").slice(-1)[0]?.slice(0, 200) || `exit ${code}`; log(`pool: refill failed: ${lastError}`); }
    });
  }

  function status() {
    scan();
    const id = current();
    const j = id ? loadJob(id) : null;
    return {
      source: j?.source ?? null,
      jobId: id,
      backend: j?.backend ?? null,
      jobFinished: j?.finished ?? null,
      cursor: id ? state.cursor[id] : null,
      shots: j?.bits.length ?? null,
      remainingBits: remaining(),
      jobs: state.order.length,
      fetching,
      lastError: lastError ? "refill failed" : null,
    };
  }

  // Public view of a job: only bits that results have already taken. Unused bits stay private until the job is
  // retired (fully used or skipped), so nobody can read a future result. SHA-256 of the full bitstream is published
  // from the start, so the withheld part can be checked against it once it is revealed.
  const commitOf = (j) => (j._commit ??= createHash("sha256").update(j.bits).digest("hex"));
  const job = (id) => {
    let j; try { j = /^[\w-]{4,64}$/.test(id) && state.order.includes(id) ? loadJob(id) : null; } catch { j = null; }
    if (!j) return null;
    const done = state.exhausted.includes(id);
    const used = state.cursor[id] ?? 0;
    const { _commit, ...pub } = j;
    return { ...pub, bits: done ? j.bits : j.bits.slice(0, used), shots: j.bits.length, used, revealed: done ? j.bits.length : used, withheld: done ? 0 : j.bits.length - used, sha256: commitOf(j) };
  };
  const jobs = () => state.order.map((id) => { const j = loadJob(id); return { jobId: id, backend: j.backend, source: j.source, shots: j.bits.length, finished: j.finished, used: state.cursor[id], retired: state.exhausted.includes(id), sha256: commitOf(j) }; });

  scan();
  return { flip, draw, status, maybeRefill, job, jobs };
}
