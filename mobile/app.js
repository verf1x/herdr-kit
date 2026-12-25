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
$("#login button").textContent = T("Connect");
$("#logout").textContent = T("Sign out");
$("#home h1").textContent = T("Threads");
$("#search").placeholder = T("Search");
$("#more").textContent = T("Earlier messages");
$("#create").textContent = T("New thread");
$("#stop").textContent = T("Stop");
$("textarea").placeholder = T("Message");
$("#compose button").textContent = T("Send");
$("#back").ariaLabel = T("Threads");
const chats = new Map(), pending = new Map(), drafts = new Map(), items = new Map();
let socket, retry, seq = 0, current, ready, limit, loaded, question;
function call(op,fields={},done=()=>{}) {
  if (!ready) return;
  pending.set(++seq,{op,done});
  socket.send(JSON.stringify({id:seq,op,chat:current,...fields}));
}
const status = c => c.status === "working" ? T("Working") : c.status === "blocked" ? T("Needs a reply") : T("Idle");
const title = c => c.title || c.project || T("New thread");
function list() {
  const query = $("#search").value.toLowerCase();
  const rows = [...chats.values()].filter(c => c.open && [title(c),c.agent,c.project].join(" ").toLowerCase().includes(query));
  $("nav").replaceChildren(...rows.sort((a,b)=>b.open-a.open).map(c => {
    const row = el("button","");
    row.append(el("strong",title(c)),el("small",[c.project,c.agent,status(c)].filter(Boolean).join(" · "),c.status));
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
function controls() {
  const c = chats.get(current);
  $("#title").textContent = c ? title(c) : "Herdr Kit";
  $("#status").textContent = !ready ? T("No connection") : c ? c.agent+" · "+status(c) : "";
  $("#stop").hidden = !c || c.status === "idle";
  $("textarea").disabled = !ready || !loaded;
  for (const button of document.querySelectorAll("footer button")) button.disabled = !ready || !loaded;
  $("#compose").hidden = !!c?.asks?.length;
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
    if (body) nodes.push(el("p",body,i.kind));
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
    ws.send('{"ack":1}');
    for (const m of JSON.parse(event.data)) {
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
  call("chat.send",{text},()=>{
    if (current === id && input.value === text) input.value = "";
    drafts.delete(id);
  });
};
if (localStorage.getItem("key")) connect(localStorage.getItem("key"));
