import { readFileSync } from "node:fs";
import { request } from "./bridge.js";
import test from "node:test";
import assert from "node:assert/strict";
import { receiptAction } from "./sync-state.js";
test("only a known missing command with a live payload can be retried",()=>{
  for (const [status,state,expected] of [
    ["missing",{},"retry"],["missing",{unknown:true},"hold"],
    ["missing",{restored:true},"error"],["unknown",{},"hold"],
    ["accepted",{unknown:true},"accepted"],["error",{},"error"],[undefined,{},"hold"]
  ]) assert.equal(receiptAction(status,state),expected);
});

test("the previous gateway accepts both send envelopes without forwarding metadata",()=>{
  const examples=JSON.parse(readFileSync(new URL("./protocol-examples.json",import.meta.url)));
  for (const {hello,send,engine} of examples) {
    const chats=new Map(hello.data.map(c=>[c.id,c]));
    assert.deepEqual(request(send,chats),engine);
  }
});
