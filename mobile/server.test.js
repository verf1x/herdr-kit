import test from "node:test";
import assert from "node:assert/strict";
import { once } from "node:events";
import { WebSocket, WebSocketServer } from "ws";
import { request, createBridge } from "./server.js";

test("only chat operations and known projects",()=>{
  const chats = new Map([["a",{open:1,cwd:"shop",agent:"example"}]]);
  const input = {id:1,chat:"a",cwd:"site",files:["secret"],text:"hi"};
  for (const op of ["files.read","sub","chat.set","update"]) assert.equal(request({...input,op},chats),undefined);
  assert.equal(request({...input,op:"chat.new"},chats).cwd,"shop");
  assert.deepEqual(request({...input,op:"chat.send"},chats),{id:1,op:"chat.send",chat:"a",text:"hi",later:true});
  assert.equal(request({...input,op:"chat.stop",chat:"b"},chats),undefined);
});

test("origin and key precede engine access", {timeout:5000}, async t=>{
  const engine = new WebSocketServer({host:"127.0.0.1",port:0});
  await once(engine,"listening");
  let connections = 0;
  engine.on("connection",ws=>{
    connections++;
    ws.on("message",raw=>{
      const m = JSON.parse(raw);
      if (m.op === "sub") ws.send('[{"id":0,"ok":true,"data":[]}]');
      else assert.equal(m.token,"private");
    });
  });
  const origin = "https://shop.example";
  const server = createBridge(origin,Buffer.from("key"),()=>({port:engine.address().port,token:"private"}));
  server.listen(0,"127.0.0.1");
  await once(server,"listening");
  t.after(()=>{server.close();engine.close();});
  const dial = from => new WebSocket("ws://127.0.0.1:"+server.address().port+"/socket",{origin:from,headers:{Host:"shop.example"}});
  await once(dial("https://site.example"),"error");
  const bad = dial(origin);
  await once(bad,"open");
  bad.send("bad");
  assert.equal((await once(bad,"close"))[0],4001);
  assert.equal(connections,0);
  const good = dial(origin);
  await once(good,"open");
  good.send("key");
  assert.deepEqual(JSON.parse((await once(good,"message"))[0]),[{id:0,ok:true,data:[]}]);
  good.close();
});
