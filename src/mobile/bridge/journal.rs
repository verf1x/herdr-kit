//! One claim per pairing, even when two sockets race a retry.
use crate::mobile::now;
use anyhow::{Result, ensure};
use rusqlite::{Connection, params};
use serde_json::{Value, json};
use std::path::Path;

const DAY: u64 = 86_400_000;
const EVENT_RETENTION: u64 = 7 * DAY;
const COMMAND_RETENTION: u64 = 30 * DAY;

pub(super) fn database(path: &Path) -> Result<Connection> {
    #[cfg(unix)]
    {
        use std::{
            fs::{OpenOptions, Permissions},
            os::unix::fs::{OpenOptionsExt, PermissionsExt},
        };
        let file = OpenOptions::new()
            .create(true)
            .truncate(false)
            .write(true)
            .mode(0o600)
            .open(path)?;
        if file.metadata()?.permissions().mode() & 0o077 != 0 {
            file.set_permissions(Permissions::from_mode(0o600))?;
        }
    }
    Ok(Connection::open(path)?)
}

#[derive(serde::Serialize, serde::Deserialize)]
struct CommandId {
    id: Value,
    chat: String,
    command: String,
    probe: bool,
}

pub(super) struct Journal {
    db: Connection,
    clock: fn() -> u64,
    device: String,
    stream: Option<String>,
    owner: String,
}
impl Journal {
    pub fn open(path: &Path, device: &str) -> Result<Self> {
        Self::with_clock(path, device, now)
    }
    pub fn with_clock(path: &Path, device: &str, clock: fn() -> u64) -> Result<Self> {
        let db = database(path)?;
        // Keep the purge cutoff across clock corrections. Removed claims must stay closed.
        db.execute_batch("PRAGMA journal_mode=WAL; PRAGMA synchronous=FULL;
 CREATE TABLE IF NOT EXISTS watermark (id INTEGER PRIMARY KEY, expired INTEGER);
 INSERT OR IGNORE INTO watermark VALUES(1,0);
 CREATE TABLE IF NOT EXISTS streams(device TEXT, stream TEXT, head INTEGER, applied INTEGER, PRIMARY KEY(device,stream));
 CREATE TABLE IF NOT EXISTS owners(device TEXT, stream TEXT, owner TEXT, PRIMARY KEY(device,stream));
 CREATE TABLE IF NOT EXISTS events(offset INTEGER PRIMARY KEY, device TEXT, stream TEXT, seq INTEGER, time INTEGER, body TEXT, UNIQUE(device,stream,seq));
 CREATE INDEX IF NOT EXISTS age ON events(time);
 CREATE TABLE IF NOT EXISTS commands(device TEXT, command TEXT, chat TEXT, status TEXT, expires INTEGER, PRIMARY KEY(device, command));
 CREATE INDEX IF NOT EXISTS expiration ON commands(expires);")?;
        let time = clock();
        db.execute(
            "UPDATE watermark SET expired=max(expired,?) WHERE id=1",
            [time],
        )?;
        db.execute("DELETE FROM commands WHERE expires < ?", [time])?;
        db.execute(
            "DELETE FROM events WHERE time < ?",
            [time.saturating_sub(EVENT_RETENTION)],
        )?;
        Ok(Self {
            db,
            clock,
            stream: None,
            owner: uuid::Uuid::new_v4().to_string(),
            device: device.into(),
        })
    }
    fn expiry(&self, command: &str) -> Option<u64> {
        let (issued, key) = command.split_once('-')?;
        let issued = issued.parse::<u64>().ok()?;
        let time = (self.clock)();
        (command.len() <= 128
            && !key.is_empty()
            && issued >= time.saturating_sub(COMMAND_RETENTION)
            && issued <= time + DAY)
            .then(|| issued + COMMAND_RETENTION)
    }
    pub fn valid(&self, command: &str) -> bool {
        self.expiry(command).is_some()
    }
    pub fn claim(&self, chat: &str, command: &str) -> Result<bool> {
        let Some(expiry) = self.expiry(command) else {
            return Ok(false);
        };
        Ok(self.db.execute(
            "INSERT INTO commands SELECT ?1,?2,?3,'unknown',?4 FROM watermark WHERE id=1 AND expired<=?4 ON CONFLICT DO NOTHING",
            params![self.device, command, chat, expiry],
        )? == 1)
    }
    pub fn status(&self, chat: &str, command: &str) -> Result<String> {
        let Some(expiry) = self.expiry(command) else {
            return Ok("unknown".into());
        };
        Ok(self.db.query_row(
            "SELECT CASE WHEN expired > ?1 THEN 'unknown'
             WHEN chat IS NULL THEN 'missing' WHEN chat=?2 THEN status ELSE 'unknown' END
             FROM watermark LEFT JOIN commands ON device=?3 AND command=?4 WHERE id=1",
            params![expiry, chat, self.device, command],
            |row| row.get(0),
        )?)
    }
}

impl Journal {
    pub fn tag(&self, input: &Value, call: &mut Value, probe: bool) {
        call["id"] = json!(CommandId {
            id: input["id"].clone(),
            chat: input["chat"].as_str().unwrap_or_default().into(),
            command: input["command"].as_str().unwrap_or_default().into(),
            probe
        });
        call["mark"] = format!(
            "mobile:{}:{}",
            self.device,
            input["command"].as_str().unwrap_or_default()
        )
        .into();
    }
    pub fn probe(&self, input: &Value) -> Value {
        let mut call = json!({"op":"chat.sent","chat":input["chat"]});
        self.tag(input, &mut call, true);
        call
    }
    pub fn complete(&self, reply: &mut Value) -> Result<()> {
        if !reply["id"].is_object() {
            return Ok(());
        }
        let CommandId {
            id,
            chat,
            command,
            probe,
        } = serde_json::from_value(reply["id"].take())?;
        let success = reply["ok"] == true && (!probe || reply["data"] == true);
        if !probe || success {
            self.db.execute("UPDATE commands SET status=? WHERE device=? AND command=? AND chat=? AND status='unknown'",params![if success{"accepted"}else{"error"},self.device,command,chat])?;
        }
        let status = self.status(&chat, &command)?;
        if probe {
            *reply = json!({"id":id,"ok":true,"data":status});
        } else {
            reply["id"] = id;
            reply["status"] = status.into();
        }
        Ok(())
    }
}
const MAX_BYTES: i64 = 32 * 1024 * 1024;
const REPLAY_BYTES: usize = 4 * 1024 * 1024;
impl Journal {
    pub fn sync(&mut self, stream: &str, after: u64, snapshot: &Value) -> Result<Value> {
        ensure!(stream.len() <= 64 && after <= 9007199254740991);
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        tx.execute(
            "INSERT OR IGNORE INTO streams VALUES(?,?,0,0)",
            params![self.device, stream],
        )?;
        tx.execute(
            "INSERT OR REPLACE INTO owners VALUES(?,?,?)",
            params![self.device, stream, self.owner],
        )?;
        let head: u64 = tx.query_row(
            "SELECT head FROM streams WHERE device=? AND stream=?",
            params![self.device, stream],
            |r| r.get(0),
        )?;
        let mut events = vec![];
        let mut bytes = 0;
        {
            let mut stmt=tx.prepare("SELECT seq,body FROM events WHERE device=? AND stream=? AND seq>? AND time>=? ORDER BY seq")?;
            let mut rows = stmt.query(params![
                self.device,
                stream,
                after,
                (self.clock)().saturating_sub(EVENT_RETENTION)
            ])?;
            while let Some(row) = rows.next()? {
                let seq: u64 = row.get(0)?;
                let body: String = row.get(1)?;
                bytes += body.len() + 1;
                if seq != after + events.len() as u64 + 1 || bytes > REPLAY_BYTES {
                    break;
                }
                events.push(serde_json::from_str::<Value>(&body)?);
            }
        }
        tx.commit()?;
        self.stream = Some(stream.to_owned());
        if head != after + events.len() as u64 {
            return Ok(json!({"position":head,"snapshot":snapshot,"events":[]}));
        }
        Ok(json!({"position":head,"snapshot":null,"events":events}))
    }
    pub fn ack(&self, position: u64) -> Result<()> {
        if let Some(stream) = &self.stream {
            self.db.execute("UPDATE streams SET applied=?1 WHERE device=?2 AND stream=?3 AND ?1 BETWEEN applied AND head",params![position,self.device,stream])?;
        }
        Ok(())
    }
    pub fn current(&self) -> Result<bool> {
        Ok(self.db.query_row(
            "SELECT EXISTS(SELECT 1 FROM owners WHERE device=? AND stream=? AND owner=?)",
            params![self.device, self.stream, self.owner],
            |r| r.get(0),
        )?)
    }

    pub fn record(&mut self, batch: &mut [Value]) -> Result<()> {
        let Some(stream) = &self.stream else {
            return Ok(());
        };
        if !batch.iter().any(event) {
            return Ok(());
        }
        let tx = self
            .db
            .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)?;
        let mut head: u64 = tx.query_row(
            "SELECT head FROM streams JOIN owners USING(device,stream) WHERE device=? AND stream=? AND owner=?",
 params![self.device,stream,self.owner],|r|r.get(0))?;
        // Byte offsets across streams bound the journal without summing every row per write.
        let mut offset:i64=tx.query_row("SELECT coalesce((SELECT offset + length(CAST(body AS BLOB)) + 1 FROM events ORDER BY offset DESC LIMIT 1),0)",[],|r|r.get(0))?;
        let time = (self.clock)();
        {
            let mut insert = tx.prepare("INSERT INTO events VALUES(?,?,?,?,?,?)")?;
            for m in batch.iter_mut().filter(|m| event(m)) {
                head += 1;
                m["seq"] = head.into();
                let mut replay = json!({"seq":head,"ev":m["ev"],"data":m["data"]});
                // Picture handles belong to this socket. chat.open issues fresh ones.
                if let Some(item) = replay
                    .pointer_mut("/data/item")
                    .and_then(Value::as_object_mut)
                {
                    item.shift_remove("mobilePictures");
                }
                for path in ["/data/snapshot/items", "/data/items"] {
                    if let Some(items) = replay.pointer_mut(path).and_then(Value::as_array_mut) {
                        for item in items.iter_mut().filter_map(Value::as_object_mut) {
                            item.shift_remove("mobilePictures");
                        }
                    }
                }
                let body = replay.to_string();
                insert.execute(params![offset, &self.device, stream, head, time, body])?;
                offset += body.len() as i64 + 1;
            }
        }
        tx.execute(
            "UPDATE streams SET head=? WHERE device=? AND stream=?",
            params![head, self.device, stream],
        )?;
        tx.execute(
            "DELETE FROM events WHERE offset<? OR time<?",
            params![offset - MAX_BYTES, time.saturating_sub(EVENT_RETENTION)],
        )?;
        tx.commit()?;
        Ok(())
    }
}
fn event(m: &Value) -> bool {
    m["ev"].as_str().is_some_and(|ev| {
        matches!(ev, "chats" | "usage" | "mobile.models") || ev.starts_with("chat:")
    })
}
