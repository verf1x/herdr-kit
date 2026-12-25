import { ago, badges, base } from "./model.js";
import { T, speak } from "./lang.js";
speak(navigator.language.split("-")[0]);
document.documentElement.lang = navigator.language;
if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js");

const $ = s => document.querySelector(s);
const el = (name,text,cls="") => {
  const x = document.createElement(name);
  x.textContent = text;
  x.className = cls;
  return x;
};
$("label").textContent = T("Access key from your computer");
const paths = {
  logo:"M4 5v14M20 5v14M4 14l16-4M9 4v5m6 6v5",
  settings:"M3 7h3m4 0h11M3 17h11m4 0h3M10 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0m8 10a2 2 0 1 1-4 0 2 2 0 1 1 4 0",
  back:"M15 5l-7 7 7 7", close:"M6 6l12 12M6 18 18 6", send:"M12 19V5m-6 6 6-6 6 6",
  stop:"M6 6h12v12H6z", new:"M12 4H6a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2v-6M10 14l1-4 7-7 3 3-7 7z",
  search:"M16 16l5 5M18 10.5a7.5 7.5 0 1 1-15 0 7.5 7.5 0 1 1 15 0",
  key:"M14 13a5.5 5.5 0 1 0-3-3L3 18v3h4v-3h3z",
  eye:"M2 12Q12-4 22 12 12 28 2 12ZM15 12a3 3 0 1 1-6 0 3 3 0 1 1 6 0",
  done:"M5 12l5 5L20 6", working:"M12 3a9 9 0 1 1-8 5",
  blocked:"M8 7a4 4 0 1 1 6 3.5Q12 12 12 15M12 19v.5",failed:"M12 4v11m0 4v.5",
  tool:"M4 6l6 6-6 6m9 0h7",logout:"M10 4H4v16h6M10 12h11m-5-5 5 5-5 5"
};
function icon(name,size=20) {
  const ns = "http://www.w3.org/2000/svg";
  const svg = document.createElementNS(ns,"svg"), line = document.createElementNS(ns,"path");
  for (const [k,v] of Object.entries({viewBox:"0 0 24 24",width:size,height:size,fill:"none",stroke:"currentColor","stroke-linecap":"round","stroke-linejoin":"round","stroke-width":name==="logo"?2.5:1.75,"aria-hidden":true})) svg.setAttribute(k,v);
  line.setAttribute("d",paths[name]);
  svg.append(line);
  return svg;
}
for (const node of document.querySelectorAll("[data-icon]")) node.append(icon(node.dataset.icon));
const dialog = $("dialog"), system = matchMedia("(prefers-color-scheme: dark)");
const themes = {desktop:T("Match desktop"),auto:T("System theme"),graphite:"Graphite",paper:"Paper",mocha:"Catppuccin Mocha"};
let desktop = null;
try { desktop = JSON.parse(localStorage.getItem("desktopPalette")); } catch {}
const tokens = "chrome surface raised hover border fg muted accent solid inverse working blocked done selected red green orange blue".split(" ");
function paint(node,id) {
  const synced = id === "desktop" && desktop;
  const base = synced ? desktop.base : id;
  node.dataset.theme = ["graphite","paper","mocha"].includes(base) ? base : system.matches ? "graphite" : "paper";
  for (const token of tokens) {
    const color = synced && desktop.colors?.[token];
    if (typeof color === "string" && /^#[\da-f]{6}([\da-f]{2})?$/i.test(color)) node.style.setProperty("--"+token,color);
    else node.style.removeProperty("--"+token);
  }
}
function applyTheme() {
  const selected = localStorage.getItem("theme") || "desktop";
  paint(document.documentElement,selected);
  $("meta[name=theme-color]").content = getComputedStyle(document.documentElement).getPropertyValue("--chrome").trim();
  $("#themes").replaceChildren(...Object.entries(themes).map(([id,name])=>{
    const button = el("button",name), sample = el("span","","sample "+id);
    paint(sample,id);
    button.prepend(sample);
    button.setAttribute("aria-pressed",id===selected);
    if (id===selected) button.append(icon("done"));
    button.onclick = () => { localStorage.setItem("theme",id); applyTheme(); dialog.close(); };
    return button;
  }));
}
system.onchange = applyTheme;
applyTheme();
$("h2").textContent = T("Theme");
$("#settings").ariaLabel = T("Settings");
$("#settings").onclick = () => dialog.showModal();
$("#close").ariaLabel = T("Close");
$("#close").onclick = () => dialog.close();
dialog.onclick = e => { if (e.target === dialog) dialog.close(); };
$("#reveal").ariaLabel = T("Show key");
$("#reveal").onclick = () => {
  const hidden = $("#key").type === "password";
  $("#key").type = hidden ? "text" : "password";
  $("#reveal").ariaLabel = hidden ? T("Hide key") : T("Show key");
};
$("#login .primary").textContent = T("Connect");
$("#logout").textContent = T("Sign out");
$("#logout").prepend(icon("logout"));
$("#home h1").textContent = T("Threads");
$("#search").placeholder = T("Search");
$("#more").textContent = T("Earlier messages");
$("#create").ariaLabel = T("New thread");
$("#stop").ariaLabel = T("Stop");
$("textarea").placeholder = T("Message");
$("#compose .primary").ariaLabel = T("Send");
$("#back").ariaLabel = T("Threads");
const chats = new Map(), pending = new Map(), drafts = new Map(), items = new Map();
let socket, retry, seq = 0, current, ready, limit, loaded, question;
function call(op,fields={},done=()=>{}) {
  if (!ready) return;
  pending.set(++seq,{op,done});
  socket.send(JSON.stringify({id:seq,op,chat:current,...fields}));
}
const status = c => c.status === "working" ? T("Working") : c.status === "blocked" ? T("Needs a reply") : T("Idle");
const project = c => (c.project || c.cwd || "").replaceAll("\\","/");
const title = c => c.title || T("New thread");
const active = c => c.status === "working" || c.jobs?.length;
let filter = 0;
const filters = [T("All"),T("Active"),T("Awaiting reply")].map((name,i)=>{
  const button = el("button",name);
  button.onclick = () => { filter = i; list(); };
  $("#filters").append(button);
  return button;
});
function list() {
  const query = $("#search").value.trim().toLowerCase();
  const open = [...chats.values()].filter(c => c.open);
  const projects = badges([],open.map(project));
  const rows = open.filter(c => (!filter || (filter===1 ? active(c) : c.status==="blocked")) &&
    [title(c),c.agent,base(project(c)),c.line].join(" ").toLowerCase().includes(query));
  $("#count").textContent = rows.length;
  filters.forEach((b,i)=>b.setAttribute("aria-pressed",filter===i));
  $("nav").replaceChildren(...rows.sort((a,b)=>b.open-a.open).map(c => {
    const row = el("button",""), meta = el("div","","meta"), badge = projects.get(project(c));
    meta.append(el("b",badge.text,"h"+badge.hue),el("span",base(project(c))+"  ·  "+c.agent),el("time",ago(c.updated||c.open,Date.now())));
    const state = c.status==="blocked" ? "blocked" : active(c) ? "working" : c.end==="error" ? "failed" : c.end==="ok" ? "done" : "";
    if (state) {
      const mark = icon(state,17);
      mark.classList.add(state);
      meta.append(mark);
      row.ariaLabel = [base(project(c)),title(c),({working:T("Working"),blocked:T("Needs a reply"),failed:T("Error"),done:T("Done")})[state],c.line].filter(Boolean).join(", ");
    }
    row.append(meta,el("strong",title(c)));
    if (c.line) row.append(el("span",c.line,"preview"));
    row.onclick = () => { history.pushState({chat:c.id},""); select(c.id); };
    return row;
  }));
  if (!rows.length) $("nav").append(el("p",T("No threads found")));
}
function select(id) {
  if (current) {
    drafts.set(current,$("textarea").value);
    if (current !== id) call("unsub");
  }
  current = id;
  limit = 120;
  loaded = false;
  question = null;
  $("#ask").replaceChildren();
  $("#error").textContent = "";
  $("textarea").value = drafts.get(id) || "";
  $("article").replaceChildren();
  $("#home").hidden = !!id;
  for (const s of ["main","footer","#back"]) $(s).hidden = !id;
  $("#more").hidden = true;
  if (id) call("chat.open",{limit});
  else list();
  controls();
}
function composer() {
  const field = $("textarea");
  $("#compose .primary").disabled = !ready || !loaded || !field.value.trim() || field.readOnly;
  if (!CSS.supports("field-sizing","content")) {
    field.rows = 1;
    field.rows = Math.min(7,Math.max(1,Math.round(field.scrollHeight/parseFloat(getComputedStyle(field).lineHeight))));
  }
}
$("textarea").oninput = composer;
function controls() {
  $("#brand").hidden = !!current;
  $("#create").hidden = !current;
  $("#create").disabled = !ready || !loaded;
  const c = chats.get(current);
  $("#title").textContent = c ? title(c) : "Herdr Kit";
  $("#status").textContent = !ready ? T("No connection") : c ? c.agent+" · "+status(c) : "";
  $("#stop").hidden = !c || c.status === "idle";
  $("textarea").disabled = !ready || !loaded;
  for (const button of document.querySelectorAll("footer button")) button.disabled = !ready || !loaded;
  $("#model").textContent = c ? [base(project(c)),c.actual_model || c.model || c.agent].join("  ·  ") : "";
  $("textarea").hidden = !!c?.asks?.length;
  $("#compose .primary").hidden = !!c?.asks?.length;
  composer();
}
function ask(a) {
  if (question === a?.id) return;
  question = a?.id;
  const box = $("#ask");
  box.replaceChildren();
  if (!a) return;
  const answer = fields => call("chat.answer",{ask:a.id,...fields});
  if (a.kind === "question") {
    const form = el("form","");
    const fields = a.questions.map(q => {
      const field = el("fieldset","");
      field.append(el("legend",q.text));
      const options = (q.options||[]).map(o => {
        const label = el("label",o.label+" "+(o.description||""));
        const input = el("input","");
        input.type = q.multi ? "checkbox" : "radio";
        input.name = q.id;
        input.value = o.label;
        label.prepend(input);
        field.append(label);
        return input;
      });
      const other = el("input","");
      other.placeholder = T("Reply");
      field.append(other);
      form.append(field);
      return () => [q.id,other.value.trim() ? [other.value.trim()] : options.filter(i=>i.checked).map(i=>i.value)];
    });
    form.onsubmit = e => {
      e.preventDefault();
      const answers = Object.fromEntries(fields.map(f=>f()));
      if (Object.values(answers).every(v=>v.length)) answer({choice:"allow",answers});
      else $("#error").textContent = T("Answer each question");
    };
    form.append(el("button",T("Reply"),"primary"));
    box.append(form);
  } else {
    box.append(el("p",[a.title,a.detail,a.about,a.diff?.length && JSON.stringify(a.diff,null,2)].filter(Boolean).join("\n")));
    for (const c of a.choices || []) {
      const b = el("button",c.label);
      b.onclick = () => answer({choice:c.id});
      box.append(b);
    }
  }
}
function update(d) {
  const pane = $("main"), before = pane.scrollHeight, top = pane.scrollTop;
  const follow = !loaded || before-top-pane.clientHeight < 70;
  if (d.snapshot) {
    loaded = true;
    items.clear();
    $("#more").hidden = !d.snapshot.older || limit >= 2000;
    for (const i of d.snapshot.items) items.set(i.id,i);
  }
  if (d.item) items.set(d.item.id,d.item);
  const c = d.state || d.snapshot?.state || chats.get(current);
  chats.set(current,c);
  ask(c.asks?.[0]);
  controls();
  const nodes = [];
  for (const i of items.values()) {
    const body = i.text || i.tool?.title || i.files?.map(f=>f.name).join(", ");
    if (!body) continue;
    const node = el("p",body,i.kind);
    if (i.kind === "tool") node.prepend(icon("tool",16));
    if (i.kind === "text") {
      node.replaceChildren();
      for (const part of body.split(/(\x60{3}[\s\S]*?\x60{3}|\x60[^\x60\n]+\x60|\*\*[^*\n]+\*\*)/g)) {
        if (part.startsWith("\x60\x60\x60") && part.endsWith("\x60\x60\x60")) node.append(el("pre",part.slice(3,-3).replace(/^[\w+-]*\n/,"")));
        else if (part.length>2 && part.startsWith("\x60") && part.endsWith("\x60")) node.append(el("code",part.slice(1,-1)));
        else if (part.length>4 && part.startsWith("**") && part.endsWith("**")) node.append(el("b",part.slice(2,-2)));
        else node.append(part);
      }
    }
    nodes.push(node);
  }
  for (const q of c.queue || []) nodes.push(el("p",T("Queued")+ " · "+q.text,"queue"));
  $("article").replaceChildren(...nodes);
  pane.scrollTop = follow ? pane.scrollHeight : d.snapshot ? top+pane.scrollHeight-before : top;
}
function connect(key) {
  clearTimeout(retry);
  socket?.close();
  const ws = socket = new WebSocket(location.origin.replace(/^http/,"ws")+"/socket");
  $("#status").textContent = T("Connecting…");
  ws.onopen = () => ws.send(key);
  ws.onmessage = event => {
    if (ws !== socket) return;
    const batch = JSON.parse(event.data);
    if (batch[0]?.ev === "desktop.theme") {
      desktop = batch[0].data;
      localStorage.setItem("desktopPalette",JSON.stringify(desktop));
      applyTheme();
      return;
    }
    ws.send('{"ack":1}');
    for (const m of batch) {
      if (m.id === 0 && m.ok) {
        ready = true;
        localStorage.setItem("key",key);
        $("#login").hidden = true;
        $("#logout").hidden = false;
        $("#key").value = "";
        chats.clear();
        for (const c of m.data) chats.set(c.id,c);
        select(chats.get(current)?.open ? current : null);
      } else if (m.ev === "chats" && m.data.one) {
        const c = m.data.one;
        chats.set(c.id,c);
        if (!current) list();
        else if (current === c.id && !c.open) select(null);
      } else if (m.ev === "chat:"+current) update(m.data);
      else if (pending.has(m.id)) {
        const {op,done} = pending.get(m.id);
        if (op === "chat.send") $("textarea").readOnly = false;
        pending.delete(m.id);
        $("#error").textContent = m.ok ? "" : m.error || T("Request failed");
        if (m.ok) done(m.data);
        composer();
      }
    }
  };
  ws.onclose = e => {
    if (socket !== ws) return;
    ready = false;
    pending.clear();
    $("textarea").readOnly = false;
    controls();
    if (e.code === 4001) {
      localStorage.removeItem("key");
      $("#login").hidden = false;
      $("#brand").hidden = false;
      $("#create").hidden = true;
      $("#title").textContent = "Herdr Kit";
      for (const s of ["#logout","#back","main","#home","footer"]) $(s).hidden = true;
      $("#error").textContent = T("Check the access key");
    } else retry = setTimeout(()=>connect(key),3000);
  };
}
$("#login").onsubmit = e => { e.preventDefault(); connect($("#key").value.trim()); };
$("#logout").onclick = () => { localStorage.removeItem("key"); location.reload(); };
$("#search").oninput = list;
$("#back").onclick = () => history.back();
window.onpopstate = e => { if (ready) select(e.state?.chat); };
$("#more").onclick = () => call("chat.open",{limit:limit+=120});
$("#stop").onclick = () => call("chat.stop");
$("#create").onclick = () => call("chat.new",{},({chat}) => {
  history.pushState({chat},"");
  select(chat);
});
$("#compose").onsubmit = e => {
  e.preventDefault();
  const input = $("textarea"), text = input.value, id = current;
  if (!ready || !text.trim() || input.readOnly) return;
  input.readOnly = true;
  composer();
  call("chat.send",{text},()=>{
    if (current === id && input.value === text) input.value = "";
    drafts.delete(id);
  });
};
if (localStorage.getItem("key")) connect(localStorage.getItem("key"));
