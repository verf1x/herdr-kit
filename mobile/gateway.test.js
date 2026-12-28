import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, writeFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, delimiter, dirname } from "node:path";
import { once, on } from "node:events";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { percentiles } from "./bench/summary.js";
import { WebSocket, WebSocketServer } from "ws";
import { hub } from "./hub.js";
import { deviceKeys, publicText, nonce, sessionKeys, hostRoute, pairingRoute } from "./secure.js";
import test from "node:test";

const engine = process.env.HERDR_KIT_TEST_BINARY;
function desktop(t) {
  const state = mkdtempSync(join(tmpdir(),"shop-"));
  const env = {...process.env, HERDR_KIT_STATE:state, USERPROFILE:state, HOME:state, PATH:state};
  let binary=engine;
  const run = (...args) => execFileSync(binary,args,{env,encoding:"utf8"});
  const switchTo = async path=>{
    run("stop");
    await sleep(1500);
    binary=path;
    env.PATH = path===engine?state:state+delimiter+dirname(process.execPath);
    run("mobile","on");
    run("ensure");
  };
  t.after(async ()=>{
    run("stop");
    await sleep(1200);
    rmSync(state,{recursive:true,force:true,maxRetries:10});
  });
  return {env,state,run,switchTo, mobile:(...args)=>JSON.parse(run("mobile",...args))};
}

test("a computer without Node can offer a QR code",{skip:!engine},t=>{
  const {mobile}=desktop(t);
  mobile("configure","shop","https://shop.example");
  mobile("on");
  assert.ok(mobile("pair").rows.length>20);
});

const origin = "https://shop.example";
async function until(fn) {
  for (let i=0;i<80;i++) {
    const value=fn();
    if(value) return value;
    await sleep(100);
  }
  assert.fail("gateway did not update its status");
}

test("the v2 relay pairs with the embedded gateway",{skip:!engine,timeout:120000},async t=>{
  const {env,state,run,mobile,switchTo}=desktop(t);
  const {site,uplink}=hub(origin);
  let link;
  uplink.on("connection",socket=>{link=socket});
  for (const server of [site,uplink]) {
    server.listen(0,"127.0.0.1");
    await once(server,"listening");
    t.after(()=>server.close());
  }
  env.SHOP_UPLINK="127.0.0.1:"+uplink.address().port;
  const ssh=join(state,process.platform==="win32"?"ssh.exe":"ssh");
  execFileSync("rustc",[fileURLToPath(new URL("./test-ssh.rs",import.meta.url)),"-o",ssh]);
  mobile("configure","shop",origin);
  mobile("on");
  const {code}=mobile("pair");
  run("ensure");
  await until(()=>mobile("status").offer?.ready);
  const keys=await deviceKeys();
  let host;
  async function connect(invite="") {
    const ws=new WebSocket("ws://127.0.0.1:"+site.address().port+"/socket",{origin,headers:{Host:"shop.example"}});
    t.after(()=>ws.terminate());
    await once(ws,"open");
    const messages=on(ws,"message");
    const closed=once(ws,"close").then(([reason])=>reason);
    const next=async()=> (await messages.next()).value[0].toString();
    ws.send("v2:"+(invite?await pairingRoute(invite):await hostRoute(host)));
    const computer=JSON.parse(await next());
    host??=computer.key;
    assert.equal(computer.key,host);
    const phone={key:await publicText(keys.publicKey),nonce:nonce()};
    const channel=await sessionKeys({privateKey:keys.privateKey,computer,phone,origin,code:invite});
    ws.send(JSON.stringify({...phone,proof:await channel.seal('{"name":"iPhone"}')}));
    return {closed,pin:channel.pin,send:async m=>ws.send(await channel.seal(JSON.stringify(m))),read:async()=>JSON.parse(await channel.open(await next()))};
  }
  const first=await connect(code);
  assert.deepEqual(await first.read(),{waiting:true});
  const pending=await until(()=>mobile("status").pending);
  assert.equal(pending.pin,first.pin);
  mobile("approve",pending.id);
  assert.deepEqual(await first.read(),{ready:true});

  assert.equal((await first.read())[0].id,0);
  link.destroy();
  assert.equal(await first.closed,4010);
  await until(()=>!mobile("status").online);
  await until(()=>mobile("status").online);

  const legacy=process.env.HERDR_KIT_TEST_LEGACY;
  if (legacy) {
    for(const binary of [legacy,engine]) {
      await switchTo(binary);
      await until(()=>mobile("status").online);
      const client=await connect();
      assert.deepEqual(await client.read(),{ready:true});
      assert.equal((await client.read())[0].id,0);
      const samples=[];
      for(let id=1;id<=30;id++) {
        const start=performance.now();
        assert.equal((await request(id,"files.read",client)).ok,false);
        samples.push(performance.now()-start);
      }
      const {pid}=JSON.parse(readFileSync(join(state,"daemon.json")));
      const workingSet=process.platform==="win32"?Number(execFileSync("powershell.exe",[
        "-NoProfile","-Command",
        "Get-CimInstance Win32_Process -Filter 'ProcessId="+pid+" OR (ParentProcessId="+pid+" AND Name=\"node.exe\")' | Measure-Object WorkingSetSize -Sum | Select-Object -ExpandProperty Sum"
      ])):undefined;
      const timings=await accepted(state,connect);
      t.diagnostic(JSON.stringify({gateway:binary===engine?"rust":"node",workingSet,deniedMs:percentiles(samples),...timings}));
    }
  }
  const a=await connect(), b=await connect();
  for(const client of [a,b]) {
    assert.deepEqual(await client.read(),{ready:true});
    assert.equal((await client.read())[0].id,0);
  }
  async function request(id,op,client=a) {
    await client.send({id,op});
    for(;;) {
      const result=(await client.read()).find(m=>m.id===id);
      if(result) return result;
    }
  }
  assert.deepEqual(await request(1,"ping"),{id:1,ok:true,part:true});
  assert.equal((await request(2,"files.read")).ok,false);
  mobile("revoke",pending.id);
  assert.deepEqual(await Promise.all([a.closed,b.closed]),[4003,4003]);
  assert.equal(await (await connect()).closed,4003);
});

// Point just this new connection at a deterministic engine in the disposable home.
// Both binaries still run their own relay protocol, encryption, chat filter and file store.
async function accepted(state,connect) {
  const mock=new WebSocketServer({host:"127.0.0.1",port:0});
  await once(mock,"listening");
  const path=join(state,"daemon.json"), original=readFileSync(path);
  const source={id:"shop",open:1,agent:"example",cwd:state,model:"small"};
  const items=Array.from({length:120},(_,i)=>({id:"u"+i,kind:"user",text:"x".repeat(256)}));
  const file=Buffer.alloc(1048576,65);
  let starts=0;
  mock.on("connection",ws=>ws.on("message",async raw=>{
    const m=JSON.parse(raw);
    const reply=data=>ws.send(JSON.stringify([{id:m.id,ok:true,data}]));
    if (m.topic==="chats") return reply([source]);
    if (m.op==="chat.new") {
      const {agent,cwd,model}=m;
      return reply({chat:"site",agent,cwd,model});
    }
    if (m.chat!=="site") return;
    if (m.op==="chat.open") return reply(m.limit);
    if (m.op==="chat.history") return reply({chat:m.chat,around:m.around,items:m.limit===120?items:[]});
    if (m.op!=="chat.send") return;
    if (m.files) {
      const [saved]=m.files;
      return reply(dirname(saved)===join(state,"pasted") && readFileSync(saved).equals(file));
    }
    reply(++starts);
    for(let i=1;i<=8;i++) {
      await sleep(10);
      ws.send(JSON.stringify([{ev:"chat:site",data:{item:{id:"answer",kind:"text",text:"x".repeat(i*64)}}}]));
    }
  }));
  try {
    writeFileSync(path,JSON.stringify({...JSON.parse(original),port:mock.address().port,token:"test"}));
    const phone=await connect();
    assert.deepEqual(await phone.read(),{ready:true});

    let id=0;
    const queue=[];
    async function next() {
      while(!queue.length) {
        const batch=await phone.read();
        if (!batch[0].part) await phone.send({ack:1});
        queue.push(...batch.filter(m=>Number.isInteger(m.id)||m.ev==="chat:site"));
      }
      return queue.shift();
    }
    async function call(op,fields={}) {
      await phone.send({id:++id,op,chat:"site",...fields});
      const result=await next();
      assert.equal(result.id,id,op);
      assert.equal(result.ok,true,op);
      return result.data;
    }
    assert.deepEqual((await next()).data,[source]);
    const {agent,cwd,model}=source;
    assert.deepEqual(await call("chat.new",{chat:"shop",agent:"other",cwd:"other"}),{chat:"site",agent,cwd,model});
    assert.equal(await call("chat.open",{limit:1}),120);
    const historyMs=[], firstMs=[], streamMs=[], fileMs=[];
    for(let i=1;i<=30;i++) {
      let start=performance.now();
      const page=await call("chat.history",{around:"u60",limit:999});
      historyMs.push(performance.now()-start);
      assert.equal(page.around,"u60");
      assert.deepEqual(page.items,items);
      start=performance.now();
      assert.equal(await call("chat.send",{text:"run shop"}),i);
      for(let j=1;j<=8;j++) {
        const update=await next();
        if (j===1) firstMs.push(performance.now()-start);
        assert.equal(update.data.item.text,"x".repeat(j*64));
      }
      streamMs.push(performance.now()-start);
      const token="file"+i;
      start=performance.now();
      const offset=await call("upload.part",{offset:0,size:file.length,name:"shop.txt",token,data:file.toString("base64")});
      assert.equal(offset,file.length);
      assert.equal(await call("upload.send",{token,text:"file"}),true);
      fileMs.push(performance.now()-start);
    }
    assert.equal(starts,30);
    return Object.fromEntries(Object.entries({historyMs,firstMs,streamMs,fileMs}).map(([k,v])=>[k,percentiles(v)]));
  } finally {
    writeFileSync(path,original);
    for(const ws of mock.clients) ws.terminate();
    mock.close();
  }
}
