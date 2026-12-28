import assert from "node:assert/strict";
import protobuf from "protobufjs";
import { partBytes } from "../../limits.js";

const { root } = protobuf.parse(`
  syntax = "proto3";
  message Text { string id = 1; string kind = 2; string text = 3; }
  message Event { string ev = 1; Text data = 2; }
  message Batch { repeated Event events = 1; }
  message Part {
    uint64 id = 1; string op = 2; string chat = 3; string name = 4;
    string token = 5; uint64 size = 6; uint64 offset = 7; bytes data = 8;
  }
`);

function proto(name) {
  const type = root.lookupType(name);
  return {
    encode: value => type.encode(value).finish(),
    decode: bytes => type.toObject(type.decode(bytes), { longs: Number }),
  };
}

const json = {
  encode: value => Buffer.from(JSON.stringify(value)),
  decode: bytes => JSON.parse(bytes.toString("utf8")),
};

const base64 = {
  encode: value => json.encode({ ...value, data: value.data.toString("base64") }),
  decode(bytes) {
    const value = json.decode(bytes);
    value.data = Buffer.from(value.data, "base64");
    return value;
  },
};

// One frame with a UTF-8 header, a newline and the raw payload.
const binary = {
  encode: ({ data, ...header }) => Buffer.concat([json.encode(header), Buffer.from("\n"), data]),
  decode(bytes) {
    const end = bytes.indexOf(10);
    return { ...json.decode(bytes.subarray(0, end)), data: bytes.subarray(end + 1) };
  },
};

function measure(run, count, expected) {
  const samples = [];
  for (let round = 0; round < 10; round++) {
    const start = performance.now();
    let result;
    for (let i = 0; i < count; i++) result = run();
    const us = (performance.now() - start) * 1000 / count;
    assert.deepStrictEqual(result, expected);
    if (round) samples.push(us);
  }
  return samples.sort((a, b) => a - b)[4].toFixed(2);
}

function bench(label, value, codec, count) {
  const bytes = codec.encode(value);
  assert.deepStrictEqual(codec.decode(bytes), value);
  const encode = measure(() => codec.encode(value), count, bytes);
  const decode = measure(() => codec.decode(bytes), count, value);
  console.log(label, bytes.length, encode, decode);
}

console.log(process.version, process.platform, process.arch);
console.log("case bytes encode_us decode_us");
const batch = proto("Batch");
for (const n of [1, 80]) {
  const events = Array.from({ length: n }, (_, i) => ({
    ev: "chat:shop", data: { id: "answer", kind: "text", text: "x".repeat((i + 1) * 64) },
  }));
  const count = n === 1 ? 10000 : 25;
  bench(`events-${n}/json`, events, json, count);
  bench(`events-${n}/proto`, events, {
    encode: events => batch.encode({ events }),
    decode: bytes => batch.decode(bytes).events,
  }, count);
}

const part = {
  id: 45, op: "upload.part", chat: "shop", name: "shop.png",
  token: "11111111-2222-4333-8444-555555555555", size: 2 * partBytes, offset: partBytes,
  data: Buffer.alloc(partBytes),
};
for (let i = 0; i < part.data.length; i++) part.data[i] = i & 255;
bench("part/base64", part, base64, 10);
bench("part/binary", part, binary, 10);
bench("part/proto", part, proto("Part"), 10);
