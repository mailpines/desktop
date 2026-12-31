use keyring::Entry;
use serde::{Deserialize, Serialize};
use std::collections::HashMap;
use std::sync::Mutex;

const SERVICE: &str = "uz.mailpines.desktop";
const SESSION_KEY: &str = "workspace_session";

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct StoredSession {
    pub server: String,
    pub token: String,
}

/// Secure OS keychain wrapper (Windows Credential Manager, macOS Keychain,
/// Linux Secret Service) with an in-memory hot cache to avoid repeated OS IPC.
pub struct Vault {
    session: Mutex<Option<StoredSession>>,
    mailboxes: Mutex<HashMap<String, String>>,
}

impl Vault {
    pub fn new() -> Self {
        let initial_session = Self::read_session_keychain().ok().flatten();
        Self {
            session: Mutex::new(initial_session),
            mailboxes: Mutex::new(HashMap::new()),
        }
    }

    fn read_session_keychain() -> Result<Option<StoredSession>, String> {
        let entry = Entry::new(SERVICE, SESSION_KEY).map_err(|e| e.to_string())?;
        match entry.get_password() {
            Ok(raw) => {
                let parsed: StoredSession =
                    serde_json::from_str(&raw).map_err(|e| e.to_string())?;
                Ok(Some(parsed))
            }
            Err(keyring::Error::NoEntry) => Ok(None),
            Err(e) => Err(e.to_string()),
        }
    }

    pub fn get_session(&self) -> Option<StoredSession> {
        if let Ok(guard) = self.session.lock() {
            if let Some(s) = guard.as_ref() {
                return Some(s.clone());
            }
        }
        if let Ok(Some(s)) = Self::read_session_keychain() {
            if let Ok(mut guard) = self.session.lock() {
                *guard = Some(s.clone());
            }
            return Some(s);
        }
        None
    }

    pub fn save_session(&self, server: String, token: String) -> Result<(), String> {
        let sess = StoredSession { server, token };
        let payload = serde_json::to_string(&sess).map_err(|e| e.to_string())?;
        let entry = Entry::new(SERVICE, SESSION_KEY).map_err(|e| e.to_string())?;
        entry.set_password(&payload).map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.session.lock() {
            *guard = Some(sess);
        }
        Ok(())
    }

    pub fn clear_session(&self) {
        if let Ok(entry) = Entry::new(SERVICE, SESSION_KEY) {
            let _ = entry.delete_credential();
        }
        if let Ok(mut guard) = self.session.lock() {
            *guard = None;
        }
    }

    fn mailbox_key(email: &str) -> String {
        format!("mailbox:{}", email.trim().to_lowercase())
    }

    pub fn save_mailbox_password(&self, email: &str, password: &str) -> Result<(), String> {
        let normalized = email.trim().to_lowercase();
        let entry = Entry::new(SERVICE, &Self::mailbox_key(&normalized))
            .map_err(|e| e.to_string())?;
        entry.set_password(password).map_err(|e| e.to_string())?;
        if let Ok(mut guard) = self.mailboxes.lock() {
            guard.insert(normalized, password.to_string());
        }
        Ok(())
    }

    pub fn get_mailbox_password(&self, email: &str) -> Option<String> {
        let normalized = email.trim().to_lowercase();
        if let Ok(guard) = self.mailboxes.lock() {
            if let Some(pw) = guard.get(&normalized) {
                return Some(pw.clone());
            }
        }
        let entry = Entry::new(SERVICE, &Self::mailbox_key(&normalized)).ok()?;
        match entry.get_password() {
            Ok(pw) => {
                if let Ok(mut guard) = self.mailboxes.lock() {
                    guard.insert(normalized, pw.clone());
                }
                Some(pw)
            }
            Err(_) => None,
        }
    }

    pub fn remove_mailbox_password(&self, email: &str) {
        let normalized = email.trim().to_lowercase();
        if let Ok(entry) = Entry::new(SERVICE, &Self::mailbox_key(&normalized)) {
            let _ = entry.delete_credential();
        }
        if let Ok(mut guard) = self.mailboxes.lock() {
            guard.remove(&normalized);
        }
    }

    pub fn clear_mailboxes(&self, emails: &[String]) {
        for email in emails {
            self.remove_mailbox_password(email);
        }
        if let Ok(mut guard) = self.mailboxes.lock() {
            for email in guard.keys() {
                if let Ok(entry) = Entry::new(SERVICE, &Self::mailbox_key(email)) {
                    let _ = entry.delete_credential();
                }
            }
            guard.clear();
        }
    }
}
