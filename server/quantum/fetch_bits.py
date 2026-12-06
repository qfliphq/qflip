#!/usr/bin/env python3
"""Fetch a fresh batch of quantum random bits for Qflip and save it as a public job file.

Source "ibm": a 1-qubit circuit (Hadamard, then measure) run on a real IBM Quantum backend with
SamplerV2. Every shot gives one bit; the bits are kept in shot order exactly as IBM returns them.

Credentials come only from the environment (EnvironmentFile=/etc/qflip/ibm.env, filled in by hand):
  IBM_TOKEN     IBM Cloud API key
  IBM_INSTANCE  instance CRN (open plan)
Optional: IBM_BACKEND (default: least busy real backend), SHOTS (default 4096).

Output: <DATA_DIR>/jobs/<job_id>.json  {source, job_id, backend, shots, created, finished, bits, circuit}
Prints the job file path on success. Exit code != 0 on failure.
"""
import json
import os
import sys
import time
from datetime import datetime, timezone

DATA_DIR = os.environ.get("DATA_DIR", "/opt/qflip/data")
SHOTS = int(os.environ.get("SHOTS", "4096"))

CIRCUIT_QASM = 'OPENQASM 3.0; include "stdgates.inc"; bit[1] c; qubit[1] q; h q[0]; c[0] = measure q[0];'


def iso(t):
    if t is None:
        return None
    if isinstance(t, str):
        return t
    return t.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")


def fetch_ibm():
    from qiskit import QuantumCircuit
    from qiskit.transpiler.preset_passmanagers import generate_preset_pass_manager
    from qiskit_ibm_runtime import QiskitRuntimeService, SamplerV2

    token = os.environ.get("IBM_TOKEN", "").strip()
    instance = os.environ.get("IBM_INSTANCE", "").strip()
    if not token:
        sys.exit("IBM_TOKEN missing")
    service = QiskitRuntimeService(channel="ibm_quantum_platform", token=token, instance=instance or None)
    name = os.environ.get("IBM_BACKEND", "").strip()
    backend = service.backend(name) if name else service.least_busy(operational=True, simulator=False)

    qc = QuantumCircuit(1, 1)
    qc.h(0)
    qc.measure(0, 0)
    isa = generate_preset_pass_manager(backend=backend, optimization_level=1).run(qc)

    sampler = SamplerV2(mode=backend)
    job = sampler.run([isa], shots=SHOTS)
    job_id = job.job_id()
    print(f"submitted {job_id} on {backend.name}", file=sys.stderr, flush=True)
    result = job.result()  # waits for the queue
    bits = "".join(result[0].data.c.get_bitstrings())
    metrics = {}
    try:
        metrics = job.metrics() or {}
    except Exception:
        pass
    ts = metrics.get("timestamps", {}) if isinstance(metrics, dict) else {}
    return {
        "source": "ibm",
        "job_id": job_id,
        "backend": backend.name,
        "shots": len(bits),
        "created": iso(ts.get("created")) or iso(job.creation_date),
        "finished": iso(ts.get("finished")) or datetime.now(timezone.utc).isoformat().replace("+00:00", "Z"),
        "circuit": CIRCUIT_QASM,
        "bits": bits,
    }


def main():
    source = (sys.argv[1] if len(sys.argv) > 1 else "ibm").lower()
    if source != "ibm":
        sys.exit("only 'ibm' is implemented; a public QRNG fallback is added only if IBM is unavailable")
    rec = fetch_ibm()
    if len(rec["bits"]) < 64 or set(rec["bits"]) - {"0", "1"}:
        sys.exit("bad bitstream")
    os.makedirs(os.path.join(DATA_DIR, "jobs"), exist_ok=True)
    path = os.path.join(DATA_DIR, "jobs", f"{rec['job_id']}.json")
    tmp = path + ".tmp"
    with open(tmp, "w") as f:
        json.dump(rec, f)
    os.replace(tmp, path)
    ones = rec["bits"].count("1")
    print(f"saved {path} shots={rec['shots']} ones={ones} backend={rec['backend']}", file=sys.stderr)
    print(path)


if __name__ == "__main__":
    t0 = time.time()
    main()
    print(f"took {time.time() - t0:.0f}s", file=sys.stderr)
