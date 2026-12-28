//! Opt-in phone access. Only the local CLI changes trust. The disposable gateway
//! owns the SSH worker so a gateway upgrade never restarts an agent.
use crate::{cache, state_dir};
use anyhow::{Context, Result, bail, ensure};
use qrcode::{Color, QrCode};
use serde_json::{Value, json};
use std::{
    fs,
    path::Path,
    process::Stdio,
    time::{Duration, UNIX_EPOCH},
};
use tokio::process::{Child, Command};
use uuid::Uuid;

const TTL: u64 = 10 * 60 * 1000;

fn now() -> u64 {
    UNIX_EPOCH.elapsed().unwrap_or_default().as_millis() as u64
}

fn read(name: &str) -> Result<Value> {
    Ok(serde_json::from_slice(&fs::read(state_dir().join(name))?)?)
}

fn valid(ssh: &str, origin: &str) -> bool {
    let host = regex::Regex::new(r"^(?:[a-zA-Z0-9_][a-zA-Z0-9_.-]*@)?[a-zA-Z0-9][a-zA-Z0-9_.-]*$")
        .unwrap();
    let https = regex::Regex::new(r"^https://[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*(?::([1-9][0-9]{0,4}))?$").unwrap();
    host.is_match(ssh)
        && ssh.len() <= 255
        && origin.len() <= 263
        && https.captures(origin).is_some_and(|c| {
            c.get(1)
                .is_none_or(|p| p.as_str().parse::<u16>().is_ok_and(|n| n != 443))
        })
}

fn configure(s: &mut Value, args: &[String]) -> Result<()> {
    let stdio = args.first().is_some_and(|s| s == "--stdio");
    let args = if stdio { &args[1..] } else { args };
    ensure!(
        (2..=4).contains(&args.len()),
        said!("Enter an SSH host and an HTTPS address")
    );
    let ssh = args[0].trim();
    let origin = args[1].trim().trim_end_matches('/').to_ascii_lowercase();
    let origin = origin.strip_suffix(":443").unwrap_or(&origin);
    ensure!(
        valid(ssh, origin),
        said!("Enter an SSH host and an HTTPS address")
    );
    let name = args
        .get(2)
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("Herdr Kit");
    ensure!(
        name.chars().count() <= 48 && !name.chars().any(char::is_control),
        said!("Use a name of up to 48 characters")
    );
    let key = args.get(3);
    ensure!(
        key.is_none_or(|file| Path::new(file).is_absolute() && Path::new(file).is_file()),
        said!("Choose an existing SSH key file")
    );
    ensure!(
        s["devices"].as_array().is_none_or(Vec::is_empty)
            || (s["origin"] == origin && s["ssh"] == ssh),
        said!("Forget the paired phones before changing the server")
    );
    *s = json!({"ssh":ssh,"stdio":stdio,"origin":origin,"name":name,"keyPath":key,
        "enabled":false,"generation":Uuid::new_v4().to_string(),"devices":s["devices"]});
    Ok(())
}

fn invitation(time: u64) -> Value {
    // Omit both fixed fields of a v4 UUID to keep 80 random bits in 16 symbols.
    let bytes = Uuid::new_v4().into_bytes();
    let code = data_encoding::BASE32_NOPAD.encode(&[&bytes[..6], &bytes[9..13]].concat());
    json!({"id":Uuid::new_v4().to_string(),"expires":time+TTL,"code":code})
}

fn qr(origin: &str, code: &str) -> Result<Vec<String>> {
    let image = QrCode::new(format!("{origin}/#pair={code}"))?;
    Ok(image
        .to_colors()
        .chunks(image.width())
        .map(|row| {
            row.iter()
                .map(|&bit| if bit == Color::Dark { '1' } else { '0' })
                .collect()
        })
        .collect())
}

fn current(s: &Value, time: u64) -> bool {
    s["enabled"] == true
        && s["offer"]["expires"]
            .as_u64()
            .is_some_and(|end| time < end && end <= time + TTL)
}

fn live(s: &Value, time: u64) -> Value {
    if s["enabled"] != true || !crate::relay::held("daemon") {
        return Value::Null;
    }
    let live = read("mobile-live.json").unwrap_or_default();
    if live["generation"] != s["generation"]
        || !live["at"]
            .as_u64()
            .is_some_and(|at| time.abs_diff(at) < 50_000)
        || !read("daemon.json")
            .ok()
            .and_then(|d| d["pid"].as_u64())
            .is_some_and(|pid| live["parent"] == pid.to_string())
    {
        return Value::Null;
    }
    live
}

fn pending<'a>(s: &Value, live: &'a Value, time: u64) -> Option<&'a Value> {
    let p = &live["pending"];
    (current(s, time)
        && live["online"] == true
        && p["offerId"] == s["offer"]["id"]
        && p["id"].is_string())
    .then_some(p)
}

fn status(s: &Value, live: &Value, time: u64) -> Value {
    let enabled = s["enabled"] == true;
    let active = enabled && live["online"] == true;
    let devices = s["devices"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|d| {
            let connected = active
                && live["connected"]
                    .as_array()
                    .is_some_and(|ids| ids.contains(&d["id"]));
            json!({"id":d["id"],"name":d["name"],"created":d["created"],"connected":connected})
        })
        .collect::<Vec<_>>();
    let request =
        pending(s, live, time).map(|p| json!({"id":p["id"],"name":p["name"],"pin":p["pin"]}));
    let offer = current(s, time).then(|| {
        json!({"id":s["offer"]["id"],"expires":s["offer"]["expires"],
        "ready":active && live["offerId"]==s["offer"]["id"]})
    });
    json!({"configured":s["origin"].is_string(),"enabled":enabled,"online":active,
        "origin":s["origin"],"name":s["name"],"devices":devices,"pending":request,"offer":offer,
        "error":if enabled { &live["error"] } else { &Value::Null }})
}

fn change(s: &mut Value, live: &Value, op: &str, args: &[String], time: u64) -> Result<()> {
    if op == "configure" {
        return configure(s, args);
    }
    ensure!(
        s["origin"].is_string(),
        said!("Set up the phone server first")
    );
    match op {
        "on" | "off" => {
            s["generation"] = Uuid::new_v4().to_string().into();
            s["enabled"] = (op == "on").into();
            s["offer"] = Value::Null;
        }
        "pair" => {
            ensure!(s["enabled"] == true, said!("Turn on mobile access first"));
            s["offer"] = invitation(time);
        }
        "cancel" => {
            if args.first().is_none_or(|id| s["offer"]["id"] == *id) {
                s["offer"] = Value::Null;
            }
        }
        "approve" => {
            let p = pending(s, live, time)
                .filter(|p| args.first().is_some_and(|id| p["id"] == *id))
                .context(said!("This pairing request has expired"))?;
            let device = json!({"id":p["id"],"public":p["public"],"name":p["name"],"created":time});
            let devices = s["devices"].as_array_mut().context("devices")?;
            ensure!(
                p["public"].is_string() && !devices.iter().any(|d| d["public"] == p["public"]),
                said!("This pairing request has expired")
            );
            devices.push(device);
            s["offer"] = Value::Null;
        }
        "revoke" => {
            let id = args.first().context("device")?;
            s["devices"]
                .as_array_mut()
                .context("devices")?
                .retain(|d| d["id"] != *id);
        }
        _ => bail!("mobile configure|status|on|off|pair|show|cancel|approve|revoke"),
    }
    Ok(())
}

pub fn cli(args: Vec<String>) -> Result<()> {
    let dir = state_dir();
    fs::create_dir_all(&dir)?;
    let lock = fs::File::create(dir.join("mobile.lock"))?;
    lock.lock()?;
    let path = dir.join("mobile.json");
    let mut s = if path.exists() {
        read("mobile.json")?
    } else {
        json!({"devices":[]})
    };
    let time = now();
    let op = args.first().map(String::as_str).unwrap_or("status");
    if !matches!(op, "status" | "show") {
        crate::lang::take();
        let previous = live(&s, time);
        change(&mut s, &previous, op, &args[1..], time)?;
        cache::write_down(&path, serde_json::to_vec(&s)?)?;
    }
    let mut reply = status(&s, &live(&s, time), time);
    if matches!(op, "pair" | "show") && current(&s, time) {
        let code = s["offer"]["code"].as_str().context("code")?;
        reply["code"] = code.into();
        reply["rows"] = json!(qr(s["origin"].as_str().context("origin")?, code)?);
    }
    println!("{reply}");
    Ok(())
}

mod bridge;
mod link;
mod secure;

fn tunnel(s: &Value) -> Result<Child> {
    let ssh = s["ssh"].as_str().context("ssh")?;
    ensure!(valid(ssh, s["origin"].as_str().context("origin")?));
    let mut cmd = Command::new("ssh");
    #[cfg(windows)]
    cmd.creation_flags(0x08000000);
    cmd.args([
        "-T",
        "-o",
        "StrictHostKeyChecking=yes",
        "-o",
        "BatchMode=yes",
        "-o",
        "ConnectTimeout=12",
        "-o",
        "ForwardAgent=no",
        "-o",
        "ServerAliveInterval=20",
        "-o",
        "ServerAliveCountMax=3",
        "-o",
        "ControlMaster=no",
        "-o",
        "ControlPath=none",
    ]);
    if let Some(path) = s["keyPath"].as_str() {
        cmd.args([
            "-o",
            "IdentitiesOnly=yes",
            "-o",
            "IdentityAgent=none",
            "-i",
            path,
        ]);
    }
    if s["stdio"] == true {
        cmd.args(["-o", "ClearAllForwardings=yes", ssh, "herdr-kit-phone"]);
    } else {
        cmd.args(["-W", "127.0.0.1:18740", ssh]);
    }
    Ok(cmd
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::null())
        .kill_on_drop(true)
        .spawn()?)
}

fn publish(generation: &str, mut live: Value) -> Result<()> {
    live["parent"] = std::process::id().to_string().into();
    live["generation"] = generation.into();
    live["at"] = now().into();
    cache::write(&state_dir().join("mobile-live.json"), live.to_string())
}

pub async fn supervise() {
    use tokio::time::{Instant, sleep};
    let mut previous = Value::Null;
    let mut retry = 1;
    let mut next = Instant::now();
    loop {
        let s = read("mobile.json").unwrap_or_default();
        if s["generation"] != previous {
            previous = s["generation"].clone();
            retry = 1;
            next = Instant::now();
        }
        if let Some(generation) = s["generation"]
            .as_str()
            .filter(|_| s["enabled"] == true && Instant::now() >= next)
        {
            let start = Instant::now();
            let _ = publish(generation, json!({"online":false}));
            let error = match secure::Identity::load() {
                Ok(identity) => {
                    if let Ok(mut ssh) = tunnel(&s) {
                        let _ = link::run(&mut ssh, generation, &identity).await;
                        let _ = ssh.kill().await;
                    }
                    "tunnel"
                }
                Err(_) => "runtime",
            };
            let _ = publish(generation, json!({"online":false,"error":error}));
            retry = if start.elapsed().as_secs() > 30 {
                1
            } else {
                (retry * 2).min(30)
            };
            next = Instant::now() + Duration::from_secs(retry);
        }
        sleep(Duration::from_millis(500)).await;
    }
}
#[cfg(test)]
mod tests {
    use super::*;

    fn setup() -> Value {
        json!({"enabled":true, "origin":"https://shop.example:8743", "ssh":"shop",
            "generation":"before", "devices":[], "offer":invitation(1000)})
    }
    fn waiting(s: &Value) -> Value {
        json!({"online":true,"offerId":s["offer"]["id"],"pending":{
            "id":"request","offerId":s["offer"]["id"],"public":"device-key","pin":"045123","name":"iPhone"
        }})
    }

    #[test]
    fn only_a_host_and_an_https_origin_are_accepted() {
        assert!(valid("shop", "https://shop.example"));
        assert!(valid("kit-link@shop.example", "https://shop.example:8743"));
        for bad in [
            "-F",
            "shop;exit",
            "shop host",
            "shop\n",
            "-oProxyCommand=echo",
            "a@b@shop",
        ] {
            assert!(!valid(bad, "https://shop.example"));
        }
        for bad in [
            "http://shop.example",
            "https://shop.example:65536",
            "https://a@shop.example",
            "https://shop.example/#code",
            "https://shop.example?key",
            "https://shop.example:0",
            "https://shop..example",
        ] {
            assert!(!valid("shop", bad));
        }
    }

    #[test]
    fn only_the_qr_command_discloses_the_code_and_the_code_is_short_lived() {
        let s = setup();
        let code = s["offer"]["code"].as_str().unwrap();
        assert_eq!(code.len(), 16);
        assert!(
            code.chars()
                .all(|c| c.is_ascii_uppercase() || ('2'..='7').contains(&c))
        );
        let rows = qr(s["origin"].as_str().unwrap(), code).unwrap();
        assert!(rows.len() >= 21 && rows.iter().all(|row| row.len() == rows.len()));
        let public = status(&s, &waiting(&s), 1000);
        assert_eq!(public["offer"]["ready"], true);
        assert_eq!(public["pending"]["pin"], "045123");
        for secret in [code, "device-key", "generation", "ssh"] {
            assert!(!public.to_string().contains(secret));
        }
        let expired = status(&s, &waiting(&s), 1000 + TTL);
        assert!(expired["offer"].is_null() && expired["pending"].is_null());
        assert!(!current(&s, 999));
    }

    #[test]
    fn approval_is_scoped_to_one_live_request_and_consumes_the_invitation() {
        let mut s = setup();
        let request = waiting(&s);
        let id = ["request".into()];
        assert!(change(&mut s, &request, "approve", &["other".into()], 1100).is_err());
        assert!(change(&mut s, &request, "approve", &id, 1000 + TTL).is_err());
        assert!(change(&mut s, &Value::Null, "approve", &id, 1100).is_err());
        assert_eq!(s["devices"], json!([]));
        change(&mut s, &request, "approve", &id, 1100).unwrap();
        assert!(s["offer"].is_null());
        assert!(change(&mut s, &request, "approve", &id, 1100).is_err());
        assert_eq!(s["devices"][0]["public"], "device-key");
        let active = json!({"online":true,"connected":["request"]});
        let public = status(&s, &active, 1200);
        assert_eq!(public["devices"][0]["connected"], true);
        assert!(!public.to_string().contains("device-key"));
        change(&mut s, &active, "off", &[], 1300).unwrap();
        assert_ne!(s["generation"], "before");
        assert_eq!(s["devices"].as_array().unwrap().len(), 1);
        assert_eq!(status(&s, &active, 1400)["devices"][0]["connected"], false);
        assert!(change(&mut s, &active, "pair", &[], 1400).is_err());
        change(&mut s, &active, "revoke", &id, 1500).unwrap();
        assert_eq!(s["devices"], json!([]));
    }

    #[test]
    fn stale_views_cannot_approve_or_cancel_a_new_code() {
        let mut s = setup();
        let old = waiting(&s);
        let old_id = old["offerId"].as_str().unwrap().to_string();
        change(&mut s, &old, "pair", &[], 1200).unwrap();
        assert_ne!(s["offer"]["id"], old_id);
        assert!(change(&mut s, &old, "approve", &["request".into()], 1300).is_err());
        change(&mut s, &old, "cancel", &[old_id], 1300).unwrap();
        assert!(current(&s, 1300));
        change(&mut s, &old, "off", &[], 1300).unwrap();
        assert!(s["offer"].is_null());
    }
}
