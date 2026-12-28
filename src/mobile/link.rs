//! One bounded, ordered v2 stream per SSH connection. Only approved sessions
//! own a bridge. A disconnected bridge may keep recording engine events briefly.
use super::{
    secure::{Identity, Keys, route},
    *,
};
use std::{collections::HashMap, future::poll_fn, task::Poll};
use tokio::{
    io::{AsyncBufReadExt, AsyncReadExt, AsyncWriteExt, BufReader},
    sync::mpsc,
    time::{Instant, interval, timeout},
};

const LIMIT: usize = 16 * 1024 * 1024;

// Reserve room for small control messages while a chunk is being persisted.
// The existing four-frame budget for large payloads must not grow.
const CONTROL_SLOTS: usize = 12;
fn enqueue(input: &mpsc::Sender<String>, plain: String) -> Result<()> {
    ensure!(
        plain.len() <= 1024 || input.capacity() > CONTROL_SLOTS,
        "busy"
    );
    input.try_send(plain).map_err(|_| anyhow::anyhow!("busy"))
}

#[cfg(test)]
#[test]
fn a_chunk_and_a_burst_of_snapshot_receipts_share_a_bounded_queue() {
    let (tx, _rx) = mpsc::channel(4 + CONTROL_SLOTS);
    for _ in 0..4 {
        enqueue(&tx, "a".repeat(1025)).unwrap();
    }
    assert!(enqueue(&tx, "a".repeat(1025)).is_err());
    for _ in 0..CONTROL_SLOTS {
        enqueue(&tx, r#"{"ack":1}"#.into()).unwrap();
    }
    assert!(enqueue(&tx, "{}".into()).is_err());
}

struct Bridge {
    // Signal disconnect before the request channel can yield buffered commands.
    output: mpsc::Receiver<String>,
    input: mpsc::Sender<String>,
}

struct Phone {
    hello: Value,
    deadline: Instant,
    offer: Value,
    request: Value,
    keys: Option<Keys>,
    bridge: Option<Bridge>,
}

fn approved<'a>(s: &'a Value, key: &Value) -> Option<&'a Value> {
    s["devices"]
        .as_array()?
        .iter()
        .find(|d| d["public"] == *key && d["id"].is_string())
}

impl Phone {
    fn start(&mut self, s: &Value) -> Result<String> {
        let (input, rx) = mpsc::channel(4 + CONTROL_SLOTS);
        let (tx, output) = mpsc::channel(2);
        let name = s["name"].as_str().unwrap_or("Herdr Kit").to_owned();
        tokio::spawn(bridge::conversation(
            name,
            self.request["id"].as_str().context("device")?.to_owned(),
            s["generation"].clone(),
            rx,
            tx,
        ));
        self.bridge = Some(Bridge { input, output });
        self.keys
            .as_mut()
            .context("keys")?
            .seal(r#"{"ready":true}"#)
    }
    fn receive(
        &mut self,
        s: &Value,
        id: &Identity,
        text: &str,
        busy: bool,
    ) -> Result<Option<String>> {
        if let Some(bridge) = &self.bridge {
            let plain = self.keys.as_mut().context("keys")?.open(text)?;
            enqueue(&bridge.input, plain)?;
            return Ok(None);
        }
        ensure!(self.request.is_null() && text.len() <= 2048);
        let peer: Value = serde_json::from_str(text)?;
        let (keys, pin, proof) = id.accept(
            &self.hello,
            &peer,
            s["origin"].as_str().context("origin")?,
            self.offer["code"].as_str().unwrap_or(""),
        )?;
        self.keys = Some(keys);
        let device = approved(s, &peer["key"]);
        if self.offer.is_null() {
            self.request = device.context("denied")?.clone();
            return self.start(s).map(Some);
        }
        ensure!(device.is_none() && !busy);
        let name = match proof["name"].as_str() {
            Some(n @ ("iPhone" | "iPad" | "Android")) => n,
            _ => "Browser",
        };
        self.request = json!({"name":name,"pin":pin,"id":Uuid::new_v4().to_string(),"public":peer["key"],"offerId":self.offer["id"]});
        self.keys
            .as_mut()
            .context("keys")?
            .seal(r#"{"waiting":true}"#)
            .map(Some)
    }
}

enum Event {
    Frame(Value),
    Output(String, Option<String>),
    Tick,
    Ping,
}

pub(super) async fn run(ssh: &mut Child, generation: &str, id: &Identity) -> Result<()> {
    let mut reader = BufReader::new(ssh.stdout.take().context("stdout")?);
    let mut writer = ssh.stdin.take().context("stdin")?;
    let mut line = Vec::new();
    let mut phones = HashMap::<String, Phone>::new();
    let host = route("host", &id.key);
    let mut sent = None;
    let mut registered = None;
    let mut last = Value::Null;
    let mut alive = true;
    let mut heartbeat = interval(Duration::from_secs(20));
    heartbeat.tick().await;
    let mut tick = interval(Duration::from_millis(250));
    loop {
        let mut bounded = (&mut reader).take((LIMIT + 1 - line.len()) as u64);
        let event = tokio::select! {
            n=bounded.read_until(b'\n',&mut line)=>{
                ensure!(n?>0 && line.last()==Some(&b'\n'));
                let frame=serde_json::from_slice(&line)?;
                line.clear();
                Event::Frame(frame)
            }
            event=poll_fn(|cx|{
                for (session,p) in &mut phones{
                    if let Some(b)=&mut p.bridge && let Poll::Ready(text)=b.output.poll_recv(cx){
                        return Poll::Ready(Event::Output(session.clone(),text));
                    }
                }
                Poll::Pending
            })=>event,
            _=tick.tick()=>Event::Tick,
            _=heartbeat.tick()=>Event::Ping,
        };
        let s = read("mobile.json")?;
        ensure!(s["generation"] == generation && s["enabled"] == true);
        let offer = if current(&s, now()) {
            &s["offer"]
        } else {
            &Value::Null
        };
        let next = offer["code"].as_str().map(|code| route("pair", code));
        let mut out = Vec::new();
        if sent.as_ref() != Some(&next) {
            out.push(json!({"v":2,"route":host,"offer":next}));
            sent = Some(next.clone());
        }
        let mut close = Vec::new();
        for (session, p) in &mut phones {
            let matched = !p.request.is_null()
                && approved(&s, &p.request["public"]).is_some_and(|d| d["id"] == p.request["id"]);
            if p.bridge.is_some() {
                if !matched {
                    close.push((session.clone(), 4003));
                }
            } else if matched {
                out.push(json!({"session":session,"data":p.start(&s)?}));
            } else if (!p.offer.is_null() && p.offer != *offer)
                || (p.request.is_null() && Instant::now() >= p.deadline)
            {
                close.push((session.clone(), 4001));
            }
        }
        for (session, code) in close {
            phones.remove(&session);
            out.push(json!({"session":session,"close":code}));
        }
        let ping = matches!(event, Event::Ping);
        match event {
            Event::Tick => (),
            Event::Ping => {
                ensure!(alive && registered.is_some());
                alive = false;
                out.push(json!({"ping":true}));
            }
            Event::Output(session, text) => {
                if let Some(p) = phones.get_mut(&session) {
                    if let Some(data) = text {
                        out.push(json!({"session":session,"data":p.keys.as_mut().context("keys")?.seal(&data)?}));
                    } else {
                        phones.remove(&session);
                        out.push(json!({"session":session,"close":4010}));
                    }
                }
            }
            Event::Frame(f) if f["pong"] == true => alive = true,
            Event::Frame(f) if f["registered"] == true => {
                if f["offer"] == json!(next) {
                    registered = sent.clone();
                }
            }
            Event::Frame(f) => {
                let session = f["session"].as_str().context("session")?;
                ensure!(session.len() <= 64);
                let busy = phones
                    .values()
                    .any(|p| p.bridge.is_none() && !p.request.is_null());
                if f["open"] == true {
                    if phones.len() >= 24 || phones.contains_key(session) {
                        phones.remove(session);
                        out.push(json!({"session":session,"close":4009}));
                    } else if f["route"] != host && !next.as_ref().is_some_and(|r| f["route"] == *r)
                    {
                        out.push(json!({"session":session,"close":4001}));
                    } else {
                        let hello = id.hello();
                        out.push(json!({"session":session,"data":hello.to_string()}));
                        phones.insert(
                            session.to_owned(),
                            Phone {
                                hello,
                                deadline: Instant::now() + Duration::from_secs(12),
                                offer: if f["route"] == host {
                                    Value::Null
                                } else {
                                    offer.clone()
                                },
                                request: Value::Null,
                                keys: None,
                                bridge: None,
                            },
                        );
                    }
                } else if f["close"] == true {
                    phones.remove(session);
                } else if let Some(p) = phones.get_mut(session) {
                    match p.receive(&s, id, f["data"].as_str().unwrap_or(""), busy) {
                        Ok(Some(data)) => out.push(json!({"session":session,"data":data})),
                        Ok(None) => (),
                        Err(_) => {
                            let code =
                                if p.bridge.is_none() && p.keys.is_some() && p.offer.is_null() {
                                    4003
                                } else if busy && !p.offer.is_null() && p.keys.is_some() {
                                    4009
                                } else {
                                    4001
                                };
                            phones.remove(session);
                            out.push(json!({"session":session,"close":code}));
                        }
                    }
                }
            }
        }
        let pending = phones
            .values()
            .find(|p| p.bridge.is_none() && !p.request.is_null())
            .map(|p| &p.request);
        let connected = phones
            .values()
            .filter(|p| p.bridge.is_some())
            .map(|p| &p.request["id"])
            .collect::<Vec<_>>();
        let live = json!({"online":registered.is_some(),"offerId":if registered==sent{&offer["id"]}else{&Value::Null},"connected":connected,"pending":pending});
        if ping || last != live {
            publish(generation, live.clone())?;
            last = live;
        }
        for frame in out {
            let mut bytes = serde_json::to_vec(&frame)?;
            ensure!(bytes.len() <= LIMIT);
            bytes.push(b'\n');
            timeout(Duration::from_secs(5), writer.write_all(&bytes)).await??;
        }
    }
}
