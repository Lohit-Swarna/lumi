//! Where sign-ins are kept.
//!
//! - Refresh tokens: the OS keychain (service `ai.lumi.desktop`, account `<provider>:<sub>`) through
//!   the [`SecretStore`] trait. Production uses [`KeyringStore`] (macOS Keychain, Windows Credential
//!   Manager, Secret Service on Linux); tests use [`MemoryStore`].
//! - The list of accounts (no secrets): `accounts.json` in the app data dir.

use super::error::{AuthError, AuthResult};
use super::provider::ProviderId;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

pub const KEYCHAIN_SERVICE: &str = "ai.lumi.desktop";

pub trait SecretStore: Send + Sync {
    fn get(&self, account: &str) -> AuthResult<Option<String>>;
    fn set(&self, account: &str, secret: &str) -> AuthResult<()>;
    /// Deleting a missing entry is not an error.
    fn delete(&self, account: &str) -> AuthResult<()>;
}

pub struct KeyringStore {
    service: String,
}

impl KeyringStore {
    pub fn new(service: &str) -> Self {
        Self { service: service.to_string() }
    }

    fn entry(&self, account: &str) -> AuthResult<keyring::Entry> {
        keyring::Entry::new(&self.service, account).map_err(keychain_error)
    }
}

/// A clear message for the person (and the log); Linux without a keyring daemon is the usual case.
pub fn keychain_error(e: keyring::Error) -> AuthError {
    let hint = if cfg!(target_os = "linux") {
        " Lumi keeps your sign-in in the system keyring; install and unlock one (for example GNOME Keyring or KWallet) and try again."
    } else {
        ""
    };
    let what = match &e {
        keyring::Error::NoStorageAccess(_) => "the keychain is locked or not available",
        keyring::Error::PlatformFailure(_) => "the keychain is not available",
        _ => "the keychain refused the request",
    };
    AuthError::keychain(format!("{what} ({e}).{hint}"))
}

impl SecretStore for KeyringStore {
    fn get(&self, account: &str) -> AuthResult<Option<String>> {
        match self.entry(account)?.get_password() {
            Ok(s) => Ok(Some(s)),
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(keychain_error(e)),
        }
    }

    fn set(&self, account: &str, secret: &str) -> AuthResult<()> {
        self.entry(account)?.set_password(secret).map_err(keychain_error)
    }

    fn delete(&self, account: &str) -> AuthResult<()> {
        match self.entry(account)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => Ok(()),
            Err(e) => Err(keychain_error(e)),
        }
    }
}

/// In-memory secrets for tests (and a fallback nobody uses in production).
#[derive(Default)]
pub struct MemoryStore {
    pub items: Mutex<HashMap<String, String>>,
    /// tests: make every call fail like a missing keyring daemon
    pub broken: std::sync::atomic::AtomicBool,
}

impl MemoryStore {
    fn check(&self) -> AuthResult<()> {
        if self.broken.load(std::sync::atomic::Ordering::Relaxed) {
            return Err(AuthError::keychain("the keychain is not available (test)"));
        }
        Ok(())
    }
}

impl SecretStore for MemoryStore {
    fn get(&self, account: &str) -> AuthResult<Option<String>> {
        self.check()?;
        Ok(self.items.lock().unwrap().get(account).cloned())
    }
    fn set(&self, account: &str, secret: &str) -> AuthResult<()> {
        self.check()?;
        self.items.lock().unwrap().insert(account.to_string(), secret.to_string());
        Ok(())
    }
    fn delete(&self, account: &str) -> AuthResult<()> {
        self.check()?;
        self.items.lock().unwrap().remove(account);
        Ok(())
    }
}

/// What Lumi may do with an account's calendar.
#[derive(Clone, Copy, Debug, Default, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "snake_case")]
pub enum CalendarAccess {
    /// not asked yet
    #[default]
    NotAsked,
    Granted,
    Skipped,
    /// this provider has no calendar (Claude)
    None,
}

#[derive(Clone, Debug, PartialEq, Serialize, Deserialize)]
pub struct Account {
    /// `<provider>:<sub>`; also the keychain account name
    pub id: String,
    pub provider: ProviderId,
    pub sub: String,
    #[serde(default)]
    pub email: String,
    #[serde(default)]
    pub name: String,
    #[serde(default)]
    pub picture: String,
    #[serde(default)]
    pub calendar: CalendarAccess,
    #[serde(default)]
    pub added_at: String,
    /// the provider refused the saved sign-in: sign in again
    #[serde(default)]
    pub needs_sign_in: bool,
}

pub fn account_id(provider: ProviderId, sub: &str) -> String {
    format!("{}:{sub}", provider.as_str())
}

#[derive(Clone, Debug, Default, PartialEq, Serialize, Deserialize)]
pub struct AccountsFile {
    #[serde(default = "one")]
    pub version: u32,
    #[serde(default)]
    pub active: Option<String>,
    #[serde(default)]
    pub accounts: Vec<Account>,
    /// development builds: the person chose "Continue without an account"
    #[serde(default)]
    pub without_account: bool,
}

fn one() -> u32 {
    1
}

impl AccountsFile {
    pub fn get(&self, id: &str) -> Option<&Account> {
        self.accounts.iter().find(|a| a.id == id)
    }

    pub fn active_account(&self) -> Option<&Account> {
        self.active.as_deref().and_then(|id| self.get(id))
    }

    /// Add or update an account (keeping its calendar choice) and make it active.
    pub fn upsert_active(&mut self, mut a: Account) {
        if let Some(old) = self.accounts.iter_mut().find(|x| x.id == a.id) {
            if a.calendar == CalendarAccess::NotAsked {
                a.calendar = old.calendar;
            }
            if a.added_at.is_empty() {
                a.added_at = old.added_at.clone();
            }
            *old = a.clone();
        } else {
            self.accounts.push(a.clone());
        }
        self.active = Some(a.id);
        self.without_account = false;
    }

    /// Remove an account; if it was active, the first remaining one becomes active.
    pub fn remove(&mut self, id: &str) -> Option<Account> {
        let pos = self.accounts.iter().position(|a| a.id == id)?;
        let gone = self.accounts.remove(pos);
        if self.active.as_deref() == Some(id) {
            self.active = self.accounts.first().map(|a| a.id.clone());
        }
        Some(gone)
    }
}

pub struct AccountsStore {
    path: PathBuf,
    inner: Mutex<AccountsFile>,
}

impl AccountsStore {
    pub fn open(path: PathBuf) -> Self {
        let file = std::fs::read_to_string(&path)
            .ok()
            .and_then(|t| serde_json::from_str::<AccountsFile>(&t).ok())
            .unwrap_or_default();
        Self { path, inner: Mutex::new(file) }
    }

    pub fn path(&self) -> &Path {
        &self.path
    }

    pub fn get(&self) -> AccountsFile {
        self.inner.lock().unwrap().clone()
    }

    pub fn update<T>(&self, f: impl FnOnce(&mut AccountsFile) -> T) -> AuthResult<T> {
        let mut g = self.inner.lock().unwrap();
        let mut next = g.clone();
        let out = f(&mut next);
        write_private(&self.path, &serde_json::to_vec_pretty(&next).unwrap_or_default())
            .map_err(|e| AuthError::invalid(format!("could not save the account list: {e}")))?;
        *g = next;
        Ok(out)
    }

    /// Forget everything and remove the file.
    pub fn clear(&self) -> AuthResult<()> {
        let mut g = self.inner.lock().unwrap();
        match std::fs::remove_file(&self.path) {
            Ok(()) => {}
            Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
            Err(e) => return Err(AuthError::invalid(format!("could not remove the account list: {e}"))),
        }
        *g = AccountsFile::default();
        Ok(())
    }
}

/// Atomic write, readable by this user only.
fn write_private(path: &Path, bytes: &[u8]) -> std::io::Result<()> {
    if let Some(dir) = path.parent() {
        std::fs::create_dir_all(dir)?;
    }
    let tmp = path.with_extension("json.tmp");
    {
        use std::io::Write;
        let mut opts = std::fs::OpenOptions::new();
        opts.write(true).create(true).truncate(true);
        #[cfg(unix)]
        {
            use std::os::unix::fs::OpenOptionsExt;
            opts.mode(0o600);
        }
        let mut f = opts.open(&tmp)?;
        f.write_all(bytes)?;
        f.sync_all()?;
    }
    std::fs::rename(&tmp, path)
}

#[cfg(test)]
mod tests {
    use super::*;

    fn acct(provider: ProviderId, sub: &str) -> Account {
        Account {
            id: account_id(provider, sub),
            provider,
            sub: sub.into(),
            email: format!("{sub}@example.com"),
            name: sub.into(),
            picture: String::new(),
            calendar: CalendarAccess::NotAsked,
            added_at: "2026-12-24T10:00:00Z".into(),
            needs_sign_in: false,
        }
    }

    #[test]
    fn memory_store_roundtrip() {
        let m = MemoryStore::default();
        assert_eq!(m.get("google:1").unwrap(), None);
        m.set("google:1", "rt").unwrap();
        assert_eq!(m.get("google:1").unwrap().as_deref(), Some("rt"));
        m.delete("google:1").unwrap();
        m.delete("google:1").unwrap();
        assert_eq!(m.get("google:1").unwrap(), None);
        m.broken.store(true, std::sync::atomic::Ordering::Relaxed);
        assert_eq!(m.get("x").unwrap_err().code, super::super::error::ErrorCode::Keychain);
    }

    #[test]
    fn accounts_file_switching_and_removal() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("accounts.json");
        let store = AccountsStore::open(path.clone());
        store.update(|f| f.upsert_active(acct(ProviderId::Google, "a"))).unwrap();
        store
            .update(|f| {
                f.accounts[0].calendar = CalendarAccess::Granted;
                f.upsert_active(acct(ProviderId::Microsoft, "b"))
            })
            .unwrap();
        assert_eq!(store.get().active.as_deref(), Some("microsoft:b"));
        // signing in again keeps the calendar choice and the date it was added
        let mut again = acct(ProviderId::Google, "a");
        again.added_at = String::new();
        again.name = "A again".into();
        store.update(|f| f.upsert_active(again)).unwrap();
        let f = store.get();
        assert_eq!(f.accounts.len(), 2);
        assert_eq!(f.active.as_deref(), Some("google:a"));
        let a = f.get("google:a").unwrap();
        assert_eq!(a.calendar, CalendarAccess::Granted);
        assert_eq!(a.name, "A again");
        assert_eq!(a.added_at, "2026-12-24T10:00:00Z");
        // persisted, without secrets
        let reopened = AccountsStore::open(path.clone());
        assert_eq!(reopened.get(), f);
        let text = std::fs::read_to_string(&path).unwrap();
        assert!(!text.contains("token"));
        #[cfg(unix)]
        {
            use std::os::unix::fs::PermissionsExt;
            assert_eq!(std::fs::metadata(&path).unwrap().permissions().mode() & 0o777, 0o600);
        }
        // removing the active account activates the next one
        store.update(|f| f.remove("google:a")).unwrap();
        assert_eq!(store.get().active.as_deref(), Some("microsoft:b"));
        store.update(|f| f.remove("microsoft:b")).unwrap();
        assert_eq!(store.get().active, None);
        store.clear().unwrap();
        assert!(!path.exists());
        store.clear().unwrap();
    }

    #[test]
    fn corrupt_file_starts_empty() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("accounts.json");
        std::fs::write(&path, "{oops").unwrap();
        assert_eq!(AccountsStore::open(path).get(), AccountsFile::default());
    }
}
