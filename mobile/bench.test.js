import test from "node:test";
import assert from "node:assert/strict";
import { percentiles } from "./bench/summary.js";

test("nearest ranks preserve outliers and fractional measurements",()=>{
  assert.deepEqual(percentiles([100, ...Array(9).fill(2), ...Array(10).fill(0.5)]),
    {p50:0.5,p95:2,p99:100});
});

import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

test("the loopback benchmark delivers one command, a complete stream and a file across reconnects",()=>{
  const script=fileURLToPath(new URL("./bench/run.js",import.meta.url));
  const report=JSON.parse(execFileSync(process.execPath,[script,"2","0","--codec"],{timeout:15000}));
  assert.equal(report.samples.length,2);
  for (const sample of report.samples) {
    assert.equal(sample.starts,1);
    assert.ok(sample.sealedBytes>sample.partBytes && sample.partBytes>sample.fileBytes);
    assert.ok(sample.probeBytes>0 && sample.probeBytes<100);
    assert.equal(sample.chunks,8);
    assert.equal(sample.fileBytes,1048576);
    assert.equal(sample.anchor,"m-u60");
    assert.ok(sample.upBytes>sample.fileBytes && sample.downBytes>0);
    for (const key of ["coldMs","cacheMs","connectMs","syncMs","resumeMs","switchMs",
      "historyMs","localMs","serverMs","firstMs","streamMs","fileMs","cpuMs","rssBytes","partEncodeMs","sealMs","openMs","partRoundTripMs","liveResumeMs"])
      assert.ok(sample[key]>=0 && report.summary[key].p95>=sample[key],key);
  }
});
