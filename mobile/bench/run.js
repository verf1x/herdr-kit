import { deviceKeys, publicText, nonce, sessionKeys } from "../secure.js";
import { get } from "node:http";
import assert from "node:assert/strict";
import { once, on } from "node:events";
import { connect } from "node:net";
import { tmpdir, release, cpus } from "node:os";
import { join } from "node:path";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { setTimeout as sleep } from "node:timers/promises";
import { WebSocket, WebSocketServer } from "ws";
import { hub } from "../hub.js";
import { attach } from "../computer.js";
import { createBridge } from "../server.js";
import { timeline, layout, anchor, position, advance, viewport } from "../timeline.js";
import { percentiles } from "./summary.js";

// Simulate browsers without native Base64 in this process only.
if (process.argv.includes("--legacy-base64")) {
  delete Uint8Array.prototype.toBase64;
  delete Uint8Array.fromBase64;
}

const runs=Number(process.argv[2]??30), delay=Number(process.argv[3]??20);
assert(Number.isInteger(runs) && runs>0 && runs<=1000);
assert(Number.isInteger(delay) && delay>=0 && delay<=1000);
const host="127.0.0.1", origin="https://shop.example";
const state={id:"shop",agent:"example",open:1};
const items=Array.from({length:200},(_,i)=>({id:"u"+i,kind:"user",text:"x".repeat(256)}));
const file=Buffer.alloc(1048576,65);
const plan=rows=>layout(timeline(rows,[],new Set()),new Map());
const now=()=>performance.now();
const dir=mkdtempSync(join(tmpdir(),"kit-baseline-"));
process.env.HERDR_KIT_STATE=dir;
const cache=join(dir,"shop.json");
const cleanup=[];
async function listen(server) {
  server.listen(0,host);
  cleanup.push(()=>server.close());
  await once(server,"listening");
  return server.address().port;
}

async function sample() {
  const result={starts:0,chunks:0,upBytes:0,downBytes:0};
  const {site,uplink}=hub(origin);
  const web=await listen(site), ssh=await listen(uplink);
  const engine=new WebSocketServer({host,port:0});
  cleanup.push(()=>engine.close());
  await once(engine,"listening");
  engine.on("connection",ws=>ws.on("message",async raw=>{
    const m=JSON.parse(raw);
    const reply=data=>ws.send(JSON.stringify([{id:m.id,ok:true,data}]));
    if (m.topic==="chats") reply([state]);
    if (m.op==="chat.open") reply({items:items.slice(80)});
    if (m.op==="chat.history") {
      reply({around:m.around,older:20,newer:60,items:items.slice(20,140)});
    }
    if (m.op!=="chat.send") return;
    if (m.files) {
      const received=readFileSync(m.files[0]);
      rmSync(m.files[0]);
      assert(received.equals(file));
      return reply(received.length);
    }
    assert.equal(m.text,"run shop");
    result.starts++;
    reply("accepted");

    for (let i=1;i<=8;i++) {
      await sleep(10);
      ws.send(JSON.stringify([{ev:"chat:shop",data:{id:"answer",kind:"text",text:"x".repeat(i*64)}}]));
    }
  }));
  const port=await listen(createBridge(origin,Buffer.from("shop"),()=>({
    port:engine.address().port,token:"test"
  }),()=>()=>{}));
  const socket=connect(ssh,host);
  cleanup.push(()=>socket.destroy());
  await once(socket,"connect");
  socket.on("close",attach(socket,socket,()=>socket.destroy(),{key:"shop",origin,port,name:"shop"}));

  let phone, frames, sentAt, id=0;
  async function send(text) {
    result.upBytes+=Buffer.byteLength(text);
    if (delay) await sleep(delay);
    sentAt=now();
    phone.send(text);
  }
  async function receive() {
    const {value:[raw]}=await frames.next();
    result.downBytes+=raw.length;
    const [frame]=JSON.parse(raw);
    assert.notEqual(frame.ok,false);
    return frame;
  }
  let part;
  async function call(op,fields={}) {
    const text=JSON.stringify({id:++id,op,chat:"shop",...fields});
    if (op==="upload.part") {
      part=text;
      result.partEncodeMs=now()-start;
      result.partBytes=Buffer.byteLength(text);
    }
    await send(text);
    const frame=await receive();
    if (op==="upload.part") result.partRoundTripMs=now()-sentAt;
    if (op==="chat.send") result.serverMs=now()-sentAt;
    assert.equal(frame.id,id);
    return frame.data;
  }
  async function sync() {
    const start=now();
    phone=new WebSocket("ws://"+host+":"+web+"/socket",{origin,headers:{Host:"shop.example"}});
    const client=phone;
    cleanup.push(()=>client.terminate());
    frames=on(phone,"message",{signal:AbortSignal.timeout(10000),close:["close"]});
    await once(phone,"open");
    await send("shop");
    assert.equal((await receive()).data[0].id,"shop");
    result.connectMs??=now()-start;
    const snapshot=await call("chat.open",{limit:120});
    assert.equal(snapshot.items.at(-1).id,"u199");
    plan(snapshot.items);
    result.syncMs??=now()-start;
    return new Map(snapshot.items.map(row=>[row.id,row]));
  }

  const cpu=process.cpuUsage();
  let start=now();
  const [response]=await once(get({host,port:web,headers:{Host:"shop.example"},agent:false}),"response");
  assert.equal(response.statusCode,200);
  for await (const chunk of response) result.downBytes+=chunk.length;
  const live=await sync();
  result.coldMs=now()-start;
  start=now();
  const page=await call("chat.history",{around:"u60",limit:120});
  const rows=[...advance(live,null,page).items.values()];
  const history=plan(rows);
  const mark=anchor(history,history.offsets[history.byId.get("m-u60")]+7);
  result.historyMs=now()-start;
  writeFileSync(cache,JSON.stringify({rows,mark}));
  phone.close();
  await once(phone,"close");
  await sleep(100);
  start=now();
  const saved=JSON.parse(readFileSync(cache));
  const restored=plan(saved.rows);
  const top=position(restored,saved.mark,0);
  viewport(restored,top,800);
  assert.deepEqual(anchor(restored,top),mark);
  result.anchor=mark.key;
  result.cacheMs=now()-start;
  await sync();
  result.resumeMs=now()-start;
  start=now();
  phone.terminate();
  await sync();
  result.switchMs=now()-start;

  start=now();
  const pending={text:"run shop"};
  assert.equal(layout(timeline(rows,[pending],new Set()),new Map()).rows.at(-1).queued,pending.text);
  result.localMs=now()-start;
  assert.equal(await call("chat.send",pending),"accepted");
  for (let i=1;i<=8;i++) {
    const frame=await receive();
    assert.equal(frame.data.text,"x".repeat(i*64));
    result.firstMs??=now()-start;
    result.chunks++;
    const updated=plan([...rows,frame.data]);
    assert.deepEqual(anchor(updated,top),mark);
  }
  result.streamMs=now()-start;
  start=now();
  const offset=await call("upload.part",{offset:0,size:file.length,name:"shop.txt",
    token:"one",data:file.toString("base64")});
  assert.equal(offset,file.length);
  result.fileBytes=await call("upload.send",{token:"one",text:"file"});
  result.fileMs=now()-start;
  assert.equal(result.starts,1);
  const {user,system}=process.cpuUsage(cpu);
  result.cpuMs=(user+system)/1000;
  result.rssBytes=process.memoryUsage().rss;
  // Measure the warm path separately to keep the original counters comparable.
  const up=result.upBytes, down=result.downBytes;
  start=now();
  await send(JSON.stringify({id:++id,op:"ping"}));
  assert.deepEqual(await receive(),{id,ok:true,part:true});
  result.liveResumeMs=now()-start;
  result.probeBytes=result.upBytes-up+result.downBytes-down;
  result.upBytes=up; result.downBytes=down;

  if (!process.argv.includes("--codec")) return result;
  // The legacy loopback path is plaintext. Time the same part with v2 peers.
  const a=await deviceKeys(), b=await deviceKeys();
  const computer={key:await publicText(a.publicKey),nonce:nonce()};
  const peer={key:await publicText(b.publicKey),nonce:nonce()};
  const from=await sessionKeys({privateKey:b.privateKey,computer,phone:peer,origin});
  const to=await sessionKeys({privateKey:a.privateKey,computer,phone:peer,origin,desktop:true});
  start=now();
  const sealed=await from.seal(part);
  result.sealMs=now()-start;
  result.sealedBytes=Buffer.byteLength(sealed);
  start=now();
  const opened=await to.open(sealed);
  result.openMs=now()-start;
  assert.equal(opened,part);
  return result;
}

try {
  const samples=[];
  for (let i=0;i<runs;i++) {
    try { samples.push(await sample()); }
    finally { for (const close of cleanup.splice(0).reverse()) close(); }
  }
  const summary={};
  for (const key of Object.keys(samples[0])) {
    if (typeof samples[0][key]==="number") summary[key]=percentiles(samples.map(s=>s[key]));
  }
  const kit=readFileSync(new URL("../../Cargo.toml",import.meta.url),"utf8").match(/^version = "([^"]+)"/m)[1];
  console.log(JSON.stringify({kit,node:process.version,platform:process.platform,arch:process.arch,
    release:release(),cpu:cpus()[0]?.model,profile:"loopback",outboundDelayMs:delay,runs,summary,samples},null,2));
} finally {
  rmSync(dir,{recursive:true,force:true});
}
