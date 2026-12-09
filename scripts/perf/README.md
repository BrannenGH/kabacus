<!--
SPDX-FileCopyrightText: 2026 Brannen Hall <brannen@hallb.me>

SPDX-License-Identifier: CC-BY-SA-4.0
-->

# Load testing kabacus-server

A [k6](https://k6.io) load test: an open-model mix of the main reads at
`RATE` requests a second, and `WRITE_RATE` added transactions a second
that carry the head from `/version` in `If-Match`. Its thresholds fail the
run when p95 latency or the error rate is too high.

Run it against scratch books only:

```sh
dir=$(mktemp -d)
kabacus-cli new "$dir/books.kabacus"
kabacus-server --config scripts/perf/server.toml \
  --database "$dir/books.kabacus" --socket "$dir/s.sock" &
node scripts/perf/bridge.js "$dir/s.sock" 18080 &
scripts/perf/seed.py http://127.0.0.1:18080 5000
k6 run -e RATE=200 -e WRITE_RATE=4 -e DURATION=30s scripts/perf/load.js
```

Use a release build of the server. Seeding writes; copy the seeded file
before a run to start each run from the same books. Add
`--out json=points.json` to break the latencies down by endpoint (the
`name` tag).
