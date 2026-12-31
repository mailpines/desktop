use rusqlite::{params, Connection};
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::path::Path;
use std::sync::Mutex;

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedFolder {
    pub mailbox: String,
    pub id: String,
    pub name: String,
    pub role: Option<String>,
    #[serde(rename = "totalEmails")]
    pub total_emails: i64,
    #[serde(rename = "unreadEmails")]
    pub unread_emails: i64,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct CachedMessage {
    pub mailbox: String,
    pub id: String,
    #[serde(rename = "threadId")]
    pub thread_id: Option<String>,
    pub from: Value,
    pub to: Value,
    pub subject: String,
    pub preview: String,
    #[serde(rename = "receivedAt")]
    pub received_at: String,
    pub keywords: Value,
    #[serde(rename = "hasAttachment")]
    pub has_attachment: bool,
    #[serde(rename = "mailboxIds")]
    pub mailbox_ids: Value,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub text: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub html: Option<String>,
    #[serde(rename = "htmlClipped", skip_serializing_if = "Option::is_none")]
    pub html_clipped: Option<bool>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub attachments: Option<Value>,
}

pub struct MailCache {
    conn: Mutex<Connection>,
}

impl MailCache {
    pub fn open(path: &Path) -> Result<Self, String> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent).map_err(|e| e.to_string())?;
        }
        let conn = Connection::open(path).map_err(|e| e.to_string())?;
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA temp_store = MEMORY;

             CREATE TABLE IF NOT EXISTS folders (
               mailbox TEXT NOT NULL,
               id TEXT NOT NULL,
               name TEXT NOT NULL,
               role TEXT,
               total_emails INTEGER NOT NULL DEFAULT 0,
               unread_emails INTEGER NOT NULL DEFAULT 0,
               PRIMARY KEY (mailbox, id)
             );

             CREATE TABLE IF NOT EXISTS messages (
               mailbox TEXT NOT NULL,
               id TEXT NOT NULL,
               thread_id TEXT,
               from_json TEXT NOT NULL DEFAULT '[]',
               to_json TEXT NOT NULL DEFAULT '[]',
               sender_text TEXT NOT NULL DEFAULT '',
               subject TEXT NOT NULL DEFAULT '',
               preview TEXT NOT NULL DEFAULT '',
               received_at TEXT NOT NULL DEFAULT '',
               is_seen INTEGER NOT NULL DEFAULT 0,
               is_flagged INTEGER NOT NULL DEFAULT 0,
               has_attachment INTEGER NOT NULL DEFAULT 0,
               keywords_json TEXT NOT NULL DEFAULT '{}',
               mailbox_ids_json TEXT NOT NULL DEFAULT '{}',
               text_body TEXT,
               html_body TEXT,
               html_clipped INTEGER NOT NULL DEFAULT 0,
               attachments_json TEXT,
               updated_at INTEGER NOT NULL DEFAULT 0,
               PRIMARY KEY (mailbox, id)
             );

             CREATE INDEX IF NOT EXISTS idx_messages_mailbox_time
               ON messages (mailbox, received_at DESC);
             CREATE INDEX IF NOT EXISTS idx_messages_time
               ON messages (received_at DESC);

             CREATE VIRTUAL TABLE IF NOT EXISTS messages_fts USING fts5(
               mailbox,
               msg_id UNINDEXED,
               subject,
               sender,
               preview,
               body,
               tokenize = 'unicode61'
             );",
        )
        .map_err(|e| e.to_string())?;
        Ok(Self {
            conn: Mutex::new(conn),
        })
    }

    pub fn upsert_folders(&self, mailbox: &str, folders: &[Value]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM folders WHERE mailbox = ?1", params![mailbox])
            .map_err(|e| e.to_string())?;
        {
            let mut stmt = tx
                .prepare(
                    "INSERT OR REPLACE INTO folders (mailbox, id, name, role, total_emails, unread_emails)
                     VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                )
                .map_err(|e| e.to_string())?;
            for f in folders {
                let id = f.get("id").and_then(|v| v.as_str()).unwrap_or("");
                if id.is_empty() {
                    continue;
                }
                let name = f.get("name").and_then(|v| v.as_str()).unwrap_or("");
                let role = f.get("role").and_then(|v| v.as_str());
                let total = f.get("totalEmails").and_then(|v| v.as_i64()).unwrap_or(0);
                let unread = f.get("unreadEmails").and_then(|v| v.as_i64()).unwrap_or(0);
                stmt.execute(params![mailbox, id, name, role, total, unread])
                    .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn get_folders(&self, mailbox: Option<&str>) -> Result<Vec<CachedFolder>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        if let Some(mb) = mailbox {
            let mut stmt = conn
                .prepare(
                    "SELECT mailbox, id, name, role, total_emails, unread_emails
                     FROM folders WHERE mailbox = ?1",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map(params![mb], |row| {
                    Ok(CachedFolder {
                        mailbox: row.get(0)?,
                        id: row.get(1)?,
                        name: row.get(2)?,
                        role: row.get(3)?,
                        total_emails: row.get(4)?,
                        unread_emails: row.get(5)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                out.push(r);
            }
        } else {
            let mut stmt = conn
                .prepare(
                    "SELECT mailbox, id, name, role, total_emails, unread_emails FROM folders",
                )
                .map_err(|e| e.to_string())?;
            let rows = stmt
                .query_map([], |row| {
                    Ok(CachedFolder {
                        mailbox: row.get(0)?,
                        id: row.get(1)?,
                        name: row.get(2)?,
                        role: row.get(3)?,
                        total_emails: row.get(4)?,
                        unread_emails: row.get(5)?,
                    })
                })
                .map_err(|e| e.to_string())?;
            for r in rows.flatten() {
                out.push(r);
            }
        }
        Ok(out)
    }

    fn format_sender(from_val: &Value) -> String {
        if let Some(arr) = from_val.as_array() {
            arr.iter()
                .filter_map(|item| {
                    let name = item.get("name").and_then(|v| v.as_str()).unwrap_or("");
                    let email = item.get("email").and_then(|v| v.as_str()).unwrap_or("");
                    if !name.is_empty() && !email.is_empty() {
                        Some(format!("{} {}", name, email))
                    } else if !email.is_empty() {
                        Some(email.to_string())
                    } else if !name.is_empty() {
                        Some(name.to_string())
                    } else {
                        None
                    }
                })
                .collect::<Vec<_>>()
                .join(", ")
        } else {
            String::new()
        }
    }

    pub fn upsert_messages(&self, mailbox: &str, messages: &[Value]) -> Result<(), String> {
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let now = chrono::Utc::now().timestamp();
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        for m in messages {
            let id = match m.get("id").and_then(|v| v.as_str()) {
                Some(s) if !s.is_empty() => s,
                _ => continue,
            };
            let thread_id = m.get("threadId").and_then(|v| v.as_str());
            let from_val = m.get("from").cloned().unwrap_or_else(|| Value::Array(vec![]));
            let to_val = m.get("to").cloned().unwrap_or_else(|| Value::Array(vec![]));
            let sender_text = Self::format_sender(&from_val);
            let subject = m.get("subject").and_then(|v| v.as_str()).unwrap_or("");
            let preview = m.get("preview").and_then(|v| v.as_str()).unwrap_or("");
            let received_at = m.get("receivedAt").and_then(|v| v.as_str()).unwrap_or("");
            let kw_val = m
                .get("keywords")
                .cloned()
                .unwrap_or_else(|| Value::Object(Default::default()));
            let is_seen = kw_val.get("$seen").and_then(|v| v.as_bool()).unwrap_or(false);
            let is_flagged = kw_val
                .get("$flagged")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let has_att = m
                .get("hasAttachment")
                .and_then(|v| v.as_bool())
                .unwrap_or(false);
            let mb_ids = m
                .get("mailboxIds")
                .cloned()
                .unwrap_or_else(|| Value::Object(Default::default()));

            tx.execute(
                "INSERT INTO messages (
                   mailbox, id, thread_id, from_json, to_json, sender_text, subject, preview,
                   received_at, is_seen, is_flagged, has_attachment, keywords_json, mailbox_ids_json, updated_at
                 ) VALUES (?1,?2,?3,?4,?5,?6,?7,?8,?9,?10,?11,?12,?13,?14,?15)
                 ON CONFLICT(mailbox, id) DO UPDATE SET
                   thread_id = excluded.thread_id,
                   from_json = excluded.from_json,
                   to_json = excluded.to_json,
                   sender_text = excluded.sender_text,
                   subject = excluded.subject,
                   preview = excluded.preview,
                   received_at = excluded.received_at,
                   is_seen = excluded.is_seen,
                   is_flagged = excluded.is_flagged,
                   has_attachment = excluded.has_attachment,
                   keywords_json = excluded.keywords_json,
                   mailbox_ids_json = excluded.mailbox_ids_json,
                   updated_at = excluded.updated_at",
                params![
                    mailbox,
                    id,
                    thread_id,
                    from_val.to_string(),
                    to_val.to_string(),
                    sender_text,
                    subject,
                    preview,
                    received_at,
                    if is_seen { 1 } else { 0 },
                    if is_flagged { 1 } else { 0 },
                    if has_att { 1 } else { 0 },
                    kw_val.to_string(),
                    mb_ids.to_string(),
                    now,
                ],
            )
            .map_err(|e| e.to_string())?;

            let existing_body: Option<String> = tx
                .query_row(
                    "SELECT text_body FROM messages WHERE mailbox = ?1 AND id = ?2",
                    params![mailbox, id],
                    |row| row.get(0),
                )
                .ok()
                .flatten();

            tx.execute(
                "DELETE FROM messages_fts WHERE mailbox = ?1 AND msg_id = ?2",
                params![mailbox, id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO messages_fts (mailbox, msg_id, subject, sender, preview, body)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![
                    mailbox,
                    id,
                    subject,
                    sender_text,
                    preview,
                    existing_body.unwrap_or_default()
                ],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn upsert_message_detail(&self, mailbox: &str, msg: &Value) -> Result<(), String> {
        let id = match msg.get("id").and_then(|v| v.as_str()) {
            Some(s) if !s.is_empty() => s,
            _ => return Ok(()),
        };
        let mut conn = self.conn.lock().map_err(|e| e.to_string())?;
        let tx = conn.transaction().map_err(|e| e.to_string())?;
        let text = msg.get("text").and_then(|v| v.as_str()).unwrap_or("");
        let html = msg.get("html").and_then(|v| v.as_str());
        let clipped = msg
            .get("htmlClipped")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);
        let attachments = msg.get("attachments").map(|v| v.to_string());
        let kw_val = msg
            .get("keywords")
            .cloned()
            .unwrap_or_else(|| Value::Object(Default::default()));
        let is_seen = kw_val.get("$seen").and_then(|v| v.as_bool()).unwrap_or(true);
        let is_flagged = kw_val
            .get("$flagged")
            .and_then(|v| v.as_bool())
            .unwrap_or(false);

        tx.execute(
            "UPDATE messages
             SET text_body = ?3, html_body = ?4, html_clipped = ?5, attachments_json = ?6,
                 keywords_json = ?7, is_seen = ?8, is_flagged = ?9, updated_at = ?10
             WHERE mailbox = ?1 AND id = ?2",
            params![
                mailbox,
                id,
                text,
                html,
                if clipped { 1 } else { 0 },
                attachments,
                kw_val.to_string(),
                if is_seen { 1 } else { 0 },
                if is_flagged { 1 } else { 0 },
                chrono::Utc::now().timestamp()
            ],
        )
        .map_err(|e| e.to_string())?;

        if let Ok((subject, sender, preview)) = tx.query_row(
            "SELECT subject, sender_text, preview FROM messages WHERE mailbox = ?1 AND id = ?2",
            params![mailbox, id],
            |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?)),
        ) {
            tx.execute(
                "DELETE FROM messages_fts WHERE mailbox = ?1 AND msg_id = ?2",
                params![mailbox, id],
            )
            .map_err(|e| e.to_string())?;
            tx.execute(
                "INSERT INTO messages_fts (mailbox, msg_id, subject, sender, preview, body)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
                params![mailbox, id, subject, sender, preview, text],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.commit().map_err(|e| e.to_string())
    }

    pub fn update_flag(
        &self,
        mailbox: &str,
        id: &str,
        flag: &str,
        value: bool,
    ) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let kw_str: Option<String> = conn
            .query_row(
                "SELECT keywords_json FROM messages WHERE mailbox = ?1 AND id = ?2",
                params![mailbox, id],
                |r| r.get(0),
            )
            .ok();
        let mut kw: serde_json::Map<String, Value> = kw_str
            .and_then(|s| serde_json::from_str(&s).ok())
            .unwrap_or_default();
        let key = if flag == "star" { "$flagged" } else { "$seen" };
        if value {
            kw.insert(key.to_string(), Value::Bool(true));
        } else {
            kw.remove(key);
        }
        let col = if flag == "star" { "is_flagged" } else { "is_seen" };
        let sql = format!(
            "UPDATE messages SET {} = ?3, keywords_json = ?4 WHERE mailbox = ?1 AND id = ?2",
            col
        );
        conn.execute(
            &sql,
            params![mailbox, id, if value { 1 } else { 0 }, Value::Object(kw).to_string()],
        )
        .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn update_folder(&self, mailbox: &str, id: &str, role: &str) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let folder_id: Option<String> = conn
            .query_row(
                "SELECT id FROM folders WHERE mailbox = ?1 AND role = ?2",
                params![mailbox, role],
                |r| r.get(0),
            )
            .ok();
        if let Some(fid) = folder_id {
            let mut map = serde_json::Map::new();
            map.insert(fid, Value::Bool(true));
            conn.execute(
                "UPDATE messages SET mailbox_ids_json = ?3 WHERE mailbox = ?1 AND id = ?2",
                params![mailbox, id, Value::Object(map).to_string()],
            )
            .map_err(|e| e.to_string())?;
        }
        Ok(())
    }

    fn row_to_message(row: &rusqlite::Row<'_>) -> rusqlite::Result<CachedMessage> {
        let from_str: String = row.get(3)?;
        let to_str: String = row.get(4)?;
        let kw_str: String = row.get(8)?;
        let mb_str: String = row.get(10)?;
        let att_str: Option<String> = row.get(14)?;
        Ok(CachedMessage {
            mailbox: row.get(0)?,
            id: row.get(1)?,
            thread_id: row.get(2)?,
            from: serde_json::from_str(&from_str).unwrap_or_else(|_| Value::Array(vec![])),
            to: serde_json::from_str(&to_str).unwrap_or_else(|_| Value::Array(vec![])),
            subject: row.get(5)?,
            preview: row.get(6)?,
            received_at: row.get(7)?,
            keywords: serde_json::from_str(&kw_str)
                .unwrap_or_else(|_| Value::Object(Default::default())),
            has_attachment: row.get::<_, i64>(9)? != 0,
            mailbox_ids: serde_json::from_str(&mb_str)
                .unwrap_or_else(|_| Value::Object(Default::default())),
            text: row.get(11)?,
            html: row.get(12)?,
            html_clipped: row.get::<_, Option<i64>>(13)?.map(|v| v != 0),
            attachments: att_str.and_then(|s| serde_json::from_str(&s).ok()),
        })
    }

    pub fn list_messages(
        &self,
        mailbox: Option<&str>,
        folder_role: &str,
        limit: i64,
    ) -> Result<Vec<CachedMessage>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut all = Vec::new();
        let sql = "SELECT mailbox, id, thread_id, from_json, to_json, subject, preview,
                          received_at, keywords_json, has_attachment, mailbox_ids_json,
                          text_body, html_body, html_clipped, attachments_json
                   FROM messages
                   WHERE (?1 IS NULL OR mailbox = ?1)
                   ORDER BY received_at DESC
                   LIMIT 300";
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![mailbox], Self::row_to_message)
            .map_err(|e| e.to_string())?;

        // Build lookup map of (mailbox, role) -> folder_id
        let mut role_map = std::collections::HashMap::<(String, String), String>::new();
        if let Ok(mut fstmt) =
            conn.prepare("SELECT mailbox, role, id FROM folders WHERE role IS NOT NULL")
        {
            if let Ok(frows) = fstmt.query_map([], |r| {
                Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?, r.get::<_, String>(2)?))
            }) {
                for (mb, role, fid) in frows.flatten() {
                    role_map.insert((mb, role), fid);
                }
            }
        }

        for msg in rows.flatten() {
            let include = match folder_role {
                "all" => true,
                "starred" => msg
                    .keywords
                    .get("$flagged")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false),
                role => {
                    if let Some(fid) = role_map.get(&(msg.mailbox.clone(), role.to_string())) {
                        msg.mailbox_ids
                            .get(fid)
                            .and_then(|v| v.as_bool())
                            .unwrap_or(false)
                    } else {
                        false
                    }
                }
            };
            if include {
                all.push(msg);
                if all.len() as i64 >= limit {
                    break;
                }
            }
        }
        Ok(all)
    }

    pub fn get_message(&self, mailbox: &str, id: &str) -> Result<Option<CachedMessage>, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let mut stmt = conn
            .prepare(
                "SELECT mailbox, id, thread_id, from_json, to_json, subject, preview,
                        received_at, keywords_json, has_attachment, mailbox_ids_json,
                        text_body, html_body, html_clipped, attachments_json
                 FROM messages WHERE mailbox = ?1 AND id = ?2",
            )
            .map_err(|e| e.to_string())?;
        let mut rows = stmt
            .query_map(params![mailbox, id], Self::row_to_message)
            .map_err(|e| e.to_string())?;
        Ok(rows.next().and_then(|r| r.ok()))
    }

    /// Ultra-fast `<5ms` offline full-text search using SQLite FTS5.
    pub fn search_fts(
        &self,
        mailbox: Option<&str>,
        query: &str,
        limit: i64,
    ) -> Result<Vec<CachedMessage>, String> {
        let terms: Vec<String> = query
            .split_whitespace()
            .filter_map(|w| {
                let clean: String = w
                    .chars()
                    .filter(|c| c.is_alphanumeric() || *c == '@' || *c == '.' || *c == '-' || *c == '_')
                    .collect();
                if clean.is_empty() {
                    None
                } else {
                    Some(format!("\"{}\"*", clean))
                }
            })
            .collect();
        if terms.is_empty() {
            return Ok(vec![]);
        }
        let match_expr = terms.join(" AND ");
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        let sql = "SELECT m.mailbox, m.id, m.thread_id, m.from_json, m.to_json, m.subject, m.preview,
                          m.received_at, m.keywords_json, m.has_attachment, m.mailbox_ids_json,
                          m.text_body, m.html_body, m.html_clipped, m.attachments_json
                   FROM messages_fts f
                   JOIN messages m ON m.mailbox = f.mailbox AND m.id = f.msg_id
                   WHERE messages_fts MATCH ?1 AND (?2 IS NULL OR m.mailbox = ?2)
                   ORDER BY m.received_at DESC
                   LIMIT ?3";
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![match_expr, mailbox, limit], Self::row_to_message)
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn clear_all(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        conn.execute_batch("DELETE FROM messages; DELETE FROM messages_fts; DELETE FROM folders;")
            .map_err(|e| e.to_string())
    }
}
