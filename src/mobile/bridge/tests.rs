use super::*;
fn paired() -> Bridge {
    let mut b = Bridge::default();
    b.update(&mut json!({"id":0,"ok":true,"data":[{"id":"shop","open":1,"agent":"example","cwd":"shop","model":"standard"}]}));
    b
}
#[test]
fn phone_may_only_send_text_to_open_threads() {
    let mut b = paired();
    let mut call = json!({"id":2,"op":"chat.send","chat":"shop","text":"go","files":["secret"],"instead":"other"});
    assert_eq!(
        b.request(&call),
        Some(json!({"id":2,"op":"chat.send","chat":"shop","text":"go","later":true}))
    );
    for op in ["files.read", "chat.set", "kit", "sub", "web.start"] {
        call["op"] = op.into();
        assert!(b.request(&call).is_none());
    }
    call["op"] = "chat.send".into();
    b.update(&mut json!({"ev":"chats","data":{"one":{"id":"shop","open":false}}}));
    assert!(b.request(&call).is_none());
}
#[test]
fn only_advertised_options_and_server_owned_directories() {
    let mut b = paired();
    let mut catalog = json!({"id":"models","data":{"example":{"private":"secret","modes":[{"id":"ask"}],"models":[{"id":"standard","efforts":["low"]}]}}});
    b.update(&mut catalog);
    assert_eq!(catalog["ev"], "mobile.models");
    assert!(catalog["data"]["example"]["private"].is_null());
    let mut call =
        json!({"id":3,"op":"chat.access","agent":"example","chat":"shop","value":"full"});
    assert!(b.request(&call).is_none());
    call["value"] = "ask".into();
    assert_eq!(b.request(&call).unwrap()["mode"], "ask");
    call["op"] = "chat.new".into();
    call["cwd"] = "override".into();
    assert_eq!(b.request(&call).unwrap()["cwd"], "shop");
}
#[test]
fn history_is_bounded_and_scoped() {
    let b = paired();
    let mut call =
        json!({"id":3,"op":"chat.history","chat":"shop","before":"cursor","limit":999999});
    assert_eq!(b.request(&call).unwrap()["limit"], 120);
    call["before"] = json!("");
    assert!(b.request(&call).is_none());
}
#[test]
fn attachment_parts_are_bound_to_the_selected_chat_and_token() {
    let mut files = Files::default();
    let mut p = json!({"name":"../../name.png","token":"t","chat":"shop","offset":0,"size":2,"data":"aGk="});
    assert_eq!(files.part(&p), Some(2));
    p["chat"] = "other".into();
    assert!(files.finish(&p).is_none());
    p["chat"] = "shop".into();
    assert_eq!(files.finish(&p).unwrap().1, b"hi");
    assert!(files.finish(&p).is_none());
}
#[test]
fn only_announced_images_survive_until_the_next_snapshot() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("photo.png");
    std::fs::write(&file, b"\x89PNG\r\n\x1a\n12345678").unwrap();
    let mut files = Files::default();
    let mut data = json!({"snapshot":{"items":[{"id":"a","files":[{"image":true,"path":file}]}]}});
    files.collect("shop", dir.path(), &mut data);
    let key = &data["snapshot"]["items"][0]["mobilePictures"][0]["key"];
    let p = json!({"chat":"shop","item":"a","offset":0,"key":key});
    assert!(files.picture(&p).is_some());
    files.collect("shop", dir.path(), &mut json!({"snapshot":{"items":[]}}));
    assert!(files.picture(&p).is_none());
}
#[test]
fn reconnect_probe_does_not_consume_engine_credit() {
    assert_eq!(
        paired().probe(&json!({"id":4,"op":"ping"})),
        Some(json!([{"id":4,"ok":true,"part":true}]))
    );
}
#[test]
fn image_links_support_spaces_but_never_leave_the_project() {
    let dir = tempfile::tempdir().unwrap();
    let file = dir.path().join("two words.png");
    std::fs::write(&file, b"\x89PNG\r\n\x1a\n12345678").unwrap();
    let mut files = Files::default();
    let mut data = json!({"item":{"kind":"text","id":"a","text":"![ok](two%20words.png) ![bad](../two%20words.png)"}});
    files.collect("shop", dir.path(), &mut data);
    assert_eq!(rows(&data["item"]["mobilePictures"]).len(), 1);
    assert_eq!(data["item"]["mobilePictures"][0]["link"], "two%20words.png");
}

#[test]
fn command_claim_survives_lost_reply_and_gateway_restart() -> Result<()> {
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let command = format!("{}-send", crate::mobile::now());
    let db = Journal::open(&path, "phone")?;
    assert!(db.claim("shop", &command)?);
    drop(db);
    let db = Journal::open(&path, "phone")?;
    assert!(!db.claim("shop", &command)?);
    assert_eq!(db.status("shop", &command)?, "unknown");
    assert!(Journal::open(&path, "tablet")?.claim("shop", &command)?);
    Ok(())
}

#[test]
fn racing_sends_dispatch_once_and_only_positive_engine_evidence_resolves_unknown() -> Result<()> {
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let command = format!("{}-send", crate::mobile::now());
    let db = Journal::open(&path, "phone")?;
    let second = Journal::open(&path, "phone")?;
    let (a, b) = std::thread::scope(|s| {
        let key = &command;
        let other = s.spawn(move || second.claim("shop", key));
        (db.claim("shop", key), other.join().unwrap())
    });
    assert_ne!(a?, b?);
    assert!(!db.claim("shop", "1-expired")?);
    assert_eq!(db.status("shop", "1-expired")?, "unknown");
    let request = json!({"id":8,"op":"command.status","command":command,"chat":"shop"});
    let mut check = db.probe(&request);
    assert_eq!(check["op"], "chat.sent");
    let mut reply = json!({"id":check["id"],"ok":true,"data":false});
    db.complete(&mut reply)?;
    assert_eq!(reply["data"], "unknown");
    check = db.probe(&request);
    let mut reply = json!({"id":check["id"],"ok":true,"data":true});
    db.complete(&mut reply)?;
    assert_eq!(reply["data"], "accepted");
    assert_eq!(
        Journal::open(&path, "phone")?.status("shop", &command)?,
        "accepted"
    );
    Ok(())
}

#[test]
fn reconnect_replays_only_unapplied_events_and_recovers_from_a_gap() -> Result<()> {
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let snapshot = json!([{"id":"shop","open":true}]);
    let mut db = Journal::open(&path, "phone")?;
    db.sync("tab", 0, &snapshot)?;
    let mut events: Vec<_> = (1..=1600)
        .map(|i| json!({"ev":"chat:shop","data":{"n":i}}))
        .collect();
    db.record(&mut events)?;
    db.ack(1520)?;
    drop(db);
    let mut db = Journal::open(&path, "phone")?;
    let reply = db.sync("tab", 1520, &snapshot)?;
    assert_eq!(reply["position"], 1600);
    assert_eq!(rows(&reply["events"]), &events[1520..]);
    assert_eq!(db.sync("other", 0, &snapshot)?["position"], 0);
    let gap = db.sync("tab", 1601, &snapshot)?;
    assert_eq!(gap["snapshot"], snapshot);
    assert_eq!(gap["events"], json!([]));
    let mut next = json!({"ev":"chats","data":{"one":{"id":"shop","open":false}}});
    db.record(std::slice::from_mut(&mut next))?;
    assert_eq!(db.sync("tab", 1600, &snapshot)?["events"], json!([next]));
    Ok(())
}

#[tokio::test]
async fn stop_overtakes_background_work_without_reordering_writes() -> Result<()> {
    let (tx, mut rx) = tokio::sync::mpsc::channel(5);
    for op in [
        "upload.part",
        "chat.history",
        "chat.stop",
        "chat.send",
        "chat.stop",
    ] {
        tx.send(json!({"op":op}).to_string()).await?;
    }
    let mut queue = vec![];
    for expected in [
        "chat.stop",
        "upload.part",
        "chat.history",
        "chat.send",
        "chat.stop",
    ] {
        assert_eq!(
            next_request(&mut rx, &mut queue).await?.unwrap()["op"],
            expected
        );
    }
    Ok(())
}

#[test]
fn text_batches_close_before_completion() {
    let mut group = Batch::default();
    let item = json!({"ev":"chat:shop","data":{"item":{"kind":"text"}}});
    let done = json!({"ev":"chat:shop","data":{"state":{"status":"idle"}}});
    let start = tokio::time::Instant::now();
    assert!(!group.add(vec![item.clone()], start));
    assert!(!group.add(vec![item.clone()], start + Duration::from_millis(12)));
    assert_eq!(group.until.unwrap() - start, Duration::from_millis(24));
    assert!(group.add(vec![done.clone()], start + Duration::from_millis(16)));
    assert_eq!(group.messages, vec![item.clone(), item, done]);
}

#[test]
fn old_streams_fall_back_to_snapshot_without_reopening_commands() -> Result<()> {
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let snapshot = json!([{"id":"shop"}]);
    let mut db = Journal::open(&path, "phone")?;
    let command = format!("{}-send", crate::mobile::now());
    assert!(db.claim("shop", &command)?);
    db.sync("tab", 0, &snapshot)?;
    db.record(&mut [json!({"ev":"mobile.models","id":"models","data":{"shop":{}}})])?;
    let replay = db.sync("tab", 0, &snapshot)?;
    assert_eq!(
        replay["events"],
        json!([{"ev":"mobile.models","seq":1,"data":{"shop":{}}}])
    );
    drop(db);
    let mut db = Journal::with_clock(&path, "phone", || crate::mobile::now() + 8 * 86400000)?;
    let gap = db.sync("tab", 0, &snapshot)?;
    assert_eq!(gap["snapshot"], snapshot);
    assert_eq!(gap["position"], 1);
    assert!(!db.claim("shop", &command)?);
    drop(db);
    let db = Journal::with_clock(&path, "phone", || crate::mobile::now() + 31 * 86400000)?;
    assert!(!db.claim("shop", &command)?);
    assert_eq!(db.status("shop", &command)?, "unknown");
    Ok(())
}

#[test]
fn command_age_never_rewinds_after_clock_correction() -> Result<()> {
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let command = format!("{}-send", crate::mobile::now());
    assert!(Journal::open(&path, "phone")?.claim("shop", &command)?);
    drop(Journal::with_clock(&path, "phone", || {
        crate::mobile::now() + 31 * 86400000
    })?);
    let db = Journal::open(&path, "phone")?;
    assert_eq!(db.status("shop", &command)?, "unknown");
    assert!(!db.claim("shop", &command)?);
    Ok(())
}

#[test]
fn picture_handles_do_not_survive_the_session() -> Result<()> {
    let root = tempfile::tempdir()?;
    let mut db = Journal::open(&root.path().join("journal"), "phone")?;
    db.sync("tab", 0, &json!([]))?;
    let mut event =
        json!({"ev":"chat:shop","data":{"item":{"text":"shop","mobilePictures":[{"key":"old"}]}}});
    db.record(std::slice::from_mut(&mut event))?;
    assert_eq!(event["data"]["item"]["mobilePictures"][0]["key"], "old");
    let replay = db.sync("tab", 0, &json!([]))?;
    assert_eq!(replay["events"][0]["data"]["item"], json!({"text":"shop"}));
    Ok(())
}

#[cfg(unix)]
#[test]
fn journal_is_private() -> Result<()> {
    use std::os::unix::fs::PermissionsExt;
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let _db = Journal::open(&path, "phone")?;
    assert_eq!(path.metadata()?.permissions().mode() & 0o777, 0o600);
    Ok(())
}

#[tokio::test]
async fn offline_subscription_yields_to_the_reconnecting_tab() -> Result<()> {
    use tokio_tungstenite::{WebSocketStream, tungstenite::protocol::Role};
    let root = tempfile::tempdir()?;
    let path = root.path().join("journal");
    let mut db = Journal::open(&path, "phone")?;
    db.sync("tab", 0, &Value::Null)?;
    let (a, b) = tokio::io::duplex(8192);
    let mut engine = WebSocketStream::from_raw_socket(a, Role::Server, None).await;
    let mut socket = WebSocketStream::from_raw_socket(b, Role::Client, None).await;
    let task =
        tokio::spawn(async move { capture(&mut socket, &mut db, Batch::default(), || true).await });
    let event = json!({"ev":"chat:shop","data":{"n":1}});
    engine
        .send(Message::text(json!([event]).to_string()))
        .await?;
    let ack = tokio::time::timeout(Duration::from_secs(2), engine.next())
        .await?
        .context("closed")??;
    assert_eq!(ack.to_text()?, r#"{"ack":1}"#);
    let mut next = Journal::open(&path, "phone")?;
    let reply = next.sync("tab", 0, &Value::Null)?;
    assert_eq!(reply["events"][0]["data"], event["data"]);
    tokio::time::timeout(Duration::from_secs(2), task).await???;
    assert_eq!(next.sync("tab", 1, &Value::Null)?["events"], json!([]));
    Ok(())
}

#[test]
fn shared_phone_requests_match_engine_calls() {
    let cases: Value =
        serde_json::from_str(include_str!("../../../mobile/protocol-examples.json")).unwrap();
    for c in cases.as_array().unwrap() {
        let b = paired();
        assert_eq!(b.request(&c["send"]).unwrap(), c["engine"]);
    }
}
#[test]
fn first_thread_and_transfers_use_desktop_choices() {
    let mut b = paired();
    b.chats.clear();
    b.update(&mut json!({"id":"projects","data":{"added":["shop"],"hidden":["site"]}}));
    b.update(&mut json!({"id":"models","data":{"example":{"models":[{"id":"standard","efforts":["low"]}]}}}));
    let mut call = json!({"op":"chat.new","id":9,"project":"shop","agent":"example","model":"standard","effort":"low","cwd":"site","session":"bad"});
    let new = b.request(&call).unwrap();
    assert_eq!(new["cwd"], "shop");
    assert!(new.get("session").is_none());
    call["project"] = "site".into();
    assert!(b.request(&call).is_none());
    call["project"] = "shop".into();
    call["effort"] = "unknown".into();
    assert!(b.request(&call).is_none());
    let mut task = json!({"op":"chat.transfer","id":10,"chat":"shop","kind":"report","agent":"example","text":"go","worktree":true});
    assert!(b.request(&task).is_none());
    b.remember(&json!({"id":"shop","open":true}));
    assert!(b.request(&task).unwrap().get("worktree").is_none());
    task["kind"] = "handoff".into();
    assert_eq!(b.request(&task).unwrap()["kind"], "handoff");
    assert_eq!(
        b.request(&json!({"op":"chat.open","id":11,"chat":"shop","limit":50}))
            .unwrap()["limit"],
        50
    );
}
