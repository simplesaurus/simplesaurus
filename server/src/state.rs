//! The server's state: organisations and their members, in one file
//! (`data/state.json`, readable only by the server's user), held in memory.
//!
//! Each organisation has one shared folder (its documents, in
//! `data/orgs/<id>/folder.git`), which every member has in their own app.
//! A member's role decides what they may do in it: edit (the default),
//! suggest or view. A member may also be an organisation admin (manages
//! its members) or a server admin (manages everything).
//!
//! A member has one or more access keys, each with a label saying what it's
//! for ("Admin key", "Laptop"), which can be switched off and on again
//! without losing it. The first key a server gives out is labelled "Admin
//! key". Keys are 256 random bits, stored only as their SHA-256: 128 bits of
//! security even against a quantum computer (Grover's search halves the
//! bits). A member is known by their `id`, never by a key's hash, so keys
//! come and go without moving their library's backup.

use rand::RngCore;
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::path::{Path, PathBuf};
use std::sync::{Mutex, MutexGuard};

#[derive(Serialize, Deserialize, Clone, Copy, PartialEq, Eq, Debug, Default)]
#[serde(rename_all = "lowercase")]
pub enum Role {
    #[default]
    Edit,
    Suggest,
    View,
}

impl Role {
    pub fn as_str(self) -> &'static str {
        match self {
            Role::Edit => "edit",
            Role::Suggest => "suggest",
            Role::View => "view",
        }
    }

    pub fn parse(s: &str) -> Result<Role, String> {
        match s {
            "edit" => Ok(Role::Edit),
            "suggest" => Ok(Role::Suggest),
            "view" => Ok(Role::View),
            _ => Err(format!("{s} isn't a role: edit, suggest or view")),
        }
    }
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Org {
    pub id: String,
    pub name: String,
    pub created: u64,
}

/// One of a member's access keys.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Key {
    /// Names the key in commands and the admin screen (never the key itself).
    pub id: String,
    /// What it's for: "Admin key", "Laptop", "Sam's phone".
    pub label: String,
    /// SHA-256 of the key: the key itself is never stored.
    pub sha256: String,
    /// A key switched off is refused until switched on again.
    #[serde(default = "yes")]
    pub enabled: bool,
    pub created: u64,
    /// When it last reached the server (seconds since 1970; 0: never).
    #[serde(default)]
    pub last_used: u64,
    /// A key for an agent or a script, not a person at a computer: it
    /// reads and writes documents as its member does, and is never an
    /// admin's key, whatever the member is.
    #[serde(default)]
    pub agent: bool,
    /// Given out by an organisation admin, who may have kept a copy: it is
    /// switched off when the member gains rights that admin doesn't have.
    #[serde(default)]
    pub by_org_admin: bool,
}

fn yes() -> bool {
    true
}

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Member {
    /// Stable: names the member's library repository and their rooms.
    #[serde(default)]
    pub id: String,
    pub name: String,
    /// The organisation's id.
    pub org: String,
    #[serde(default)]
    pub keys: Vec<Key>,
    /// Before members had several keys: the one key's SHA-256 (read from
    /// old state files, never written).
    #[serde(default, skip_serializing)]
    key_sha256: Option<String>,
    #[serde(default)]
    pub role: Role,
    #[serde(default)]
    pub org_admin: bool,
    #[serde(default)]
    pub server_admin: bool,
    pub created: u64,
    /// When the member's app last reached the server (seconds since 1970; 0: never).
    #[serde(default)]
    pub last_seen: u64,
}

/// An invitation: a link that gives one computer its key, once. For
/// someone new it makes the member too; for a member, it adds a computer.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Invite {
    /// Names the invitation in the admin screen (never the token).
    pub id: String,
    /// SHA-256 of the link's token: the token itself is never stored.
    token_sha256: String,
    /// Who it is for.
    pub name: String,
    /// The organisation's id.
    pub org: String,
    #[serde(default)]
    pub role: Role,
    #[serde(default)]
    pub org_admin: bool,
    /// For a member already there: whether they were a server admin when
    /// it was made. A link is for the member as they were: it stops
    /// working if their organisation or admin rights change.
    #[serde(default)]
    pub server_admin: bool,
    /// The admin who made it.
    pub made_by: String,
    pub created: u64,
    /// After this it no longer works (seconds since 1970).
    pub expires: u64,
}

/// How long an invitation works for: 7 days.
pub const INVITE_LASTS: u64 = 7 * 24 * 60 * 60;

/// Something an admin did, or a member joining: for the activity list.
#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Event {
    pub at: u64,
    /// Who did it.
    pub who: String,
    /// The organisation it concerns (its id; "" for the whole server).
    pub org: String,
    /// What happened, in words: "added Sam", "removed Sam's key Laptop".
    pub what: String,
}

/// The activity list keeps this many events, the newest.
const EVENTS_KEPT: usize = 1000;

#[derive(Serialize, Deserialize, Default, Clone)]
struct Data {
    orgs: Vec<Org>,
    members: Vec<Member>,
    #[serde(default)]
    invites: Vec<Invite>,
    #[serde(default)]
    events: Vec<Event>,
}

pub struct Store {
    file: PathBuf,
    data: Mutex<Data>,
    /// Held while the file is written, so an older state never lands on a newer.
    saving: Mutex<()>,
    /// `last_seen` changed since the last save (saved at most once a minute).
    seen: Mutex<bool>,
}

pub fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

pub fn sha256(s: &str) -> String {
    Sha256::digest(s.as_bytes()).iter().map(|b| format!("{b:02x}")).collect()
}

fn random_hex(bytes: usize) -> String {
    let mut b = vec![0u8; bytes];
    rand::thread_rng().fill_bytes(&mut b);
    b.iter().map(|x| format!("{x:02x}")).collect()
}

/// A new access key: 256 random bits. (Keys made before were 192 bits;
/// they keep working.)
pub fn new_key() -> String {
    format!("plk_{}", random_hex(32))
}

/// A new invitation's token: 256 random bits, told apart from a key.
fn new_token() -> String {
    format!("psi_{}", random_hex(32))
}

/// A label for a new key of `m` that none of its keys has: `wanted`, or
/// `wanted 2`, `wanted 3`…
fn free_label(m: &Member, wanted: &str) -> String {
    let taken = |l: &str| m.keys.iter().any(|k| k.label.eq_ignore_ascii_case(l));
    if !taken(wanted) {
        return wanted.to_owned();
    }
    (2..).map(|n| format!("{wanted} {n}")).find(|l| !taken(l)).unwrap_or_default()
}

/// Someone's access is being cut (a key switched off, removed or replaced):
/// the links that would give it back go too, those for them and those they made.
fn drop_links(d: &mut Data, name: &str) {
    d.invites.retain(|i| i.name != name && i.made_by != name);
}

/// Switch off the keys an organisation admin gave out.
fn org_admins_keys_off(m: &mut Member) {
    m.keys.iter_mut().filter(|k| k.by_org_admin).for_each(|k| k.enabled = false);
}

/// The label a server's first key gets.
pub const ADMIN_KEY: &str = "Admin key";

/// Names of people and organisations: trimmed, no control characters, 1–80 characters.
/// A member's name as it is stored: what a request's name must be made
/// into before it is looked up or checked.
pub fn member_name(name: &str) -> Result<String, String> {
    clean_name(name, "member")
}

fn clean_name(name: &str, what: &str) -> Result<String, String> {
    let n: String = name.trim().chars().filter(|c| !c.is_control()).collect();
    if n.is_empty() || n.chars().count() > 80 {
        return Err(format!("A {what} needs a name of 1 to 80 characters."));
    }
    Ok(n)
}

impl Store {
    /// The state in `data`. A server from before organisations (a
    /// `members.json`) has its members moved into one organisation, the
    /// first of them its server admin.
    pub fn open(data: &Path) -> Result<Store, String> {
        let file = data.join("state.json");
        let old = data.join("members.json");
        let state: Data = match std::fs::read_to_string(&file) {
            Ok(t) => serde_json::from_str(&t).map_err(|e| format!("{} can't be read: {e}", file.display()))?,
            Err(_) if old.exists() => migrate(&old)?,
            Err(_) => Data::default(),
        };
        let mut state = state;
        let upgraded = upgrade(&mut state);
        let store = Store { file, data: Mutex::new(state), saving: Mutex::new(()), seen: Mutex::new(false) };
        if upgraded && !old.exists() {
            store.save()?;
        }
        if old.exists() {
            store.save()?;
            std::fs::rename(&old, data.join("members.json.migrated")).map_err(|e| e.to_string())?;
        }
        Ok(store)
    }

    fn lock(&self) -> MutexGuard<'_, Data> {
        self.data.lock().unwrap_or_else(|e| e.into_inner())
    }

    /// Write the state (beside, then moved into place: a crash never loses it).
    pub fn save(&self) -> Result<(), String> {
        let _one = self.saving.lock().unwrap_or_else(|e| e.into_inner());
        let text = serde_json::to_string_pretty(&*self.lock()).map_err(|e| e.to_string())?;
        *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = false;
        if let Some(dir) = self.file.parent() {
            std::fs::create_dir_all(dir).map_err(|e| e.to_string())?;
        }
        let tmp = self.file.with_extension("tmp");
        std::fs::write(&tmp, text).map_err(|e| e.to_string())?;
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            std::fs::set_permissions(&tmp, std::fs::Permissions::from_mode(0o600)).map_err(|e| e.to_string())?;
        }
        std::fs::rename(&tmp, &self.file).map_err(|e| e.to_string())
    }

    /// Save if members were seen since the last save (call every minute).
    pub fn save_seen(&self) {
        let seen = *self.seen.lock().unwrap_or_else(|e| e.into_inner());
        if seen {
            let _ = self.save();
        }
    }

    /// The member whose access key this is, if the key is switched on, and
    /// which of their keys it is; noted as seen now.
    pub fn member_and_key(&self, key: &str) -> Option<(Member, Key)> {
        if key.is_empty() {
            return None;
        }
        let hash = sha256(key);
        let mut d = self.lock();
        let m = d.members.iter_mut().find(|m| m.keys.iter().any(|k| k.sha256 == hash && k.enabled))?;
        let t = now();
        let i = m.keys.iter().position(|k| k.sha256 == hash)?;
        // To the minute: no save for every request.
        if t / 60 != m.keys[i].last_used / 60 {
            m.keys[i].last_used = t;
            m.last_seen = t;
            *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = true;
        }
        Some((m.clone(), m.keys[i].clone()))
    }

    /// The member whose access key this is (switched on), noted as seen now.
    #[cfg(test)]
    pub fn member_by_key(&self, key: &str) -> Option<Member> {
        self.member_and_key(key).map(|(m, _)| m)
    }

    /// Change the state with `f`, keeping a server admin who can still get
    /// in (a server admin with a key switched on), then save. Nothing
    /// changes if `f` fails or would lock every server admin out.
    fn change<T>(&self, f: impl FnOnce(&mut Data) -> Result<T, String>) -> Result<T, String> {
        let mut d = self.lock();
        let mut next = d.clone();
        let out = f(&mut next)?;
        if admins_in(&d) > 0 && admins_in(&next) == 0 {
            return Err("That would leave the server with no admin who can get in: every server admin needs a key that's switched on.".into());
        }
        *d = next;
        drop(d);
        self.save()?;
        Ok(out)
    }

    pub fn orgs(&self) -> Vec<Org> {
        self.lock().orgs.clone()
    }

    pub fn org(&self, id: &str) -> Option<Org> {
        self.lock().orgs.iter().find(|o| o.id == id).cloned()
    }

    fn org_by_name(&self, name: &str) -> Option<Org> {
        self.lock().orgs.iter().find(|o| o.name.eq_ignore_ascii_case(name.trim())).cloned()
    }

    /// Members, of one organisation or (`None`) all.
    pub fn members(&self, org: Option<&str>) -> Vec<Member> {
        self.lock().members.iter().filter(|m| org.is_none_or(|o| m.org == o)).cloned().collect()
    }

    pub fn member(&self, name: &str) -> Option<Member> {
        self.lock().members.iter().find(|m| m.name == name).cloned()
    }

    /// A new organisation.
    pub fn add_org(&self, name: &str) -> Result<Org, String> {
        let name = clean_name(name, "organisation")?;
        if self.org_by_name(&name).is_some() {
            return Err(format!("There is already an organisation called {name}."));
        }
        let org = Org { id: random_hex(8), name, created: now() };
        self.lock().orgs.push(org.clone());
        self.save()?;
        Ok(org)
    }

    /// The first organisation and its first member, a server admin, with
    /// the "Admin key": what a new server needs. Returns the key.
    pub fn setup(&self, org: &str, name: &str) -> Result<String, String> {
        if !self.lock().orgs.is_empty() {
            return Err("This server is already set up: add members with add-member.".into());
        }
        let org = self.add_org(org)?;
        self.add_member(name, &org.id, Role::Edit, true, true, Some(ADMIN_KEY))
    }

    /// A new member of organisation `org` (its id or name), with one key
    /// (labelled `label`, else "Key 1"). Returns the key, which is shown
    /// once and never stored.
    pub fn add_member(&self, name: &str, org: &str, role: Role, org_admin: bool, server_admin: bool, label: Option<&str>) -> Result<String, String> {
        let name = clean_name(name, "member")?;
        let org = self.org(org).or_else(|| self.org_by_name(org)).ok_or(format!("There is no organisation {org}."))?;
        let label = clean_name(label.unwrap_or("Key 1"), "key")?;
        let key = new_key();
        self.change(|d| {
            if d.members.iter().any(|m| m.name == name) {
                return Err(format!("There is already a member called {name}."));
            }
            let t = now();
            d.members.push(Member { id: random_hex(16), name, org: org.id, keys: vec![Key { id: random_hex(4), label, sha256: sha256(&key), enabled: true, created: t, last_used: 0, agent: false, by_org_admin: false }], key_sha256: None, role, org_admin, server_admin, created: t, last_seen: 0 });
            Ok(())
        })?;
        Ok(key)
    }

    pub fn remove_member(&self, name: &str) -> Result<(), String> {
        self.change(|d| {
            let before = d.members.len();
            // (A link waiting for another of their computers goes with them,
            // and so do the invitations they made: they may hold the links.)
            let org = d.members.iter().find(|m| m.name == name).map(|m| m.org.clone());
            d.invites.retain(|i| !(i.name == name && Some(&i.org) == org.as_ref()) && i.made_by != name);
            d.members.retain(|m| m.name != name);
            if d.members.len() == before {
                return Err(format!("There is no member called {name}."));
            }
            Ok(())
        })
    }

    /// Another key for a member (labelled `label`, else "Key 2", "Key 3"…).
    /// Returns the key and its record.
    pub fn add_key(&self, name: &str, label: Option<&str>) -> Result<(String, Key), String> {
        self.add_key_of(name, label, false)
    }

    /// Another key for a member, for a computer or (`agent`) for an agent
    /// or script.
    pub fn add_key_of(&self, name: &str, label: Option<&str>, agent: bool) -> Result<(String, Key), String> {
        let secret = new_key();
        let k = self.change(|d| {
            let m = find(d, name)?;
            let label = match label {
                Some(l) => clean_name(l, "key")?,
                None => (1..).map(|n| format!("{} {n}", if agent { "Agent" } else { "Key" })).find(|l| !m.keys.iter().any(|k| k.label.eq_ignore_ascii_case(l))).unwrap_or_default(),
            };
            if m.keys.iter().any(|k| k.label.eq_ignore_ascii_case(&label)) {
                return Err(format!("{name} already has a key called {label}."));
            }
            let k = Key { id: random_hex(4), label, sha256: sha256(&secret), enabled: true, created: now(), last_used: 0, agent, by_org_admin: false };
            m.keys.push(k.clone());
            Ok(k)
        })?;
        Ok((secret, k))
    }

    /// Switch a member's key (its id or label) off or on, or relabel it.
    pub fn set_key(&self, name: &str, key: &str, enabled: Option<bool>, label: Option<&str>) -> Result<Key, String> {
        let label = label.map(|l| clean_name(l, "key")).transpose()?;
        self.change(|d| {
            let m = find(d, name)?;
            if let Some(l) = &label {
                if m.keys.iter().any(|k| k.label.eq_ignore_ascii_case(l) && k.id != key && !k.label.eq_ignore_ascii_case(key)) {
                    return Err(format!("{name} already has a key called {l}."));
                }
            }
            let k = find_key(m, key)?;
            if let Some(e) = enabled {
                k.enabled = e;
            }
            if let Some(l) = label {
                k.label = l;
            }
            let k = k.clone();
            if !k.enabled {
                drop_links(d, name);
            }
            Ok(k)
        })
    }

    /// Delete a member's key (its id or label) for good.
    pub fn remove_key(&self, name: &str, key: &str) -> Result<(), String> {
        self.change(|d| {
            let m = find(d, name)?;
            let id = find_key(m, key)?.id.clone();
            m.keys.retain(|k| k.id != id);
            drop_links(d, name);
            Ok(())
        })
    }

    /// One new key in place of all a member's keys (a key was lost or
    /// leaked): every other key stops working. Returns the key.
    pub fn new_member_key(&self, name: &str, label: Option<&str>) -> Result<String, String> {
        let secret = new_key();
        let label = clean_name(label.unwrap_or("Key 1"), "key")?;
        self.change(|d| {
            let m = find(d, name)?;
            m.keys = vec![Key { id: random_hex(4), label, sha256: sha256(&secret), enabled: true, created: now(), last_used: 0, agent: false, by_org_admin: false }];
            drop_links(d, name);
            Ok(())
        })?;
        Ok(secret)
    }

    /// `key` was given out by an organisation admin (see `Key::by_org_admin`).
    pub fn given_by_org_admin(&self, key: &str) -> Result<(), String> {
        let hash = sha256(key);
        self.change(|d| {
            for k in d.members.iter_mut().flat_map(|m| m.keys.iter_mut()).filter(|k| k.sha256 == hash) {
                k.by_org_admin = true;
            }
            Ok(())
        })
    }

    /// An invitation for `name` to organisation `org` (its id or name),
    /// made by `by`. For a member already there (in that organisation) it
    /// is for another of their computers, and the role is theirs. Returns
    /// the token, which goes in the link and is never stored.
    pub fn invite(&self, name: &str, org: &str, role: Role, org_admin: bool, by: &str) -> Result<(String, Invite), String> {
        let name = clean_name(name, "member")?;
        let org = self.org(org).or_else(|| self.org_by_name(org)).ok_or(format!("There is no organisation {org}."))?;
        let token = new_token();
        let invite = self.change(|d| {
            let t = now();
            d.invites.retain(|i| i.expires > t);
            let (role, org_admin, server_admin) = match d.members.iter().find(|m| m.name == name) {
                Some(m) if m.org != org.id => return Err(format!("{name} is a member of another organisation.")),
                Some(m) => (m.role, m.org_admin, m.server_admin),
                None => (role, org_admin, false),
            };
            let i = Invite { id: random_hex(4), token_sha256: sha256(&token), name, org: org.id, role, org_admin, server_admin, made_by: by.to_owned(), created: t, expires: t + INVITE_LASTS };
            d.invites.push(i.clone());
            Ok(i)
        })?;
        Ok((token, invite))
    }

    /// The invitations still waiting (of one organisation, or all).
    pub fn invites(&self, org: Option<&str>) -> Vec<Invite> {
        let t = now();
        self.lock().invites.iter().filter(|i| i.expires > t && org.is_none_or(|o| i.org == o)).cloned().collect()
    }

    pub fn invite_by_id(&self, id: &str) -> Option<Invite> {
        self.invites(None).into_iter().find(|i| i.id == id)
    }

    /// Cancel an invitation: its link stops working.
    pub fn cancel_invite(&self, id: &str) -> Result<(), String> {
        self.change(|d| {
            let before = d.invites.len();
            d.invites.retain(|i| i.id != id);
            if d.invites.len() == before {
                return Err("That invitation is no longer waiting.".into());
            }
            Ok(())
        })
    }

    /// Use an invitation's token from a computer called `computer`: the
    /// member is made if they are new, and gets a key for that computer.
    /// The token then no longer works. Returns the key and the member.
    pub fn accept_invite(&self, token: &str, computer: &str) -> Result<(String, Member), String> {
        let hash = sha256(token.trim());
        let label = clean_name(if computer.trim().is_empty() { "Computer" } else { computer }, "computer")?;
        let secret = new_key();
        let member = self.change(|d| {
            let t = now();
            let at = d.invites.iter().position(|i| i.token_sha256 == hash && i.expires > t).ok_or("This invitation has been used, cancelled or is more than 7 days old. Ask an admin for a new one.")?;
            let i = d.invites.remove(at);
            if !d.orgs.iter().any(|o| o.id == i.org) {
                return Err("This invitation's organisation is no longer on the server.".into());
            }
            let by_org_admin = d.members.iter().any(|m| m.name == i.made_by && !m.server_admin);
            let key = |label: String| Key { id: random_hex(4), label, sha256: sha256(&secret), enabled: true, created: t, last_used: 0, agent: false, by_org_admin };
            // For a member, the link is for them as they were when it was
            // made: not for someone of that name in another organisation,
            // nor for rights they have gained since.
            if let Some(m) = d.members.iter().find(|m| m.name == i.name) {
                if m.org != i.org || m.server_admin != i.server_admin || m.org_admin != i.org_admin {
                    return Err("This invitation no longer fits the member it was made for. Ask an admin for a new one.".into());
                }
            }
            let label = d.members.iter().find(|m| m.name == i.name).map_or(label.clone(), |m| free_label(m, &label));
            let m = match d.members.iter_mut().find(|m| m.name == i.name) {
                Some(m) => {
                    m.keys.push(key(label.clone()));
                    m.clone()
                }
                None => {
                    let m = Member { id: random_hex(16), name: i.name.clone(), org: i.org.clone(), keys: vec![key(label.clone())], key_sha256: None, role: i.role, org_admin: i.org_admin, server_admin: false, created: t, last_seen: 0 };
                    d.members.push(m.clone());
                    m
                }
            };
            push_event(d, &m.name, &m.org, format!("joined from {label}"));
            Ok(m)
        })?;
        Ok((secret, member))
    }

    /// Move a member to another organisation (its id or name). They keep
    /// their keys (but those an organisation admin gave out are switched off) and their own library's backup; they are no longer an
    /// admin of the organisation they left.
    pub fn move_member(&self, name: &str, org: &str) -> Result<Member, String> {
        let org = self.org(org).or_else(|| self.org_by_name(org)).ok_or(format!("There is no organisation {org}."))?;
        self.change(|d| {
            d.invites.retain(|i| i.name != name);
            let m = find(d, name)?;
            if m.org != org.id {
                m.org = org.id;
                m.org_admin = false;
                org_admins_keys_off(m);
            }
            Ok(m.clone())
        })
    }

    /// Record something that happened, for the activity list.
    pub fn note(&self, who: &str, org: &str, what: String) {
        let _ = self.change(|d| {
            push_event(d, who, org, what);
            Ok(())
        });
    }

    /// The activity list, newest first (of one organisation, or all).
    pub fn events(&self, org: Option<&str>) -> Vec<Event> {
        self.lock().events.iter().rev().filter(|e| org.is_none_or(|o| e.org == o)).cloned().collect()
    }

    /// Change a member's role or admin rights. A server always keeps a
    /// server admin who can get in.
    pub fn update_member(&self, name: &str, role: Option<Role>, org_admin: Option<bool>, server_admin: Option<bool>) -> Result<Member, String> {
        self.change(|d| {
            let m = find(d, name)?;
            if let Some(r) = role {
                m.role = r;
            }
            if let Some(a) = org_admin {
                m.org_admin = a;
            }
            if let Some(a) = server_admin {
                if a && !m.server_admin {
                    org_admins_keys_off(m);
                }
                m.server_admin = a;
            }
            let m = m.clone();
            if org_admin == Some(false) || server_admin == Some(false) {
                d.invites.retain(|i| i.made_by != name);
            }
            Ok(m)
        })
    }
}

fn push_event(d: &mut Data, who: &str, org: &str, what: String) {
    d.events.push(Event { at: now(), who: who.to_owned(), org: org.to_owned(), what });
    let over = d.events.len().saturating_sub(EVENTS_KEPT);
    d.events.drain(..over);
}

fn find<'a>(d: &'a mut Data, name: &str) -> Result<&'a mut Member, String> {
    d.members.iter_mut().find(|m| m.name == name).ok_or(format!("There is no member called {name}."))
}

/// A member's key by its id or its label.
fn find_key<'a>(m: &'a mut Member, key: &str) -> Result<&'a mut Key, String> {
    let name = m.name.clone();
    m.keys.iter_mut().find(|k| k.id == key || k.label.eq_ignore_ascii_case(key.trim())).ok_or(format!("{name} has no key {key}."))
}

/// Server admins who can get in: with a key switched on.
fn admins_in(d: &Data) -> usize {
    d.members.iter().filter(|m| m.server_admin && m.keys.iter().any(|k| k.enabled)).count()
}

/// A state file from before members had several keys: each member's one
/// key becomes their first, and their id is that key's hash, so their
/// library's backup stays where it is. The first member's key, the one
/// `setup` gave out, is the "Admin key". Returns whether anything changed.
fn upgrade(d: &mut Data) -> bool {
    let mut changed = false;
    for (i, m) in d.members.iter_mut().enumerate() {
        if let Some(hash) = m.key_sha256.take() {
            if m.id.is_empty() {
                m.id = hash.clone();
            }
            if m.keys.is_empty() {
                let label = if i == 0 && m.server_admin { ADMIN_KEY } else { "Key 1" };
                m.keys.push(Key { id: random_hex(4), label: label.into(), sha256: hash, enabled: true, created: m.created, last_used: m.last_seen, agent: false, by_org_admin: false });
            }
            changed = true;
        }
        if m.id.is_empty() {
            m.id = random_hex(16);
            changed = true;
        }
    }
    changed
}

/// A `members.json` from before organisations: everyone into one
/// organisation, the first member its server admin.
fn migrate(old: &Path) -> Result<Data, String> {
    #[derive(Deserialize)]
    struct Old {
        name: String,
        key_sha256: String,
        created: u64,
    }
    let list: Vec<Old> = serde_json::from_str(&std::fs::read_to_string(old).map_err(|e| e.to_string())?).map_err(|e| format!("{} can't be read: {e}", old.display()))?;
    let org = Org { id: random_hex(8), name: "Members".into(), created: now() };
    let members = list
        .into_iter()
        .enumerate()
        .map(|(i, o)| Member { id: String::new(), name: o.name, org: org.id.clone(), keys: Vec::new(), key_sha256: Some(o.key_sha256), role: Role::Edit, org_admin: i == 0, server_admin: i == 0, created: o.created, last_seen: 0 })
        .collect();
    let mut d = Data { orgs: vec![org], members, ..Data::default() };
    upgrade(&mut d);
    Ok(d)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp(tag: &str) -> PathBuf {
        let d = std::env::temp_dir().join(format!("simplesaurus-state-{tag}-{}", std::process::id()));
        let _ = std::fs::remove_dir_all(&d);
        std::fs::create_dir_all(&d).unwrap();
        d
    }

    #[test]
    fn keys_are_long_random_and_stored_only_as_hashes() {
        let dir = temp("keys");
        let s = Store::open(&dir).unwrap();
        let key = s.setup("Acme", "Ollie").unwrap();
        assert!(key.starts_with("plk_") && key.len() == 68, "256 bits: 64 hex digits");
        let text = std::fs::read_to_string(dir.join("state.json")).unwrap();
        assert!(!text.contains(&key) && text.contains(&sha256(&key)));
        assert_eq!(s.member_by_key(&key).unwrap().name, "Ollie");
        assert!(s.member_by_key("").is_none() && s.member_by_key("plk_wrong").is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn members_belong_to_one_organisation_with_a_role() {
        let dir = temp("orgs");
        let s = Store::open(&dir).unwrap();
        s.setup("Acme", "Ollie").unwrap();
        assert!(s.setup("Other", "X").is_err(), "set up once");
        let other = s.add_org("Globex").unwrap();
        s.add_member("Sam", "acme", Role::Suggest, false, false, None).unwrap();
        s.add_member("Kim", &other.id, Role::View, true, false, None).unwrap();
        assert!(s.add_member("Sam", "Acme", Role::Edit, false, false, None).is_err(), "names are unique");
        assert!(s.add_member("Lee", "Nowhere", Role::Edit, false, false, None).is_err());
        let acme = s.orgs().into_iter().find(|o| o.name == "Acme").unwrap();
        assert_eq!(s.members(Some(&acme.id)).len(), 2);
        assert_eq!(s.member("Sam").unwrap().role, Role::Suggest);
        // Reopened from the file, it's all there.
        let again = Store::open(&dir).unwrap();
        assert_eq!(again.members(None).len(), 3);
        assert!(again.member("Kim").unwrap().org_admin);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_new_key_replaces_the_old_and_one_server_admin_remains() {
        let dir = temp("admin");
        let s = Store::open(&dir).unwrap();
        let old = s.setup("Acme", "Ollie").unwrap();
        let new = s.new_member_key("Ollie", None).unwrap();
        assert!(s.member_by_key(&old).is_none() && s.member_by_key(&new).is_some());
        assert!(s.update_member("Ollie", None, None, Some(false)).is_err());
        s.add_member("Sam", "Acme", Role::Edit, false, true, None).unwrap();
        assert!(!s.update_member("Ollie", Some(Role::View), None, Some(false)).unwrap().server_admin);
        // Sam is now the only server admin: removing them would lock everyone out.
        assert!(s.remove_member("Sam").is_err());
        s.update_member("Ollie", None, None, Some(true)).unwrap();
        s.remove_member("Sam").unwrap();
        assert!(s.remove_member("Sam").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_member_has_labelled_keys_that_switch_off_and_on() {
        let dir = temp("member-keys");
        let s = Store::open(&dir).unwrap();
        let admin = s.setup("Acme", "Ollie").unwrap();
        // The first key a server gives out is the admin key.
        assert_eq!(s.member("Ollie").unwrap().keys[0].label, ADMIN_KEY);
        let sam = s.add_member("Sam", "Acme", Role::Edit, false, false, None).unwrap();
        let (phone, k) = s.add_key("Sam", Some("Phone")).unwrap();
        assert_eq!(s.member("Sam").unwrap().keys.iter().map(|k| k.label.as_str()).collect::<Vec<_>>(), ["Key 1", "Phone"]);
        assert!(s.add_key("Sam", Some("phone")).is_err(), "labels are one per member");
        assert_eq!(s.add_key("Sam", None).unwrap().1.label, "Key 2");
        // Both keys work and say which they are.
        assert_eq!(s.member_and_key(&phone).unwrap().1.label, "Phone");
        assert_eq!(s.member_and_key(&sam).unwrap().0.name, "Sam");
        // Off: refused, kept, and on again.
        assert!(!s.set_key("Sam", "Phone", Some(false), None).unwrap().enabled);
        assert!(s.member_by_key(&phone).is_none() && s.member_by_key(&sam).is_some());
        s.set_key("Sam", &k.id, Some(true), Some("Work phone")).unwrap();
        assert_eq!(s.member_and_key(&phone).unwrap().1.label, "Work phone");
        s.remove_key("Sam", "work phone").unwrap();
        assert!(s.member_by_key(&phone).is_none() && s.remove_key("Sam", "Work phone").is_err());
        // The last server admin's last key can't be switched off or removed.
        assert!(s.set_key("Ollie", ADMIN_KEY, Some(false), None).is_err());
        assert!(s.remove_key("Ollie", ADMIN_KEY).is_err());
        assert!(s.member_by_key(&admin).is_some());
        // A second admin key, and the first can go.
        let (laptop, _) = s.add_key("Ollie", Some("Laptop")).unwrap();
        s.set_key("Ollie", ADMIN_KEY, Some(false), None).unwrap();
        assert!(s.member_by_key(&admin).is_none() && s.member_by_key(&laptop).is_some());
        // Kept in the file: hashes and labels, never keys.
        let text = std::fs::read_to_string(dir.join("state.json")).unwrap();
        assert!(!text.contains(&laptop) && text.contains(&sha256(&laptop)) && !text.contains("key_sha256"));
        let again = Store::open(&dir).unwrap();
        assert!(again.member_by_key(&laptop).is_some() && again.member_by_key(&admin).is_none());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn an_invitation_gives_one_computer_a_key_once() {
        let dir = temp("invites");
        let s = Store::open(&dir).unwrap();
        let admin = s.setup("Acme", "Ollie").unwrap();
        s.add_org("Globex").unwrap();
        // Someone new: the member is made when the link is used, not before.
        let (token, invite) = s.invite(" Sam ", "Acme", Role::Suggest, false, "Ollie").unwrap();
        assert!(token.starts_with("psi_") && token.len() == 68 && !std::fs::read_to_string(dir.join("state.json")).unwrap().contains(&token));
        assert_eq!((invite.name.as_str(), invite.made_by.as_str(), invite.expires - invite.created), ("Sam", "Ollie", INVITE_LASTS));
        assert!(s.member("Sam").is_none() && s.invites(None).len() == 1 && s.invites(Some("nowhere")).is_empty());
        let (key, sam) = s.accept_invite(&token, "Sam's laptop").unwrap();
        assert_eq!((sam.role, sam.keys[0].label.as_str(), s.member_by_key(&key).unwrap().name.as_str()), (Role::Suggest, "Sam's laptop", "Sam"));
        // Once: the same link gives nothing more.
        assert!(s.accept_invite(&token, "Another").is_err() && s.invites(None).is_empty());
        // For a member, it is another computer: their role, a label of its own.
        let (second, invite) = s.invite("Sam", "Acme", Role::Edit, true, "Ollie").unwrap();
        assert_eq!((invite.role, invite.org_admin), (Role::Suggest, false));
        let (key2, sam) = s.accept_invite(&second, "Sam's laptop").unwrap();
        assert_eq!(sam.keys.iter().map(|k| k.label.as_str()).collect::<Vec<_>>(), ["Sam's laptop", "Sam's laptop 2"]);
        assert!(s.member_by_key(&key).is_some() && s.member_by_key(&key2).is_some() && sam.id == s.member("Sam").unwrap().id);
        // Not across organisations; a cancelled or old link doesn't work.
        assert!(s.invite("Sam", "Globex", Role::Edit, false, "Ollie").is_err());
        let (gone, i) = s.invite("Lee", "Acme", Role::Edit, false, "Ollie").unwrap();
        s.cancel_invite(&i.id).unwrap();
        assert!(s.accept_invite(&gone, "x").is_err() && s.cancel_invite(&i.id).is_err() && s.member("Lee").is_none());
        let (old, _) = s.invite("Lee", "Acme", Role::Edit, false, "Ollie").unwrap();
        s.lock().invites[0].expires = now() - 1;
        assert!(s.accept_invite(&old, "x").is_err() && s.invites(None).is_empty());
        // A link is for the member as they were: not once they are an admin, nor for a namesake elsewhere.
        let (stale, _) = s.invite("Sam", "Acme", Role::Edit, false, "Ollie").unwrap();
        s.update_member("Sam", None, Some(true), None).unwrap();
        assert!(s.accept_invite(&stale, "x").is_err());
        let (acme, _) = s.invite("Kim", "Acme", Role::Edit, false, "Ollie").unwrap();
        let (globex, _) = s.invite("Kim", "Globex", Role::Edit, false, "Ollie").unwrap();
        s.accept_invite(&globex, "Kim's laptop").unwrap();
        assert!(s.accept_invite(&acme, "x").is_err() && s.member("Kim").unwrap().keys.len() == 1);
        s.remove_member("Kim").unwrap();
        // Joining is in the activity list, newest first; the admin's key still works.
        assert_eq!(s.events(None).iter().map(|e| format!("{} {}", e.who, e.what)).collect::<Vec<_>>(), ["Kim joined from Kim's laptop", "Sam joined from Sam's laptop 2", "Sam joined from Sam's laptop"]);
        assert!(s.member_by_key(&admin).is_some());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_member_moves_to_another_organisation_with_their_keys() {
        let dir = temp("move");
        let s = Store::open(&dir).unwrap();
        s.setup("Acme", "Ollie").unwrap();
        let globex = s.add_org("Globex").unwrap();
        let key = s.add_member("Ada", "Acme", Role::Edit, true, false, None).unwrap();
        let id = s.member("Ada").unwrap().id;
        s.invite("Ada", "Acme", Role::Edit, false, "Ollie").unwrap();
        let ada = s.move_member("Ada", "Globex").unwrap();
        assert_eq!((ada.org == globex.id, ada.org_admin, ada.id == id), (true, false, true));
        assert!(s.member_by_key(&key).is_some() && s.invites(None).is_empty() && s.move_member("Ada", "Nowhere").is_err());
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn keys_come_and_go_without_moving_a_member() {
        let dir = temp("member-id");
        let s = Store::open(&dir).unwrap();
        s.setup("Acme", "Ollie").unwrap();
        let id = s.member("Ollie").unwrap().id;
        assert_eq!(id.len(), 32);
        s.add_key("Ollie", None).unwrap();
        s.new_member_key("Ollie", None).unwrap();
        assert_eq!(s.member("Ollie").unwrap().id, id, "the library's backup stays where it is");
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_state_file_with_one_key_per_member_is_upgraded() {
        let dir = temp("upgrade");
        std::fs::write(
            dir.join("state.json"),
            r#"{"orgs":[{"id":"o1","name":"TestOrg","created":1}],"members":[{"name":"Ollie","org":"o1","key_sha256":"aa11","role":"edit","org_admin":true,"server_admin":true,"created":1,"last_seen":5},{"name":"Sam","org":"o1","key_sha256":"bb22","created":2}]}"#,
        )
        .unwrap();
        let s = Store::open(&dir).unwrap();
        let ollie = s.member("Ollie").unwrap();
        // Same id as the library folder was named by; the old key is the admin key.
        assert_eq!((ollie.id.as_str(), ollie.keys.len(), ollie.keys[0].label.as_str(), ollie.keys[0].sha256.as_str(), ollie.keys[0].enabled), ("aa11", 1, ADMIN_KEY, "aa11", true));
        assert_eq!(s.member("Sam").unwrap().keys[0].label, "Key 1");
        // Written in the new form, and read back the same.
        let text = std::fs::read_to_string(dir.join("state.json")).unwrap();
        assert!(!text.contains("key_sha256") && text.contains("\"keys\""));
        assert_eq!(Store::open(&dir).unwrap().member("Ollie").unwrap().keys[0].label, ADMIN_KEY);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn a_server_from_before_organisations_is_moved_into_one() {
        let dir = temp("migrate");
        std::fs::write(dir.join("members.json"), r#"[{"name":"Ollie","key_sha256":"aa","created":1},{"name":"Sam","key_sha256":"bb","created":2}]"#).unwrap();
        let s = Store::open(&dir).unwrap();
        let m = s.members(None);
        assert_eq!(m.len(), 2);
        assert!(m[0].server_admin && !m[1].server_admin && m[0].org == m[1].org);
        assert!(!dir.join("members.json").exists() && dir.join("members.json.migrated").exists());
        assert_eq!(Store::open(&dir).unwrap().members(None).len(), 2);
        std::fs::remove_dir_all(&dir).unwrap();
    }

    #[test]
    fn links_go_when_the_access_they_came_from_does() {
        let dir = temp("links-go");
        let s = Store::open(&dir).unwrap();
        s.setup("Acme", "Ollie").unwrap();
        s.add_org("Globex").unwrap();
        s.add_member("Ada", "Acme", Role::Edit, true, false, None).unwrap();
        let (own, _) = s.invite("Ada", "Acme", Role::Edit, false, "Ada").unwrap();
        let (friend, _) = s.invite("Fay", "Acme", Role::Edit, true, "Ada").unwrap();
        let (kim, _) = s.invite("Kim", "Acme", Role::Edit, false, "Ollie").unwrap();
        // A leaked key replaced: a link made with it gives nothing back.
        s.new_member_key("Ada", None).unwrap();
        assert!(s.accept_invite(&own, "x").is_err() && s.accept_invite(&friend, "x").is_err());
        // Removed: the invitations they made go; a namesake's elsewhere stays.
        let (friend, _) = s.invite("Fay", "Acme", Role::Edit, true, "Ada").unwrap();
        let (namesake, _) = s.invite("Lee", "Globex", Role::Edit, false, "Ollie").unwrap();
        s.add_member("Lee", "Acme", Role::Edit, false, false, None).unwrap();
        s.remove_member("Lee").unwrap();
        s.remove_member("Ada").unwrap();
        assert!(s.accept_invite(&friend, "x").is_err());
        assert!(s.accept_invite(&namesake, "x").is_ok() && s.accept_invite(&kim, "x").is_ok());
        std::fs::remove_dir_all(&dir).unwrap();
    }
}
