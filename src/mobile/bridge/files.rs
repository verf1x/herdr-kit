//! Only the engine can mint a picture reference. Upload paths are always local choices.
use super::{Value, json, rows};
use data_encoding::BASE64;
use std::{
    collections::HashMap,
    fs,
    io::{Read, Seek, SeekFrom, Write},
    path::{Component, Path, PathBuf},
    sync::LazyLock,
    time::Instant,
};
use uuid::Uuid;
const PART: usize = 1024 * 1024;
const MAX: usize = 25 * PART;

#[derive(Default)]
pub(super) struct Files {
    pending: Option<Upload>,
    storage: Option<(rusqlite::Connection, String)>,
    refs: HashMap<String, Gallery>,
}
struct Upload {
    chat: String,
    token: String,
    name: String,
    size: usize,
    data: Vec<u8>,
    last: Instant,
}
#[derive(Default)]
struct Gallery {
    live: Vec<Value>,
    rows: HashMap<Value, Vec<Picture>>,
}
struct Picture {
    key: String,
    path: PathBuf,
    root: PathBuf,
}

fn decode(data: &Value, limit: usize) -> Option<Vec<u8>> {
    let encoded = data.as_str()?;
    if encoded.is_empty() || encoded.len() > limit.div_ceil(3) * 4 {
        return None;
    }
    let bytes = BASE64.decode(encoded.as_bytes()).ok()?;
    (bytes.len() <= limit).then_some(bytes)
}

fn picture_path(path: &Path, root: &Path) -> Option<PathBuf> {
    let real = path.canonicalize().ok()?;
    if !root.as_os_str().is_empty() && path.starts_with(root) {
        return real.starts_with(root.canonicalize().ok()?).then_some(real);
    }
    // Outside the project even a parent directory must not redirect the link.
    #[cfg(not(windows))]
    if real != path {
        return None;
    }
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        // canonicalize adds a verbatim prefix on Windows. Check for junctions
        // and symlinks directly instead of comparing different path formats.
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        for component in path.ancestors().filter(|p| p.file_name().is_some()) {
            if fs::symlink_metadata(component).ok()?.file_attributes()
                & FILE_ATTRIBUTE_REPARSE_POINT
                != 0
            {
                return None;
            }
        }
    }
    Some(real)
}

fn local_link(link: &str) -> Option<String> {
    let mut input = link.bytes();
    let mut decoded = Vec::new();
    while let Some(c) = input.next() {
        decoded.push(if c == 37 {
            let pair = [input.next()?, input.next()?];
            u8::from_str_radix(std::str::from_utf8(&pair).ok()?, 16).ok()?
        } else {
            c
        });
    }
    let raw = String::from_utf8(decoded).ok()?;
    let path = raw
        .strip_prefix("file://")
        .filter(|p| p.starts_with('/'))
        .unwrap_or(&raw);
    #[cfg(windows)]
    let path = path
        .strip_prefix('/')
        .filter(|p| p.as_bytes().get(1) == Some(&b':'))
        .unwrap_or(path);
    Some(path.to_owned())
}
impl Files {
    pub(super) fn open(path: &Path, device: &str) -> anyhow::Result<Self> {
        let db = rusqlite::Connection::open(path)?;
        db.pragma_update(None, "journal_mode", "WAL")?;
        db.execute_batch("CREATE TABLE IF NOT EXISTS upload_parts (
            device TEXT, chat TEXT, token TEXT, name TEXT, size INTEGER,
            start INTEGER, bytes BLOB, saved INTEGER, PRIMARY KEY(device,start));
            DELETE FROM upload_parts WHERE device IN
            (SELECT device FROM upload_parts GROUP BY device HAVING MAX(saved)<=unixepoch()-86400);")?;
        Ok(Self {
            storage: Some((db, device.into())),
            ..Default::default()
        })
    }

    pub(super) fn offset(&self, v: &Value) -> Option<usize> {
        let (db, device) = self.storage.as_ref()?;
        db.query_row(
            "SELECT COALESCE(SUM(length(bytes)),0) FROM upload_parts
            WHERE device=? AND chat=? AND token=? AND device IN
            (SELECT device FROM upload_parts GROUP BY device HAVING MAX(saved)>unixepoch()-86400)",
            [device.as_str(), v["chat"].as_str()?, v["token"].as_str()?],
            |r| r.get(0),
        )
        .ok()
    }

    pub(super) fn drop_chat(&mut self, chat: &str) {
        self.refs.remove(chat);
        if self.pending.as_ref().is_some_and(|p| p.chat == chat) {
            self.pending = None
        }
    }
    pub(super) fn expire(&mut self) {
        if self
            .pending
            .as_ref()
            .is_some_and(|p| p.last.elapsed().as_secs() >= 90)
        {
            self.pending = None
        }
    }
    pub(super) fn part(&mut self, v: &Value) -> Option<usize> {
        self.expire();
        let size = usize::try_from(v["size"].as_u64()?).ok()?;
        let offset = usize::try_from(v["offset"].as_u64()?).ok()?;
        let token = v["token"].as_str()?;
        let chat = v["chat"].as_str()?;
        if token.is_empty() || token.len() > 64 || size > MAX || offset >= size {
            return None;
        }
        let bytes = decode(&v["data"], PART)?;
        if bytes.len() != PART.min(size - offset) {
            return None;
        }
        if let Some((db, device)) = &mut self.storage {
            let tx = db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .ok()?;
            let name = v["name"].as_str()?;
            if name.encode_utf16().count() > 512 || !offset.is_multiple_of(PART) {
                return None;
            }
            let current: usize = tx
                .query_row(
                    "SELECT COALESCE(SUM(length(bytes)),0) FROM upload_parts
                WHERE device=? AND chat=? AND token=? AND name=? AND size=?",
                    rusqlite::params![&*device, chat, token, name, size],
                    |r| r.get(0),
                )
                .ok()?;
            if offset < current {
                let same: bool = tx
                    .query_row(
                        "SELECT bytes=? FROM upload_parts WHERE device=? AND start=?",
                        rusqlite::params![bytes, &*device, offset],
                        |r| r.get(0),
                    )
                    .ok()?;
                return same.then_some(offset + bytes.len());
            }
            if current != offset {
                return None;
            }
            if offset == 0 {
                tx.execute("DELETE FROM upload_parts WHERE device=?", [&*device])
                    .ok()?;
            }
            tx.execute(
                "INSERT INTO upload_parts VALUES(?,?,?,?,?,?,?,unixepoch())",
                rusqlite::params![&*device, chat, token, name, size, offset, bytes],
            )
            .ok()?;
            tx.commit().ok()?;
            return Some(offset + bytes.len());
        }
        if offset == 0 {
            let name = v["name"].as_str()?;
            if name.encode_utf16().count() > 512 {
                return None;
            }
            self.pending = Some(Upload {
                chat: chat.into(),
                token: token.into(),
                name: name.into(),
                size,
                data: Vec::new(),
                last: Instant::now(),
            });
        }
        let p = self.pending.as_mut()?;
        if p.token != token || p.chat != chat || p.size != size || p.data.len() != offset {
            return None;
        }
        p.last = Instant::now();
        p.data.extend(bytes);
        Some(p.data.len())
    }
    pub(super) fn finish(&mut self, v: &Value) -> Option<(String, Vec<u8>)> {
        self.expire();
        if let Some((db, device)) = &mut self.storage {
            let tx = db
                .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
                .ok()?;
            let (name,size):(String,usize)=tx.query_row("SELECT name,size FROM upload_parts
                WHERE device=? AND chat=? AND token=? AND saved>unixepoch()-86400 ORDER BY saved DESC LIMIT 1",
                [device.as_str(),v["chat"].as_str()?,v["token"].as_str()?],|r|Ok((r.get(0)?,r.get(1)?))).ok()?;
            let mut data = Vec::new();
            {
                let mut stmt = tx
                    .prepare("SELECT bytes FROM upload_parts WHERE device=? ORDER BY start")
                    .ok()?;
                let mut parts = stmt.query([&*device]).ok()?;
                while let Some(row) = parts.next().ok()? {
                    data.extend_from_slice(row.get_ref(0).ok()?.as_blob().ok()?);
                }
            }
            if data.len() != size {
                return None;
            }
            tx.execute("DELETE FROM upload_parts WHERE device=?", [&*device])
                .ok()?;
            tx.commit().ok()?;
            return Some((name, data));
        }
        let p = self.pending.as_ref()?;
        if p.chat != v["chat"].as_str()?
            || p.token != v["token"].as_str()?
            || p.data.len() != p.size
        {
            return None;
        }
        let p = self.pending.take()?;
        Some((p.name, p.data))
    }
    pub(super) fn save(&mut self, v: &Value) -> Option<PathBuf> {
        let (raw, bytes) = if v["op"] == "upload.send" {
            self.finish(v)?
        } else {
            (
                v["upload"]["name"].as_str()?.to_owned(),
                decode(&v["upload"]["data"], 5 * PART)?,
            )
        };
        let name = raw
            .chars()
            .rev()
            .take(60)
            .map(|c| {
                if c.is_alphanumeric() || "._ -".contains(c) {
                    c
                } else {
                    '_'
                }
            })
            .collect::<Vec<_>>()
            .into_iter()
            .rev()
            .collect::<String>();
        let name = name.trim_end_matches(['.', ' ']);
        if name.is_empty() {
            return None;
        }
        let dir = crate::state_dir().join("pasted");
        fs::create_dir_all(&dir).ok()?;
        let path = dir.join(format!("{}-{name}", Uuid::new_v4().simple()));
        let mut opts = fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut file = opts.write(true).create_new(true).open(&path).ok()?;
        if file.write_all(&bytes).is_err() {
            drop(file);
            let _ = fs::remove_file(&path);
            return None;
        }
        Some(path)
    }
    pub(super) fn collect(&mut self, chat: &str, root: &Path, data: &mut Value) {
        let snapshot = data["snapshot"].is_object();
        let single = data["item"].is_object();
        let keep = data["snapshot"]["older"].as_bool().unwrap_or(false);
        let items = if snapshot {
            data["snapshot"]["items"]
                .as_array_mut()
                .map(Vec::as_mut_slice)
        } else if single {
            Some(std::slice::from_mut(&mut data["item"]))
        } else {
            data.get_mut("items")
                .and_then(Value::as_array_mut)
                .map(Vec::as_mut_slice)
        };
        let Some(items) = items else { return };
        let gallery = self.refs.entry(chat.into()).or_default();
        if snapshot {
            if let Some(first) = items
                .first()
                .filter(|_| keep)
                .and_then(|i| gallery.live.iter().position(|k| k == &i["id"]))
            {
                for id in &gallery.live[first..] {
                    gallery.rows.remove(id);
                }
            } else {
                gallery.rows.clear()
            }
            gallery.live.clear();
        }
        for item in items {
            let id = item["id"].clone();
            if snapshot || single && !gallery.live.contains(&id) {
                gallery.live.push(id.clone())
            }
            let prior = gallery.rows.remove(&id).unwrap_or_default();
            let mut list = Vec::<Picture>::new();
            let mut hints = vec![];
            let mut add = |raw: &str, link: bool| {
                let decoded;
                let s = if link {
                    let Some(local) = local_link(raw) else { return };
                    decoded = local;
                    &decoded[..]
                } else {
                    raw
                };
                if s.len() > 4096
                    || s.starts_with(['/', '\\'])
                        && s.chars().nth(1).is_some_and(|c| matches!(c, '/' | '\\'))
                    || s.chars().any(char::is_control)
                {
                    return;
                }
                let path = Path::new(s);
                if path.components().any(|c| matches!(c, Component::ParentDir))
                    || (!path.is_absolute() && (root.as_os_str().is_empty() || s.contains(':')))
                {
                    return;
                }
                if !matches!(
                    path.extension()
                        .and_then(|s| s.to_str())
                        .unwrap_or_default()
                        .to_ascii_lowercase()
                        .as_str(),
                    "png" | "jpg" | "jpeg" | "gif" | "webp" | "avif"
                ) {
                    return;
                }
                let path = root.join(path);
                if list.iter().any(|p| p.path == path)
                    || !picture_path(&path, root).is_some_and(|p| p.is_file())
                {
                    return;
                }
                let key = prior
                    .iter()
                    .find(|p| p.path == path)
                    .map(|p| p.key.clone())
                    .unwrap_or_else(|| Uuid::new_v4().simple().to_string());
                let mut hint = json!({"name":path.file_name().unwrap_or_default().to_string_lossy(),"key":key});
                if link {
                    hint["link"] = raw.into()
                }
                hints.push(hint);
                list.push(Picture {
                    key,
                    path,
                    root: root.to_owned(),
                });
            };
            for f in rows(&item["files"]) {
                if f["image"] == true
                    && let Some(s) = f["path"].as_str()
                {
                    add(s, false)
                }
            }
            for p in rows(&item["tool"]["pics"]) {
                if let Some(s) = p.as_str() {
                    add(s, false)
                }
            }
            if item["kind"] == "text"
                && let Some(text) = item["text"].as_str()
            {
                static LINK: LazyLock<regex::Regex> = LazyLock::new(|| {
                    regex::Regex::new(r#"\]\(\s*(?:<([^>\r\n]+)>|([^\s)]+))(?:\s+"[^"\n]*")?\s*\)"#)
                        .unwrap()
                });
                let mut fenced = false;
                for line in text.lines() {
                    if line.trim_start().starts_with("~~~")
                        || line.trim_start().starts_with("\x60\x60\x60")
                    {
                        fenced = !fenced;
                        continue;
                    }
                    if !fenced {
                        for prose in line.split('\x60').step_by(2) {
                            for cap in LINK.captures_iter(prose) {
                                if let Some(m) = cap.get(1).or_else(|| cap.get(2)) {
                                    add(m.as_str(), true)
                                }
                            }
                        }
                    }
                }
            }
            if !list.is_empty() {
                gallery.rows.insert(id, list);
                item["mobilePictures"] = hints.into()
            }
        }
    }
    pub(super) fn picture(&self, v: &Value) -> Option<Value> {
        let p = self
            .refs
            .get(v["chat"].as_str()?)?
            .rows
            .get(&v["item"])?
            .iter()
            .find(|p| p.key == v["key"])?;
        let offset = usize::try_from(v["offset"].as_u64()?).ok()?;
        if !offset.is_multiple_of(PART) || offset >= MAX {
            return None;
        }
        let real = picture_path(&p.path, &p.root)?;
        let mut opts = fs::OpenOptions::new();
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.custom_flags(libc::O_NONBLOCK | libc::O_NOFOLLOW);
        }
        let mut f = opts.read(true).open(real).ok()?;
        let meta = f.metadata().ok()?;
        let size = usize::try_from(meta.len()).ok()?;
        if !meta.is_file() || size > MAX || offset >= size {
            return None;
        }
        let mut head = [0; 16];
        f.read_exact(&mut head).ok()?;
        let kind = match image::guess_format(&head).ok()? {
            k @ (image::ImageFormat::Png
            | image::ImageFormat::Jpeg
            | image::ImageFormat::WebP
            | image::ImageFormat::Gif
            | image::ImageFormat::Avif) => k.to_mime_type(),
            _ => return None,
        };
        f.seek(SeekFrom::Start(offset as u64)).ok()?;
        let mut buf = vec![0; PART.min(size - offset)];
        f.read_exact(&mut buf).ok()?;
        Some(json!({"type":kind,"size":size,"data":BASE64.encode(&buf)}))
    }
}
#[cfg(test)]
#[test]
fn upload_survives_restart_but_is_consumed_once() {
    let path = std::env::temp_dir().join(Uuid::new_v4().to_string());
    let p = json!({"name":"file","chat":"shop","token":"a","size":PART+1,"data":BASE64.encode(&vec![1;PART]),"offset":0});
    {
        let mut f = Files::open(&path, "a").unwrap();
        assert_eq!(f.part(&p), Some(PART));
        assert_eq!(f.part(&p), Some(PART));
    }
    {
        let mut f = Files::open(&path, "a").unwrap();
        assert_eq!(Files::open(&path, "b").unwrap().offset(&p), Some(0));
        assert_eq!(f.offset(&p), Some(PART));
        let mut end = p.clone();
        end["offset"] = PART.into();
        end["data"] = "Ag==".into();
        assert_eq!(f.part(&end), Some(PART + 1));
        assert_eq!(f.finish(&p).unwrap().1[PART], 2);
        assert!(f.finish(&p).is_none());
    }
    fs::remove_file(path).unwrap();
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn only_complete_picture_links_are_announced() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("photo.png"), b"image").unwrap();
        let mut files = Files::default();
        for (text, count) in [
            ("![missing](photo.png", 0),
            ("![extra](photo.png words)", 0),
            ("![closed](<photo.png> \"title\")", 1),
        ] {
            let mut data = json!({"item":{"kind":"text","id":"a","text":text}});
            files.collect("shop", dir.path(), &mut data);
            assert_eq!(rows(&data["item"]["mobilePictures"]).len(), count);
        }
    }

    #[cfg(unix)]
    #[test]
    fn external_picture_parent_cannot_redirect_after_announcement() {
        let dir = tempfile::tempdir().unwrap();
        let base = dir.path().canonicalize().unwrap();
        let root = base.join("shop");
        let images = base.join("images");
        let other = base.join("other");
        fs::create_dir(&root).unwrap();
        fs::create_dir(&images).unwrap();
        let file = images.join("photo.png");
        fs::write(&file, b"\x89PNG\r\n\x1a\n12345678").unwrap();
        let mut files = Files::default();
        let mut data = json!({"item":{"id":"a","files":[{"image":true,"path":file}]}});
        files.collect("shop", &root, &mut data);
        let key = &data["item"]["mobilePictures"][0]["key"];
        let request = json!({"chat":"shop","item":"a","offset":0,"key":key});
        assert!(files.picture(&request).is_some());
        fs::rename(&images, &other).unwrap();
        std::os::unix::fs::symlink(&other, &images).unwrap();
        assert!(files.picture(&request).is_none());
        assert!(picture_path(&file, &root).is_none());
    }
}
