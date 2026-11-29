//! Keeping a shared document open while its owner is away.
//!
//! A kept room remembers the document: every change that passes through it
//! (Yjs updates, already relayed to everyone) is stored, and compacted into
//! one with yrs, the Rust port of Yjs. When someone joins and asks for the
//! document (Yjs sync step 1), the room answers with it, so people can work
//! with the owner's app closed. Kept rooms are saved to disk with their
//! links, so they survive the server restarting.
//!
//! Someone let in once gets a pass their browser remembers; with it they
//! rejoin without a new code, since the owner may not be there to enter one.

use rand::RngCore;
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};

use crate::Role;

/// A kept room's document and passes.
#[derive(Default)]
pub struct Kept {
    /// Updates not yet compacted (the first is the compacted document).
    pub updates: Vec<Vec<u8>>,
    pub passes: HashSet<String>,
    pub dirty: bool,
}

// ------------------------------------------------- the message framing (lib0)

pub fn read_var_uint(b: &[u8], pos: &mut usize) -> Option<u64> {
    let mut n: u64 = 0;
    let mut shift = 0;
    loop {
        let byte = *b.get(*pos)?;
        *pos += 1;
        n |= ((byte & 0x7f) as u64) << shift;
        if byte < 0x80 {
            return Some(n);
        }
        shift += 7;
        if shift > 63 {
            return None;
        }
    }
}

pub fn write_var_uint(out: &mut Vec<u8>, mut n: u64) {
    while n >= 0x80 {
        out.push((n as u8 & 0x7f) | 0x80);
        n >>= 7;
    }
    out.push(n as u8);
}

/// A sync message: [0 (sync), kind, payload as length-prefixed bytes].
fn sync_message(kind: u64, payload: &[u8]) -> Vec<u8> {
    let mut out = vec![0];
    write_var_uint(&mut out, kind);
    write_var_uint(&mut out, payload.len() as u64);
    out.extend_from_slice(payload);
    out
}

/// A Yjs update that holds nothing: no structs, no deletions.
const EMPTY_UPDATE: &[u8] = &[0, 0];

/// "Send me the whole document": sync step 1 with an empty state vector.
pub fn ask_for_everything() -> Vec<u8> {
    sync_message(0, &[0])
}

impl Kept {
    /// The document so far, compacted into one update.
    pub fn document(&mut self) -> Option<Vec<u8>> {
        if self.updates.len() > 1 {
            if let Ok(merged) = yrs::merge_updates_v1(self.updates.iter()) {
                self.updates = vec![merged];
            }
        }
        self.updates.first().cloned()
    }

    /// A Yjs message from someone allowed to change the document: store
    /// what it changes. Returns the reply to send back to the sender, if
    /// any (the document, when they asked for it).
    pub fn on_message(&mut self, msg: &[u8]) -> Option<Vec<u8>> {
        if msg.first() != Some(&0) {
            return None;
        }
        let mut pos = 1;
        let kind = read_var_uint(msg, &mut pos)?;
        let len = read_var_uint(msg, &mut pos)? as usize;
        let payload = msg.get(pos..pos.checked_add(len)?)?;
        match kind {
            // Step 1: they ask for what they're missing; answer with step 2.
            0 => {
                let doc = self.document()?;
                let diff = yrs::diff_updates_v1(&doc, payload).unwrap_or(doc);
                Some(sync_message(1, &diff))
            }
            // Step 2 or an update: a change to keep.
            // (The empty update is what someone with no document yet
            // answers a request with: it changes nothing, and kept it
            // would make an unfilled room look filled.)
            1 | 2 => {
                if payload != EMPTY_UPDATE && yrs::merge_updates_v1([payload]).is_ok() {
                    self.updates.push(payload.to_vec());
                    self.dirty = true;
                    // Compact now and then, not on every keystroke.
                    if self.updates.len() > 200 {
                        self.document();
                    }
                }
                None
            }
            _ => None,
        }
    }

    /// A pass for someone just let in.
    pub fn new_pass(&mut self) -> String {
        let mut b = [0u8; 16];
        rand::thread_rng().fill_bytes(&mut b);
        let p: String = b.iter().map(|x| format!("{x:02x}")).collect();
        self.passes.insert(p.clone());
        self.dirty = true;
        p
    }
}

// ------------------------------------------------------------- on disk

#[derive(Serialize, Deserialize)]
pub struct Saved {
    pub key: String,
    pub title: String,
    pub tokens: HashMap<String, Role>,
    pub verify: Vec<Role>,
    pub passes: Vec<String>,
}

fn name_for(key: &str) -> String {
    // FNV-1a: a stable file name for a room key (which may hold anything).
    let mut h: u64 = 0xcbf29ce484222325;
    for b in key.bytes() {
        h ^= b as u64;
        h = h.wrapping_mul(0x100000001b3);
    }
    format!("{h:016x}")
}

pub fn save(dir: &Path, meta: &Saved, document: Option<&[u8]>) -> std::io::Result<()> {
    fs::create_dir_all(dir)?;
    let base = dir.join(name_for(&meta.key));
    // Written beside, then moved into place: a crash never leaves half a file.
    let tmp = base.with_extension("tmp");
    fs::write(&tmp, document.unwrap_or_default())?;
    fs::rename(&tmp, base.with_extension("ydoc"))?;
    fs::write(&tmp, serde_json::to_vec_pretty(meta).unwrap())?;
    fs::rename(&tmp, base.with_extension("json"))
}

pub fn remove(dir: &Path, key: &str) {
    let base = dir.join(name_for(key));
    let _ = fs::remove_file(base.with_extension("json"));
    let _ = fs::remove_file(base.with_extension("ydoc"));
}

/// Every kept room saved in `dir`, with its document.
pub fn load(dir: &Path) -> Vec<(Saved, Vec<u8>)> {
    let Ok(entries) = fs::read_dir(dir) else { return Vec::new() };
    entries
        .flatten()
        .map(|e| e.path())
        .filter(|p| p.extension().is_some_and(|x| x == "json"))
        .filter_map(|p: PathBuf| {
            let meta: Saved = serde_json::from_slice(&fs::read(&p).ok()?).ok()?;
            let doc = fs::read(p.with_extension("ydoc")).unwrap_or_default();
            Some((meta, doc))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use yrs::updates::decoder::Decode;
    use yrs::{Doc, GetString, ReadTxn, StateVector, Text, Transact, Update};

    fn update_from(doc: &Doc, sv: &StateVector) -> Vec<u8> {
        doc.transact().encode_state_as_update_v1(sv)
    }

    #[test]
    fn var_uints_round_trip() {
        for n in [0u64, 1, 127, 128, 300, 1 << 20, u32::MAX as u64] {
            let mut b = Vec::new();
            write_var_uint(&mut b, n);
            let mut pos = 0;
            assert_eq!(read_var_uint(&b, &mut pos), Some(n));
            assert_eq!(pos, b.len());
        }
    }

    #[test]
    fn an_answer_from_someone_with_no_document_yet_is_not_the_rooms_document() {
        // The one filling the room is still syncing its folder when a
        // second person asks it for the document: its answer is the empty
        // update, which says nothing. The room still has no document, so
        // if the filler leaves the second person is asked to fill it.
        let mut kept = Kept::default();
        let nothing = update_from(&Doc::new(), &StateVector::default());
        assert_eq!(nothing, [0, 0]);
        kept.on_message(&sync_message(1, &nothing));
        kept.on_message(&sync_message(2, &nothing));
        assert_eq!(kept.document(), None);
    }

    #[test]
    fn a_kept_room_gives_the_document_to_someone_who_joins_later() {
        // The owner's document, typed in two goes.
        let owner = Doc::new();
        let text = owner.get_or_insert_text("t");
        let mut kept = Kept::default();
        let empty = StateVector::default();
        text.insert(&mut owner.transact_mut(), 0, "Hello");
        kept.on_message(&sync_message(2, &update_from(&owner, &empty)));
        let sv = owner.transact().state_vector();
        text.insert(&mut owner.transact_mut(), 5, ", world");
        kept.on_message(&sync_message(2, &update_from(&owner, &sv)));
        // The owner leaves; someone joins and asks for everything.
        let reply = kept.on_message(&ask_for_everything()).expect("an answer");
        let mut pos = 1;
        assert_eq!(read_var_uint(&reply, &mut pos), Some(1), "sync step 2");
        let len = read_var_uint(&reply, &mut pos).unwrap() as usize;
        let joiner = Doc::new();
        let jt = joiner.get_or_insert_text("t");
        joiner.transact_mut().apply_update(Update::decode_v1(&reply[pos..pos + len]).unwrap()).unwrap();
        assert_eq!(jt.get_string(&joiner.transact()), "Hello, world");
        assert_eq!(kept.updates.len(), 1, "compacted");
    }

    /// A sync message's payload.
    fn payload(msg: &[u8]) -> &[u8] {
        let mut pos = 1;
        read_var_uint(msg, &mut pos).unwrap();
        let len = read_var_uint(msg, &mut pos).unwrap() as usize;
        &msg[pos..pos + len]
    }

    /// The window's document (y-prosemirror's fragment) as yjs writes it.
    fn fragment_text(updates: &[&[u8]]) -> String {
        let doc = Doc::new();
        let fragment = doc.get_or_insert_xml_fragment("prosemirror");
        for u in updates {
            doc.transact_mut().apply_update(Update::decode_v1(u).unwrap()).unwrap();
        }
        let txn = doc.transact();
        fragment.get_string(&txn)
    }

    /// Updates made by the window's yjs (tests/yjs-vectors.test.ts), through
    /// a kept room, and the document given back.
    #[test]
    fn the_windows_yjs_updates_are_kept_and_given_back() {
        let file = Path::new(env!("CARGO_MANIFEST_DIR")).join("../tests/yjs-vectors.json");
        let mut v: serde_json::Value = serde_json::from_str(&fs::read_to_string(&file).unwrap()).unwrap();
        let bytes = |v: &serde_json::Value, k: &str| -> Vec<u8> { v[k].as_array().unwrap().iter().map(|x| x.as_u64().unwrap() as u8).collect() };
        let (first, second, between) = (bytes(&v, "first"), bytes(&v, "second"), bytes(&v, "stateVector"));
        let text = v["text"].as_str().unwrap().to_owned();
        // yrs reads what yjs wrote.
        assert_eq!(fragment_text(&[&first, &second]), text);
        // The first person fills the room (sync step 2), then types (an update).
        let mut kept = Kept::default();
        assert_eq!(kept.on_message(&sync_message(1, &first)), None);
        assert_eq!(kept.on_message(&sync_message(2, &second)), None);
        assert_eq!(kept.updates.len(), 2, "both kept");
        // Someone joins and asks for everything.
        let all = kept.on_message(&ask_for_everything()).expect("an answer");
        assert_eq!(fragment_text(&[payload(&all)]), text);
        // Someone with the first part asks with yjs's state vector: the rest.
        let rest = kept.on_message(&sync_message(0, &between)).expect("an answer");
        assert_eq!(fragment_text(&[&first, payload(&rest)]), text);
        // The merged document, which the window reads back.
        let merged = kept.document().unwrap();
        if std::env::var_os("SIMPLESAURUS_WRITE_VECTORS").is_some() {
            v["merged"] = serde_json::json!(merged);
            fs::write(&file, serde_json::to_string(&v).unwrap() + "\n").unwrap();
        }
        assert_eq!(merged, bytes(&v, "merged"), "yrs merged them differently: run tests/yjs-vectors.test.ts with the new update (see its header)");
    }

    #[test]
    fn a_message_claiming_a_huge_length_is_ignored() {
        let mut msg = vec![0, 2];
        write_var_uint(&mut msg, u64::MAX);
        assert_eq!(Kept::default().on_message(&msg), None);
    }

    #[test]
    fn rooms_survive_on_disk() {
        let dir = std::env::temp_dir().join(format!("simplesaurus-kept-{}", std::process::id()));
        let meta = Saved { key: "a\u{0}doc.md".into(), title: "T".into(), tokens: HashMap::new(), verify: vec![Role::Edit], passes: vec!["p".into()] };
        save(&dir, &meta, Some(&[1, 2, 3])).unwrap();
        let back = load(&dir);
        assert_eq!(back.len(), 1);
        assert_eq!((back[0].0.key.as_str(), back[0].1.as_slice()), ("a\u{0}doc.md", &[1u8, 2, 3][..]));
        remove(&dir, "a\u{0}doc.md");
        assert!(load(&dir).is_empty());
        fs::remove_dir_all(&dir).unwrap();
    }
}
