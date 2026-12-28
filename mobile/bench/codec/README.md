# Mobile codec benchmark

Keep JSON and base64 on the wire for now. Protobuf decoded the 80 events faster but took longer to encode and saved only 1.2% in size. For the next transfer experiment, try raw bytes with a JSON header. That saved 25% over base64 and cost only 58 bytes more than Protobuf.

Run `npm ci` then `node run.js` here. Only this benchmark depends on protobufjs. Results below are from Node 25.2.1 on Windows x64.

| Case | Bytes | Encode (µs) | Decode (µs) |
|---|---:|---:|---:|
| events-1/json | 131 | 1.18 | 1.72 |
| events-1/proto | 95 | 1.58 | 0.96 |
| events-80/json | 212641 | 1085.93 | 534.97 |
| events-80/proto | 210077 | 1545.01 | 114.25 |
| part/base64 | 1398253 | 5152.66 | 4030.72 |
| part/binary | 1048716 | 457.58 | 3.13 |
| part/proto | 1048658 | 1168.21 | 8.68 |

The [mobile benchmark](../run.js) supplies the event shape. Each update adds 64 ASCII characters to the full answer. We send one update or a batch of 80. The second 1 MiB [upload.part](../../app.js) chunk cycles through all byte values. The binary variant separates the JSON header from the bytes with a newline.

Each figure is the median time per message across nine rounds after one warm-up round. Each round runs 10,000 single events, 25 batches or 10 chunks. The script compares every decoded field and byte with the input before timing and checks the last result of each round. JSON includes UTF-8 conversion. Both binary decoders can return views into the frame, so the timings exclude copying the payload into independent storage.

These local timings exclude transport, encryption, compression and input validation. The schemas cover only these examples. Before changing the protocol, repeat the comparison on Android, the PWA and the Rust gateway. Verify feature parity and fallback to the previous version. Authenticate metadata and payload together, bound frame and header sizes before parsing and enforce chunk length and offset checks. Leave compression off pending security review.
