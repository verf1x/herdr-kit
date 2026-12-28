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
    let mut b = paired();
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
