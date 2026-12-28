# Mobile baseline

English · [Русский](mobile-baseline.ru.md)

```sh
npm ci --ignore-scripts --prefix mobile
node --test mobile/*.test.js
node mobile/bench/run.js 30 20 > baseline.json
```

The arguments set the run count and the delay in milliseconds before each outgoing phone WebSocket message. Use 0 for a local control. The timer adds no delay to HTTP or incoming frames and does not model bandwidth, jitter or loss. Keep the same host, load and profile for comparisons.

## Loopback, 2026-12-28

[Raw samples](../mobile/bench/loopback.json) from Kit 0.24.2 (25597fc), Node 25.2.1, Windows x64 10.0.26300, Ryzen 7 5700X3D. A single process runs a simulated phone, Kit's Node hub, TCP uplink, connector, bridge and a test engine. Each run creates fresh loopback sockets. A temporary directory holds synthetic data. No paired devices, live agents, TLS, SSH or remote VPS participate.

All 30 runs count, including the first. Compare p95 by nearest rank (29th sorted observation). Here p99 is the maximum. All 30 delivered eight ordered updates, preserved the reading position, started the test command once and passed byte comparison.

| Field | p50 | p95 | p99 |
| --- | ---: | ---: | ---: |
| coldMs | 68.78 | 130.25 | 147.92 |
| cacheMs | 1.34 | 32.77 | 35.02 |
| connectMs | 37.60 | 71.13 | 79.81 |
| syncMs | 66.26 | 127.76 | 145.42 |
| resumeMs | 64.41 | 134.44 | 146.54 |
| switchMs | 61.84 | 108.20 | 158.13 |
| historyMs | 31.43 | 45.91 | 55.94 |
| localMs | 0.07 | 0.23 | 0.23 |
| serverMs | 1.21 | 2.85 | 9.45 |
| firstMs | 45.31 | 69.20 | 71.60 |
| streamMs | 154.30 | 278.45 | 416.00 |
| fileMs | 102.61 | 239.93 | 251.94 |
| cpuMs | 79 | 187 | 203 |
| rssBytes | 94298112 | 120786944 | 125796352 |
| upBytes | 1398573 | 1398573 | 1398573 |
| downBytes | 149110 | 149110 | 149110 |

- coldMs starts at the HTML request and ends with the first layout of 120 recent messages. connectMs and syncMs both start at socket creation and end at the thread list and that layout respectively. These intervals overlap.
- historyMs fetches 120 of 200 messages (256 ASCII bytes of text each) around u60 and joins them to the live tail. Since Kit 0.21.0 readers can stay in history during streaming. Check u60 plus seven pixels after restoring and after each update.
- After a clean disconnect and 100 ms away, cacheMs covers reading JSON and computing the PWA viewport. resumeMs includes that work and a fresh sync. switchMs measures forced socket loss to fresh sync. The harness skips OS suspension, network discovery, app startup and screen painting.
- localMs ends at queue layout for “run shop”. serverMs covers the loopback round trip from sending that command after the delay to parsing the acknowledgement, including the client. firstMs and streamMs start before queueing and end at the first and last updates (64 bytes added every 10 ms). The test agent counts every invocation, without deduplication. fileMs covers encoding, sending one 1 MiB part, saving it, comparing bytes and acknowledging a separate attachment message.
- CPU time covers all roles during the scenario. RSS is sampled at the end. Traffic counts phone WebSocket payloads and the HTML body, excluding headers.

## Physical run still required

On an isolated test account follow [mobile setup](mobile.md). Record the phone model, OS, refresh rate, browser, Kit and relay revisions, VPS region, desktop hardware and power mode. Use a dedicated test router. For the normal profile target 20 ms RTT per leg, 50 Mbit/s symmetric, no added loss. Verify each leg before testing. Repeat separately with 300 ms total RTT and 5% packet loss.

Repeat 30 times per profile using the same synthetic chat and file. Record a browser performance trace and screen capture. Force-stop and reopen the paired client, open history, background it for 30 s, return, switch Wi-Fi to cellular, send and attach. Record first visible cached text, connection, last missing event, local echo and first and last reply frames separately. Verify reading position and “New messages”. Measure relay handling with its own monotonic clock and collect per-process CPU, RSS and interface byte deltas. Count agent starts on the computer. Report failures alongside nearest-rank percentiles. Compare visible p95 against [#3](https://github.com/verf1x/herdr-kit/issues/3) only on the normal physical profile.

## Wake probe and Base64, 2026-12-28

Repeat with the host and profile above. For the last two commands use Node 25.2.1 to compare the fallback with native Base64.

```sh
node mobile/bench/run.js 30 20
node mobile/bench/run.js 30 20 --codec --legacy-base64
node mobile/bench/run.js 30 20 --codec
```

[Repeat](../mobile/bench/resume.json) versus stage 1, p95 in ms. Cold start 74.45 vs 130.25, reconnect 66.78 vs 134.44, switch 64.34 vs 108.20, history 32.12 vs 45.91, stream 158.59 vs 278.45, file 101.23 vs 239.93. All 30 runs passed. The original traffic totals were identical. CPU stayed at 187 ms and RSS reached 117,846,016 bytes. None of the original p95 values increased in this sample. Host load varies, so these differences alone do not measure the effect of the PWA change.

A separate probe on the live socket took 28.68 ms including the outbound delay and exchanged 52 bytes, outside those totals. The 1 MiB part occupied 1,398,213 bytes as JSON. Base64 and JSON encoding took 2.40 ms and the round trip from send to acknowledgement took 36.96 ms, excluding the delay.

The optional codec pass seals and opens that same JSON locally after each run. Its allocations affect subsequent RSS samples. The v2 payload stayed at 1,864,308 bytes. Sealing fell from 81.62 to 5.40 ms and opening from 8.27 to 3.63 ms ([fallback](../mobile/bench/before.json), [native](../mobile/bench/after.json)). The [mobile client tests](https://github.com/verf1x/herdr-kit-mobile) simulate sleep and network changes in Chromium. Physical tests remain outstanding.

## Gateway comparison, 2026-12-29

On the same Windows host we ran the v2 desktop with its Node worker, then the Rust gateway from #7 (3fa17de). The Node worker runs the same JavaScript in both comparisons. Its launcher was a debug build. We repeated the run with an optimized Rust gateway because debug builds spent much longer on large files.

```sh
HERDR_KIT_TEST_LEGACY=/path/to/v2/herdr-kitd \
HERDR_KIT_TEST_BINARY=/path/to/rust/herdr-kitd \
node --test mobile/gateway.test.js
```

The test pairs once, changes gateways in a temporary home and opens a new chat before any list update. It uses the real v2 relay and encryption. A loopback socket replaces SSH and a test engine answers chat requests. No agent runs. Each column gives p50 / p95 in milliseconds over 30 cycles on one connection per gateway, including the first cycle. No network delay is added.

| Operation | Node (1) | Rust debug | Node (2) | Rust release |
| --- | ---: | ---: | ---: | ---: |
| Denied files.read | 1.12 / 1.79 | 1.17 / 1.41 | 1.13 / 1.58 | 0.86 / 1.01 |
| History | 4.59 / 7.01 | 18.99 / 22.88 | 4.36 / 5.63 | 2.20 / 4.57 |
| First update | 20.52 / 26.00 | 19.07 / 27.34 | 19.11 / 25.71 | 19.09 / 24.71 |
| Eighth update | 129.27 / 135.07 | 127.52 / 136.50 | 127.49 / 133.69 | 128.53 / 134.92 |
| Attachment | 41.57 / 64.78 | 618.47 / 664.07 | 36.43 / 42.95 | 41.09 / 51.58 |

The phone measures history through decoding 120 messages of 256 bytes each. Both update timers start at send. The test engine adds 64 bytes every 10 ms and the phone checks all eight updates in order. Attachment time includes Base64 encoding, sending one 1 MiB part, saving it, comparing all bytes at the engine and receiving the reply to `upload.send`. These numbers exclude rendering and the later SQLite changes.
