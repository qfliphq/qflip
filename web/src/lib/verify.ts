// Independent re-check of a result, done in the visitor's browser:
//  1. read the Fulfilled event straight from a public Robinhood Chain RPC (not from the Qflip API)
//  2. download the job's public bitstream and recompute the result from the bit offset
//  3. for draws, re-hash the published list and compare with the on-chain listHash
import { keccak_256 } from '@noble/hashes/sha3.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';

const RPC = 'https://robinhood-rpc.publicnode.com';
const FULFILLED = '0x' + bytesToHex(keccak_256(utf8ToBytes('Fulfilled(uint256,uint256,bytes32,bytes32,uint64)')));
const REQUESTED = '0x' + bytesToHex(keccak_256(utf8ToBytes('Requested(uint256,address,bytes32,uint8)')));

async function rpc(method: string, params: unknown[]) {
  const r = await fetch(RPC, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }) });
  const j = await r.json();
  if (j.error) throw new Error(j.error.message);
  return j.result;
}
const word = (data: string, i: number) => data.slice(2 + i * 64, 2 + (i + 1) * 64);
const ascii = (hex: string) => { let s = ''; for (let i = 0; i < hex.length; i += 2) { const c = parseInt(hex.slice(i, i + 2), 16); if (!c) break; s += String.fromCharCode(c); } return s; };

export type Check = { label: string; ok: boolean | null; detail: string };

export function derive(bits: string, kind: 'flip' | 'draw', offset: number, n: number) {
  if (kind === 'flip') return { value: Number(bits[offset]), used: 1 };
  if (n === 1) return { value: 0, used: 0 };
  const k = Math.ceil(Math.log2(n));
  let o = offset;
  while (o + k <= bits.length) { const v = parseInt(bits.slice(o, o + k), 2); o += k; if (v < n) return { value: v, used: o - offset }; }
  return { value: -1, used: o - offset };
}

export async function verifyResult(id: number, ledger: string): Promise<Check[]> {
  const out: Check[] = [];
  const res = await fetch(`/api/result/${id}`).then((r) => r.json());
  if (!res.fulfillTx) return [{ label: 'Result exists', ok: false, detail: 'No fulfilled result with this number yet.' }];
  // 1. chain
  const rc = await rpc('eth_getTransactionReceipt', [res.fulfillTx]);
  const log = rc?.logs?.find((l: any) => l.address.toLowerCase() === ledger.toLowerCase() && l.topics[0] === FULFILLED && BigInt(l.topics[1]) === BigInt(id));
  if (!log) { out.push({ label: 'Fulfilled event on Robinhood Chain', ok: false, detail: 'Not found in the transaction receipt.' }); return out; }
  const chain = { result: Number(BigInt('0x' + word(log.data, 0))), jobId: ascii(word(log.data, 1)), backend: ascii(word(log.data, 2)), offset: Number(BigInt('0x' + word(log.data, 3))) };
  out.push({ label: 'Fulfilled event on Robinhood Chain', ok: true, detail: `result ${chain.result}, job ${chain.jobId}, backend ${chain.backend}, bit offset ${chain.offset}, block ${parseInt(rc.blockNumber, 16)}` });
  // request order: the request tx must be mined before the fulfill tx
  if (res.requestTx) {
    const rq = await rpc('eth_getTransactionReceipt', [res.requestTx]);
    const rl = rq?.logs?.find((l: any) => l.topics[0] === REQUESTED && BigInt(l.topics[1]) === BigInt(id));
    const before = rq && parseInt(rq.blockNumber, 16) <= parseInt(rc.blockNumber, 16);
    out.push({ label: 'Request was on-chain before the result', ok: !!rl && before, detail: rl ? `request in block ${parseInt(rq.blockNumber, 16)}` : 'request event not found' });
    if (res.kind === 'draw' && rl) {
      const onchainHash = '0x' + word(rl.data, 0);
      const list = await fetch(`/api/list/${onchainHash}`).then((r) => (r.ok ? r.json() : null));
      if (list) {
        const h = '0x' + bytesToHex(keccak_256(utf8ToBytes(list.entries.join('\n'))));
        out.push({ label: 'Published list matches the on-chain hash', ok: h === onchainHash, detail: `${list.entries.length} entries, keccak256 ${h.slice(0, 14)}…` });
        if (list.meta?.source === 'qflip-holders') out.push({ label: 'List source: $QFLIP holder snapshot', ok: null, detail: `token ${String(list.meta.token).slice(0, 10)}… at block ${list.meta.snapshotBlock}; ${list.meta.rule}` });
        res.entries = list.entries.length;
        res._list = list.entries;
      } else out.push({ label: 'Published list matches the on-chain hash', ok: false, detail: 'list not published' });
    }
  }
  // 2. bits
  const job = await fetch(`/api/job/${encodeURIComponent(chain.jobId)}`).then((r) => (r.ok ? r.json() : null));
  if (!job) { out.push({ label: 'Job bitstream', ok: false, detail: 'job data not found' }); return out; }
  const d = derive(job.bits, res.kind, chain.offset, res.entries ?? 1);
  out.push({ label: 'Result recomputed from the job bits', ok: d.value === chain.result, detail: res.kind === 'flip' ? `bit #${chain.offset} of ${job.job_id} is ${d.value} (${d.value === 0 ? 'heads' : 'tails'})` : `bits #${chain.offset}..#${chain.offset + d.used - 1} give index ${d.value}${res._list ? ` (${res._list[d.value]})` : ''}` });
  out.push({ label: 'Job source', ok: null, detail: `${job.source === 'ibm' ? 'IBM Quantum' : job.source}, backend ${job.backend}, ${job.shots} shots, finished ${job.finished}` });
  return out;
}
