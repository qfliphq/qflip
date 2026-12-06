# Qflip

Heads or tails and fair draws, decided by bits measured on a real IBM quantum computer. Every result is recorded on Robinhood Chain with the IBM job ID it came from.

Live: https://qflip.xyz · Proof: https://qflip.xyz/proof

## How a result is made

1. **Bits.** The server runs one IBM Quantum job: a single qubit in superposition (Hadamard), measured 4096 times (`server/quantum/fetch_bits.py`, Qiskit Runtime SamplerV2). The 4096 measured bits are stored with the job ID, backend and timestamps, and published at `/api/job/<id>` with the SHA-256 of the full bitstream. Bits not yet used are withheld until the job is retired, so no one can read a future result; once revealed, the full bitstream must hash to the published SHA-256.
2. **Order.** Bits are used strictly in order. Each offset is used once, never skipped.
3. **Request.** A flip or draw first sends `request(listHash, kind)` to the `QflipLedger` contract. For a draw, `listHash = keccak256(entries joined with "\n")`, so the list is fixed on-chain before any bit is read.
4. **Result.** The keeper reads the next bits and calls `fulfill(id, result, jobId, backend, bitOffset)`.
   - Flip: 1 bit. `0` = heads, `1` = tails.
   - Draw among `n` entries: `k = ceil(log2 n)` bits read big-endian; values `>= n` are rejected and the next `k` bits are read.
   - Holder draw: the entry list is every wallet holding $QFLIP at the snapshot block (addresses with contract code, the zero address and `0x…dead` are left out), sorted by address. The snapshot block and rule are published with the list.

## Check any result yourself

Open `/proof?id=<id>`. The page reads the `Fulfilled` event straight from Robinhood Chain, downloads the job bits and the list, and recomputes the result in your browser (`web/src/lib/verify.ts`). You can do the same with any RPC and the `/api/job` and `/api/list` data.

## Contract

`QflipLedger` on Robinhood Chain mainnet (4663): `0xd3ef3d7c5ca20bb8817fc659fe83eb9afec76f6a`, source verified on Sourcify. It holds no funds and has no payable function. Tests: `cd contracts && forge test`.

## Layout

- `contracts/`: QflipLedger + Foundry tests (install forge-std into `contracts/lib`)
- `server/`: one Node process: HTTP API, keeper, chain indexer, bit pool, holder index (`npm i && node src/api.mjs`, settings from environment variables)
- `server/quantum/`: IBM Quantum job runner (Python, qiskit-ibm-runtime)
- `bot/`: Telegram agent for t.me/qflipHQ (`/flip`, `/draw`; calls the same API)
- `web/`: Astro site (`npm i && npm run dev`, proxies `/api` to the server)

## License

MIT
