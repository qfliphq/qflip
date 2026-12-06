// $QFLIP holder index: replays ERC-20 Transfer events of the token from its launch block and keeps balances.
// Holder draws use wallets only (addresses with no contract code), so the Pons curve, pools and other
// contracts never enter a draw. Every wallet with a balance above the minimum is one entry.
import fs from "node:fs";
import path from "node:path";
import { parseAbiItem } from "viem";

const TRANSFER = parseAbiItem("event Transfer(address indexed from, address indexed to, uint256 value)");
const ZERO = "0x0000000000000000000000000000000000000000";

export function createHolders({ pub, dataDir, token, startBlock, log = console.log }) {
  const file = path.join(dataDir, "holders.json");
  let st = { token: null, lastBlock: null, balances: {}, isContract: {} };
  try { st = { ...st, ...JSON.parse(fs.readFileSync(file, "utf8")) }; } catch {}
  if (st.token !== token) st = { token, lastBlock: null, balances: {}, isContract: {} };
  let dirty = false, error = null, at = null;
  const save = () => { if (!dirty) return; fs.writeFileSync(file + ".tmp", JSON.stringify(st)); fs.renameSync(file + ".tmp", file); dirty = false; };

  async function sync() {
    if (!token) return;
    try {
      const head = await pub.getBlockNumber();
      let from = st.lastBlock != null ? BigInt(st.lastBlock) + 1n : BigInt(startBlock ?? head);
      while (from <= head) {
        const to = from + 9999n < head ? from + 9999n : head;
        const logs = await pub.getLogs({ address: token, event: TRANSFER, fromBlock: from, toBlock: to });
        for (const l of logs) {
          const f = l.args.from.toLowerCase(), t = l.args.to.toLowerCase(), v = l.args.value;
          if (f !== ZERO) st.balances[f] = (BigInt(st.balances[f] ?? 0) - v).toString();
          st.balances[t] = (BigInt(st.balances[t] ?? 0) + v).toString();
        }
        st.lastBlock = Number(to); dirty = true;
        from = to + 1n;
      }
      // classify new holders once (wallet vs contract)
      const unknown = Object.keys(st.balances).filter((a) => !(a in st.isContract) && BigInt(st.balances[a]) > 0n);
      for (const a of unknown.slice(0, 200)) {
        const code = await pub.getCode({ address: a }).catch(() => null);
        if (code === null) continue;
        st.isContract[a] = !!code && code !== "0x";
        dirty = true;
      }
      error = null; at = new Date().toISOString();
      save();
    } catch (e) { error = e.shortMessage || e.message; }
  }

  /** wallets holding more than `min` (raw units), sorted by address: the exact entry list of a holder draw */
  function wallets(min = 0n) {
    return Object.entries(st.balances)
      .filter(([a, b]) => BigInt(b) > min && st.isContract[a] === false && a !== ZERO && a !== "0x000000000000000000000000000000000000dead")
      .map(([a]) => a)
      .sort();
  }

  const pending = () => Object.keys(st.balances).filter((a) => BigInt(st.balances[a]) > 0n && !(a in st.isContract)).length;
  const status = () => ({ token, lastBlock: st.lastBlock, wallets: token ? wallets().length : 0, unclassified: token ? pending() : 0, updatedAt: at, error: error ? "rpc error, retrying" : null });
  return { sync, wallets, status, lastBlock: () => st.lastBlock, pending };
}
