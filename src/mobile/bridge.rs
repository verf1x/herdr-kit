//! The phone never receives the engine token or submits a raw engine call.
use anyhow::{Context, Result, ensure};
use serde_json::{Value, json};
use std::collections::HashMap;

#[cfg(test)]
mod tests;

#[derive(Default)]
struct Bridge {
    chats: HashMap<String, Value>,
    catalog: Value,
    projects: Vec<Value>,
    ready: bool,
}

fn rows(v: &Value) -> &[Value] {
    v.as_array().map(Vec::as_slice).unwrap_or_default()
}
fn open(v: &Value) -> bool {
    v["open"] == true || v["open"].as_i64().is_some_and(|x| x > 0)
}
fn pick(v: &Value, fields: &[&str]) -> Value {
    let mut result = json!({});
    for &k in fields {
        if let Some(value) = v.get(k) {
            result[k] = value.clone()
        }
    }
    result
}
fn allowed_mode(entry: &Value, mode: &str) -> bool {
    entry["modes"].as_array().map_or_else(
        || ["ask", "edits", "plan", "full"].contains(&mode),
        |m| m.iter().any(|e| e["id"] == mode),
    )
}
fn public_models(catalog: &Value) -> Value {
    let mut result = json!({});
    for (key, a) in catalog.as_object().into_iter().flatten() {
        let mut entry = pick(&a["now"], &["mode", "model", "effort", "speed"]);
        entry["discover"] = json!(a["acp"] == true && a["installed"] == true);
        if a["modes"].is_array() {
            entry["modes"] = rows(&a["modes"])
                .iter()
                .map(|m| pick(m, &["id", "name", "about"]))
                .collect();
        }
        entry["models"] = rows(&a["models"])
            .iter()
            .filter(|m| m["id"].is_string() && m["id"] != "default")
            .map(|m| {
                let mut view = pick(m, &["id", "name"]);
                if !view["name"].is_string() {
                    view["name"] = m["id"].clone()
                }
                if m["efforts"].is_array() {
                    view["efforts"] = rows(&m["efforts"])
                        .iter()
                        .filter(|e| e.is_string())
                        .cloned()
                        .collect()
                }
                if m["speeds"].is_array() {
                    view["speeds"] = rows(&m["speeds"])
                        .iter()
                        .map(|s| pick(s, &["id", "name"]))
                        .collect()
                }
                view
            })
            .collect();
        result[key] = entry;
    }
    result
}
impl Bridge {
    fn remember(&mut self, c: &Value) {
        if let Some(id) = c["id"].as_str() {
            if open(c) {
                self.chats.insert(id.to_owned(), c.clone());
            } else {
                self.chats.remove(id);
            }
        }
    }
    fn update(&mut self, m: &mut Value) {
        if m["id"] == "projects" || m["ev"] == "projects" {
            self.projects = rows(&m["data"]["added"])
                .iter()
                .filter(|v| v.is_string())
                .cloned()
                .collect();
            m["ev"] = "mobile.projects".into();
            m["data"] = Value::Array(self.projects.clone());
            return;
        }
        if m["id"] == "models" || m["ev"] == "catalog" {
            self.catalog = m["data"].take();
            m["ev"] = "mobile.models".into();
            m["data"] = public_models(&self.catalog);
            return;
        }
        let mut data_value = m["data"].take();
        let data = &mut data_value;
        if m["id"] == 0 && m["ok"] == true && !self.ready {
            self.ready = true;
            for c in rows(data) {
                self.remember(c)
            }
        } else if m["ev"] == "chats" && data["one"].is_object() {
            self.remember(&data["one"]);
        } else if let Some(id) = m["ev"].as_str().and_then(|s| s.strip_prefix("chat:")) {
            let state = data["snapshot"].get("state").unwrap_or(&data["state"]);
            if state["id"] == id {
                self.remember(state)
            }
            if data["snapshot"]["paged"] == true {
                data["snapshot"]["pages"] = true.into()
            }
        } else if let Some(id) = data["chat"].as_str().filter(|_| data["agent"].is_string()) {
            let mut c = data.clone();
            c["id"] = id.into();
            c["open"] = true.into();
            self.chats.insert(id.into(), c);
        }
        m["data"] = data_value;
    }
    fn probe(&self, v: &Value) -> Option<Value> {
        (self.ready && v["op"] == "ping").then(|| json!([{"id":v["id"],"ok":true,"part":true}]))
    }
    fn agent_options(&self, input: &Value, call: &mut Value) -> Option<()> {
        let agent = input["agent"].as_str()?;
        let entry = self.catalog.get(agent)?;
        call["agent"] = agent.into();
        if let Some(model) = input.get("model") {
            if model.as_str()? == "default" {
                return None;
            }
            let known = rows(&entry["models"]).iter().find(|m| m["id"] == *model)?;
            call["model"] = model.clone();
            if let Some(effort) = input.get("effort") {
                if !effort.is_string() || !rows(&known["efforts"]).contains(effort) {
                    return None;
                }
                call["effort"] = effort.clone();
            }
        } else if input.get("effort").is_some() {
            return None;
        }
        if let Some(mode) = input.get("mode") {
            if call["op"] != "chat.new" || !allowed_mode(entry, mode.as_str()?) {
                return None;
            }
            call["mode"] = mode.clone();
        }
        Some(())
    }
    fn request(&self, input: &Value) -> Option<Value> {
        let id = input["id"]
            .as_u64()
            .filter(|i| (1..=9007199254740991).contains(i))?;
        let op = input["op"].as_str()?;
        if op == "chat.new" && input.get("project").is_some() {
            let project = input["project"].as_str()?;
            if !self.projects.contains(&input["project"])
                && !self.chats.values().any(|c| c["cwd"] == project)
            {
                return None;
            }
            let mut call = json!({"op":op,"id":id,"cwd":project});
            self.agent_options(input, &mut call)?;
            return Some(call);
        }
        let chat = input["chat"].as_str()?;
        let source = self.chats.get(chat)?;
        let mut call = json!({"id":id,"op":op,"chat":chat});
        match op {
            "chat.send" | "upload.send" => {
                let text = input["text"].as_str()?;
                if text.trim().is_empty() || text.encode_utf16().count() > 120000 {
                    return None;
                }
                call["op"] = "chat.send".into();
                call["text"] = text.into();
                call["later"] = true.into();
            }
            "chat.stop" => {}
            "chat.transfer" => {
                let kind = input["kind"].as_str()?;
                if !matches!(kind, "report" | "handoff") {
                    return None;
                }
                let text = input["text"].as_str()?;
                if text.encode_utf16().count() > 120000
                    || (kind == "report" && text.trim().is_empty())
                {
                    return None;
                }
                self.agent_options(input, &mut call)?;
                call["kind"] = kind.into();
                call["text"] = text.into();
            }
            "chat.new" => {
                return Some(
                    json!({"id":id,"op":op,"agent":source["agent"],"cwd":source["cwd"],"model":source["model"]}),
                );
            }
            "unsub" => return Some(json!({"id":id,"op":op,"topic":format!("chat:{chat}")})),
            "chat.history" => {
                let field = ["before", "after", "around"]
                    .into_iter()
                    .find(|f| input.get(*f).is_some())?;
                let cursor = input[field].as_str()?;
                if cursor.is_empty() || cursor.encode_utf16().count() > 4096 {
                    return None;
                }
                call[field] = cursor.into();
                call["limit"] = input["limit"]
                    .as_i64()
                    .filter(|&v| v != 0)
                    .unwrap_or(120)
                    .clamp(1, 120)
                    .into();
            }
            "chat.open" => {
                call["limit"] = input["limit"]
                    .as_i64()
                    .unwrap_or(120)
                    .clamp(50, 2000)
                    .into()
            }
            "chat.answer" => {
                for k in ["ask", "choice"] {
                    call[k] = input[k].as_str()?.into()
                }
                if let Some(a) = input.get("answers") {
                    for values in a.as_object()?.values() {
                        if !values.as_array()?.iter().all(Value::is_string) {
                            return None;
                        }
                    }
                    call["answers"] = a.clone();
                }
            }
            "chat.model" | "chat.models" | "chat.option" | "chat.access" => {
                let current = source.get("to").filter(|v| v.is_object()).unwrap_or(source);
                let agent = input["agent"].as_str()?;
                if agent.is_empty() || current["agent"] != agent {
                    return None;
                }
                let entry = self.catalog.get(agent)?;
                call["op"] = "chat.set".into();
                if op == "chat.access" {
                    let mode = input["value"].as_str()?;
                    if allowed_mode(entry, mode) {
                        call["mode"] = mode.into();
                        return Some(call);
                    }
                    return None;
                }
                if op == "chat.models" {
                    if entry["acp"] != true || entry["installed"] != true {
                        return None;
                    }
                    call = json!({"id":id,"op":"catalog.look","agent":agent});
                    if input.get("model").is_none() {
                        return Some(call);
                    }
                }
                let model = input["model"].as_str().filter(|&v| v != "default")?;
                let known = rows(&entry["models"]).iter().find(|m| m["id"] == model)?;
                let speeds = rows(&known["speeds"]);
                if source["to"].is_object() {
                    call["agent"] = agent.into()
                }
                if op == "chat.model" {
                    call["model"] = model.into();
                    if current["effort"].is_string()
                        && known["efforts"].is_array()
                        && !rows(&known["efforts"]).contains(&current["effort"])
                    {
                        call["effort"] = Value::Null
                    }
                    if let Some(speed) = current["speed"]
                        .as_str()
                        .or(entry["now"]["speed"].as_str())
                        .filter(|&s| s != "default")
                        && !speeds.iter().any(|s| s["id"] == speed)
                    {
                        call["speed"] = "default".into()
                    }
                } else {
                    if current["model"]
                        .as_str()
                        .or(current["actual_model"].as_str())
                        .or(entry["now"]["model"].as_str())?
                        != model
                    {
                        return None;
                    }
                    if op == "chat.models" {
                        if !known["efforts"].is_null() {
                            return None;
                        }
                        call["model"] = model.into();
                    } else {
                        let value = input["value"].as_str()?;
                        match input["field"].as_str()? {
                            "effort" if rows(&known["efforts"]).contains(&input["value"]) => {
                                call["effort"] = value.into()
                            }
                            "speed"
                                if !speeds.is_empty()
                                    && (value == "default"
                                        || speeds.iter().any(|s| s["id"] == value)) =>
                            {
                                call["speed"] = value.into()
                            }
                            _ => return None,
                        }
                    }
                }
            }
            _ => return None,
        }
        Some(call)
    }
}

mod files;
use files::Files;
use futures_util::{SinkExt, StreamExt};
use std::time::Duration;
use tokio::sync::mpsc::{Receiver, Sender};
use tokio_tungstenite::{connect_async, tungstenite::Message};

impl Bridge {
    fn annotate(&mut self, files: &mut Files, m: &mut Value, name: &str) {
        if m["id"] == 0 && self.ready {
            let platform = match std::env::consts::OS {
                "macos" => "darwin",
                "windows" => "win32",
                other => other,
            };
            m["protocol"] = 2.into();
            m["computer"] = json!({"name":name,"platform":platform});
        }
        let chat = m["ev"]
            .as_str()
            .and_then(|v| v.strip_prefix("chat:"))
            .or_else(|| m["data"]["chat"].as_str())
            .or_else(|| m["data"]["one"]["id"].as_str())
            .map(str::to_owned);
        if let Some(chat) = chat {
            if let Some(c) = self.chats.get(&chat) {
                files.collect(
                    &chat,
                    std::path::Path::new(c["cwd"].as_str().unwrap_or_default()),
                    &mut m["data"],
                );
            } else {
                files.drop_chat(&chat)
            }
        }
    }
}

pub(super) async fn conversation(
    name: String,
    device: String,
    generation: Value,
    mut incoming: Receiver<String>,
    outgoing: Sender<String>,
) -> Result<()> {
    let address = crate::address().context("engine unavailable")?;
    let port = address["port"].as_u64().context("engine port")?;
    let (mut socket, _) = tokio::time::timeout(
        Duration::from_secs(10),
        connect_async(format!("ws://127.0.0.1:{port}")),
    )
    .await??;
    ensure!(
        crate::address().as_ref() == Some(&address),
        "gateway changed"
    );
    socket
        .send(Message::text(json!({"token":address["token"]}).to_string()))
        .await?;
    socket
        .send(Message::text(
            json!({"id":0,"op":"sub","topic":"chats"}).to_string(),
        ))
        .await?;
    let mut b = Bridge::default();
    let path = crate::state_dir().join("mobile.sqlite3");
    let mut journal = Journal::open(&path, &device)?;
    let mut files = Files::open(&path, &device)?;
    let mut queue = vec![];
    let mut group = Batch::default();
    let mut subscribed = false;
    let mut theme = Value::Null;
    let mut poll = tokio::time::interval(Duration::from_secs(3));
    let deadline = tokio::time::sleep(Duration::from_secs(10));
    tokio::pin!(deadline);
    let mut unacked = 0usize;
    let active = async {
        loop {
            if group
                .until
                .is_some_and(|t| t <= tokio::time::Instant::now())
            {
                let mut batch = std::mem::take(&mut group);
                for m in &mut batch.messages {
                    journal.complete(m)?;
                    b.update(m);
                    b.annotate(&mut files, m, &name);
                }
                journal.record(&mut batch.messages)?;
                unacked += batch.frames;
                outgoing
                    .send(serde_json::to_string(&batch.messages)?)
                    .await?;
                // One phone frame returns one credit. Return the rest locally.
                for _ in 1..batch.frames {
                    unacked -= 1;
                    socket.send(Message::text(r#"{"ack":1}"#)).await?;
                }
            }
            tokio::select! {
                _=tokio::time::sleep_until(group.until.unwrap_or_else(tokio::time::Instant::now)),if group.until.is_some()=>continue,
                _=&mut deadline,if !b.ready=>anyhow::bail!("engine timeout"),
                _=poll.tick(),if b.ready=>{
                    let next=tokio::task::spawn_blocking(palette).await?;
                    if theme!=next {
                        theme=next;
                        outgoing.send(json!([{"ev":"desktop.theme","data":theme}]).to_string()).await?;
                    }
                }
                msg=socket.next()=>{
                    let Some(msg)=msg else{break};
                    let msg=msg?;
                    if msg.is_close(){break}
                    if !msg.is_text(){continue}
                    let batch:Vec<Value>=serde_json::from_str(msg.to_text()?)?;
                    let now=tokio::time::Instant::now();
                    if group.add(batch,now){group.until=Some(now)}
                }
                _=outgoing.closed()=>break,
                raw=next_request(&mut incoming,&mut queue)=>{
                    if outgoing.is_closed(){break}
                    let Some(input)=raw? else{break};
                    ensure!(b.ready,"uninitialized session");
                    if input["op"]=="sync.ack" {journal.ack(input["position"].as_u64().context("position")?)?;continue}
                    if input["ack"]==1 {unacked=unacked.saturating_sub(1);socket.send(Message::text(r#"{"ack":1}"#)).await?;continue}
                    let id=input["id"].as_u64().filter(|v|(1..=9007199254740991).contains(v)).context("invalid id")?;
                    if let Some(reply)=b.probe(&input){outgoing.send(reply.to_string()).await?;continue}
                    let op=input["op"].as_str().unwrap_or_default();
                    let chat=input["chat"].as_str().unwrap_or_default();
                    if op=="sync" {
                        let snapshot=Value::Array(b.chats.values().cloned().collect());
                        let data=journal.sync(input["stream"].as_str().unwrap_or_default(),input["after"].as_u64().unwrap_or_default(),&snapshot)?;
                        outgoing.send(json!([{"id":id,"ok":true,"part":true,"data":data}]).to_string()).await?;
                        continue
                    }
                    if matches!(op,"mobile.projects"|"chat.open") && !subscribed{
                        subscribed=true;
                        for (id,topic) in [("models","catalog"),("usage","usage")]{
                            socket.send(Message::text(json!({"id":id,"op":"sub","topic":topic}).to_string())).await?;
                        }
                    }
                    if op=="mobile.projects" {
                        socket.send(Message::text(json!({"id":"projects","op":"sub","topic":"projects"}).to_string())).await?;
                        outgoing.send(json!([{"id":id,"ok":true,"part":true}]).to_string()).await?;
                        continue
                    }
                    let marked=matches!(op,"chat.send"|"upload.send"|"chat.answer") && input.get("command").is_some();
                    let command=input["command"].as_str().unwrap_or_default();
                    if op=="command.status" || marked {
                        let status=journal.status(chat,command)?;
                        if op=="command.status" {
                            if status=="unknown" && journal.valid(command) && b.chats.contains_key(chat) {
                                socket.send(Message::text(journal.probe(&input).to_string())).await?;
                            }else{
                                outgoing.send(json!([{"id":id,"ok":true,"part":true,"data":status}]).to_string()).await?;
                            }
                            continue
                        }
                        if status!="missing" || !journal.claim(chat,command)? {
                            let status=journal.status(chat,command)?;
                            outgoing.send(json!([{"id":id,"ok":status=="accepted","part":true,"status":status}]).to_string()).await?;
                            continue
                        }
                    }
                    if matches!(op,"upload.status"|"upload.part"|"picture.part") {
                        let result=if !b.chats.contains_key(chat){None}
                            else if op=="picture.part"{files.picture(&input)}
                            else if op=="upload.status"{files.offset(&input).map(Value::from)}
                            else {files.part(&input).map(Value::from)};
                        outgoing.send(json!([{"id":id,"ok":result.is_some(),"part":true,"data":result}]).to_string()).await?;
                        continue
                    }
                    let call=b.request(&input).and_then(|mut call|{
                        if call["op"]=="chat.send" && (op=="upload.send" || !input["upload"].is_null()){
                            call["files"]=json!([files.save(&input)?]);
                        }
                        Some(call)
                    });
                    let Some(mut call)=call else{
                        if marked {
                            let mut reply=json!({"ok":false,"part":true});
                            journal.tag(&input,&mut reply,false);
                            journal.complete(&mut reply)?;
                            outgoing.send(json!([reply]).to_string()).await?;
                            continue
                        }
                        outgoing.send(json!([{"id":id,"ok":false}]).to_string()).await?;
                        continue
                    };
                    if marked {journal.tag(&input,&mut call,false)}
                    if op=="unsub"{files.drop_chat(chat)}
                    socket.send(Message::text(call.to_string())).await?;
                }
            }
        }
        Ok::<(),anyhow::Error>(())
    }.await;
    if !outgoing.is_closed() || !journal.current()? {
        return active;
    }
    drop((incoming, queue, b, files));
    group.frames += unacked;
    let allowed = || {
        super::read("mobile.json").is_ok_and(|s| {
            s["enabled"] == true
                && s["generation"] == generation
                && rows(&s["devices"]).iter().any(|d| d["id"] == device)
        })
    };
    if let Ok(result) = tokio::time::timeout(
        OFFLINE_GRACE,
        capture(&mut socket, &mut journal, group, allowed),
    )
    .await
    {
        result?;
    }
    Ok(())
}

const OFFLINE_GRACE: Duration = Duration::from_secs(120);
static OFFLINE_SLOTS: tokio::sync::Semaphore = tokio::sync::Semaphore::const_new(24);

// Once the phone goes away the only messages back to the engine are credits.
async fn capture<S: tokio::io::AsyncRead + tokio::io::AsyncWrite + Unpin>(
    socket: &mut tokio_tungstenite::WebSocketStream<S>,
    journal: &mut Journal,
    mut batch: Batch,
    allowed: impl Fn() -> bool,
) -> Result<()> {
    let Ok(_slot) = OFFLINE_SLOTS.try_acquire() else {
        return Ok(());
    };
    let mut poll = tokio::time::interval(Duration::from_millis(250));
    let mut bridge = Bridge::default();
    while allowed() && journal.current()? {
        for m in &mut batch.messages {
            journal.complete(m)?;
            bridge.update(m);
        }
        journal.record(&mut batch.messages)?;
        for _ in 0..batch.frames {
            socket.send(Message::text(r#"{"ack":1}"#)).await?;
        }
        batch = Batch::default();
        tokio::select! {
            _=poll.tick()=>continue,
            msg=socket.next()=>{
                let Some(msg)=msg else{break};
                let msg=msg?;
                if msg.is_close(){break}
                if !msg.is_text(){continue}
                batch.messages=serde_json::from_str(msg.to_text()?)?;
                batch.frames=1;
            }
        }
    }
    Ok(())
}

// Only colour values from the desktop are allowed on this wire.
fn palette() -> Value {
    let base = crate::setup::app();
    let read = |file: &str| {
        std::fs::read(base.join(file))
            .ok()
            .and_then(|buf| serde_json::from_slice::<Value>(&buf).ok())
            .unwrap_or_default()
    };
    let safe = |s: &str| {
        !s.is_empty()
            && s.len() <= 128
            && !s.starts_with('.')
            && s.chars().all(|c| c.is_alphanumeric() || "._- ".contains(c))
    };
    let shared = read("shared.json");
    let Some(layout) = shared["layout"].as_str().filter(|v| safe(v)) else {
        return Value::Null;
    };
    let spec = read(&format!("layouts/{layout}.json"));
    let state = read(&format!("layouts/.state/{layout}.json"));
    let settings = read("settings.json");
    let light = settings["appearance"] == "light";
    let mode = if light { "light" } else { "dark" };
    let pick = |v: &Value| v.as_str().or(v[mode].as_str()).map(str::to_owned);
    let name =
        if state["file"].is_null() || pick(&state["file"]["theme"]) == pick(&spec["theme"]) {
            pick(&state["theme"])
        } else {
            None
        }
        .or_else(|| pick(&spec["theme"]))
        .or_else(|| pick(&settings["theme"]))
        .unwrap_or_else(|| {
            if light {
                "paper".into()
            } else {
                "graphite".into()
            }
        });
    if !safe(&name) {
        return Value::Null;
    }
    let theme = read(&format!("themes/{name}.json"));
    let mut colors = json!({});
    for (field, key, fallback) in [
        ("chrome", "chrome", &theme["background"]),
        ("surface", "surface", &theme["background"]),
        ("raised", "raised", &theme["selection"]),
        ("hover", "hover", &Value::Null),
        ("border", "border", &Value::Null),
        ("fg", "foreground", &theme["foreground"]),
        ("muted", "muted", &Value::Null),
        ("accent", "accent", &theme["ansi"][4]),
        ("solid", "solid", &Value::Null),
        ("inverse", "solid_foreground", &Value::Null),
        ("working", "working", &Value::Null),
        ("blocked", "blocked", &Value::Null),
        ("done", "done", &Value::Null),
        ("selected", "selected", &Value::Null),
        ("red", "", &theme["ansi"][1]),
        ("green", "", &theme["ansi"][2]),
        ("orange", "", &theme["ansi"][3]),
        ("blue", "", &theme["ansi"][4]),
    ] {
        let value = [&spec, &settings, &theme]
            .iter()
            .find_map(|s| s["colors"].get(key))
            .unwrap_or(fallback);
        if let Some(hex) = value.as_str().and_then(|v| v.strip_prefix('#'))
            && matches!(hex.len(), 6 | 8)
            && hex.bytes().all(|c| c.is_ascii_hexdigit())
        {
            colors[field] = value.clone()
        }
    }
    json!({"base":if name=="paper" || light && !matches!(name.as_str(),"ink"|"graphite"|"moss") {"paper"}else{"graphite"},"colors":colors})
}
mod journal;
use journal::Journal;

async fn next_request(rx: &mut Receiver<String>, queue: &mut Vec<Value>) -> Result<Option<Value>> {
    if queue.is_empty() {
        let Some(raw) = rx.recv().await else {
            return Ok(None);
        };
        queue.push(serde_json::from_str(&raw)?);
    }
    while queue.len() < 5
        && let Ok(raw) = rx.try_recv()
    {
        queue.push(serde_json::from_str(&raw)?);
    }
    // Stop and approvals can pass reads and chunks, never earlier commands.
    let first = queue.iter().position(|v| {
        !matches!(
            v["op"].as_str(),
            Some("upload.part" | "picture.part" | "chat.history")
        )
    });
    let index = first
        .filter(|i| matches!(queue[*i]["op"].as_str(), Some("chat.stop" | "chat.answer")))
        .unwrap_or(0);
    Ok(Some(queue.remove(index)))
}

#[derive(Default)]
struct Batch {
    messages: Vec<Value>,
    until: Option<tokio::time::Instant>,
    frames: usize,
}
impl Batch {
    fn add(&mut self, mut values: Vec<Value>, now: tokio::time::Instant) -> bool {
        let flush = values.iter().any(|v| {
            v["data"]["item"]["kind"] != "text" && v["data"]["state"]["status"] != "working"
        });
        self.until.get_or_insert(now + Duration::from_millis(24));
        self.messages.append(&mut values);
        self.frames += 1;
        flush
    }
}
