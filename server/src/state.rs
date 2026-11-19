//! The server's state: organisations and their members, in one file
//! (`data/state.json`, readable only by the server's user), held in memory.
//!
//! Each organisation has one shared folder (its documents, in
//! `data/orgs/<id>/folder.git`), which every member has in their own app.
//! A member's role decides what they may do in it: edit (the default),
//! suggest or view. A member may also be an organisation admin (manages
//! its members) or a server admin (manages everything). Access keys are
//! stored only as their SHA-256.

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

#[derive(Serialize, Deserialize, Clone, Debug)]
pub struct Member {
    pub name: String,
    /// The organisation's id.
    pub org: String,
    /// SHA-256 of the access key: the key itself is never stored.
    pub key_sha256: String,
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

#[derive(Serialize, Deserialize, Default)]
struct Data {
    orgs: Vec<Org>,
    members: Vec<Member>,
}

pub struct Store {
    file: PathBuf,
    data: Mutex<Data>,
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

/// A new access key: 192 random bits.
pub fn new_key() -> String {
    format!("plk_{}", random_hex(24))
}

/// Names of people and organisations: trimmed, no control characters, 1–80 characters.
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
        let store = Store { file, data: Mutex::new(state), seen: Mutex::new(false) };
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

    /// The member whose access key this is, noted as seen now.
    pub fn member_by_key(&self, key: &str) -> Option<Member> {
        if key.is_empty() {
            return None;
        }
        let hash = sha256(key);
        let mut d = self.lock();
        let m = d.members.iter_mut().find(|m| m.key_sha256 == hash)?;
        let t = now();
        // To the minute: no save for every request.
        if t / 60 != m.last_seen / 60 {
            m.last_seen = t;
            *self.seen.lock().unwrap_or_else(|e| e.into_inner()) = true;
        }
        Some(m.clone())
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

    /// The first organisation and its first member, a server admin: what a
    /// new server needs. Returns the member's access key.
    pub fn setup(&self, org: &str, name: &str) -> Result<String, String> {
        if !self.lock().orgs.is_empty() {
            return Err("This server is already set up: add members with add-member.".into());
        }
        let org = self.add_org(org)?;
        self.add_member(name, &org.id, Role::Edit, true, true)
    }

    /// A new member of organisation `org` (its id or name). Returns their
    /// access key, which is shown once and never stored.
    pub fn add_member(&self, name: &str, org: &str, role: Role, org_admin: bool, server_admin: bool) -> Result<String, String> {
        let name = clean_name(name, "member")?;
        let org = self.org(org).or_else(|| self.org_by_name(org)).ok_or(format!("There is no organisation {org}."))?;
        if self.member(&name).is_some() {
            return Err(format!("There is already a member called {name}."));
        }
        let key = new_key();
        self.lock().members.push(Member { name, org: org.id, key_sha256: sha256(&key), role, org_admin, server_admin, created: now(), last_seen: 0 });
        self.save()?;
        Ok(key)
    }

    pub fn remove_member(&self, name: &str) -> Result<(), String> {
        let mut d = self.lock();
        let before = d.members.len();
        d.members.retain(|m| m.name != name);
        if d.members.len() == before {
            return Err(format!("There is no member called {name}."));
        }
        drop(d);
        self.save()
    }

    /// A new access key for a member: the old one stops working.
    pub fn new_member_key(&self, name: &str) -> Result<String, String> {
        let key = new_key();
        let mut d = self.lock();
        let m = d.members.iter_mut().find(|m| m.name == name).ok_or(format!("There is no member called {name}."))?;
        m.key_sha256 = sha256(&key);
        drop(d);
        self.save()?;
        Ok(key)
    }

    /// Change a member's role or admin rights. A server always keeps one server admin.
    pub fn update_member(&self, name: &str, role: Option<Role>, org_admin: Option<bool>, server_admin: Option<bool>) -> Result<Member, String> {
        let mut d = self.lock();
        if server_admin == Some(false) && d.members.iter().filter(|m| m.server_admin).count() == 1 && d.members.iter().any(|m| m.name == name && m.server_admin) {
            return Err("A server needs at least one server admin.".into());
        }
        let m = d.members.iter_mut().find(|m| m.name == name).ok_or(format!("There is no member called {name}."))?;
        if let Some(r) = role {
            m.role = r;
        }
        if let Some(a) = org_admin {
            m.org_admin = a;
        }
        if let Some(a) = server_admin {
            m.server_admin = a;
        }
        let out = m.clone();
        drop(d);
        self.save()?;
        Ok(out)
    }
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
        .map(|(i, o)| Member { name: o.name, org: org.id.clone(), key_sha256: o.key_sha256, role: Role::Edit, org_admin: i == 0, server_admin: i == 0, created: o.created, last_seen: 0 })
        .collect();
    Ok(Data { orgs: vec![org], members })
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
        assert!(key.starts_with("plk_") && key.len() == 52);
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
        s.add_member("Sam", "acme", Role::Suggest, false, false).unwrap();
        s.add_member("Kim", &other.id, Role::View, true, false).unwrap();
        assert!(s.add_member("Sam", "Acme", Role::Edit, false, false).is_err(), "names are unique");
        assert!(s.add_member("Lee", "Nowhere", Role::Edit, false, false).is_err());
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
        let new = s.new_member_key("Ollie").unwrap();
        assert!(s.member_by_key(&old).is_none() && s.member_by_key(&new).is_some());
        assert!(s.update_member("Ollie", None, None, Some(false)).is_err());
        s.add_member("Sam", "Acme", Role::Edit, false, true).unwrap();
        assert!(!s.update_member("Ollie", Some(Role::View), None, Some(false)).unwrap().server_admin);
        s.remove_member("Sam").unwrap();
        assert!(s.remove_member("Sam").is_err());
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
}
