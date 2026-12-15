use super::{launcher_only, Message};
use rusqlite::{params, Connection, Result};
use serde::Serialize;
use tauri::{Manager, Webview};

use security_framework::passwords::{get_generic_password, set_generic_password};
use std::{
    fs::{File, OpenOptions},
    io::Read,
    os::unix::fs::OpenOptionsExt,
    path::Path,
    sync::Mutex,
};
use zeroize::Zeroizing;

#[derive(Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Preview {
    bookmarked: bool,
    custom_title: Option<String>,
    id: String,
    country: Option<String>,
    at: i64,
    text: String,
    /// Whether the last message was the user's own.
    mine: bool,
    count: i64,
    /// When the first message arrived.
    started: i64,
}

fn initialize(db: &Connection) -> Result<()> {
    db.execute_batch(
        "PRAGMA foreign_keys = ON;
         PRAGMA secure_delete = ON;
         CREATE TABLE IF NOT EXISTS chats (
           id TEXT PRIMARY KEY, country TEXT, updated INTEGER NOT NULL
         );
         CREATE TABLE IF NOT EXISTS messages (
           chat TEXT REFERENCES chats(id) ON DELETE CASCADE,
           seq INTEGER, at INTEGER NOT NULL, mine INTEGER NOT NULL, text TEXT NOT NULL,
           PRIMARY KEY(chat, seq)
         ) WITHOUT ROWID;
         CREATE TABLE IF NOT EXISTS chat_metadata (
           chat TEXT PRIMARY KEY REFERENCES chats(id) ON DELETE CASCADE,
           bookmarked INTEGER NOT NULL DEFAULT 0, title TEXT
         );
         CREATE TABLE IF NOT EXISTS daily_statistics (
           day INTEGER PRIMARY KEY, matches INTEGER, chats INTEGER, duration INTEGER,
           longest INTEGER, sent INTEGER, received INTEGER, search INTEGER, skips INTEGER
         );
         CREATE TABLE IF NOT EXISTS country_statistics (
           day INTEGER, code TEXT, total INTEGER, PRIMARY KEY(day,code)
         );
         CREATE TABLE IF NOT EXISTS cookies (
           name TEXT NOT NULL, value TEXT NOT NULL, domain TEXT NOT NULL, path TEXT NOT NULL,
           expires INTEGER NOT NULL, secure INTEGER NOT NULL, http_only INTEGER NOT NULL,
           same_site TEXT, PRIMARY KEY(name, domain, path)
         ) WITHOUT ROWID;",
    )
}

type DbResult<T> = std::result::Result<T, Box<dyn std::error::Error>>;
const SERVICE: &str = "dev.twostrangers.desktop.history";
const ACCOUNT: &str = "database-v1";
static DB: Mutex<Option<Connection>> = Mutex::new(None);

fn keychain(account: &str, may_create: bool) -> DbResult<Zeroizing<Vec<u8>>> {
    let key = match get_generic_password(SERVICE, account) {
        Ok(key) => Zeroizing::new(key),
        Err(e) if e.code() == -25300 && may_create => {
            let mut key = Zeroizing::new(vec![0; 32]);
            getrandom::fill(&mut key).map_err(|_| "Random key unavailable")?;
            set_generic_password(SERVICE, account, &key)?;
            if Zeroizing::new(get_generic_password(SERVICE, account)?) != key {
                return Err("Key verification failed".into());
            }
            key
        }
        Err(e) => return Err(e.into()),
    };
    if key.len() != 32 {
        return Err("Invalid key".into());
    }
    Ok(key)
}

fn encrypted(path: &Path, key: &str) -> DbResult<Connection> {
    let db = Connection::open(path)?;
    // SQLCipher raw keys avoid repeating a passphrase KDF for random key material.
    db.pragma_update(None, "key", key)?;
    let _: String = db.query_row("PRAGMA cipher_version", [], |r| r.get(0))?;
    db.execute_batch("PRAGMA temp_store=MEMORY; PRAGMA foreign_keys=ON; PRAGMA secure_delete=ON;")?;
    let _: i64 = db.query_row("SELECT count(*) FROM sqlite_master", [], |r| r.get(0))?;
    Ok(db)
}

fn counts(db: &Connection) -> Result<(i64, i64)> {
    db.query_row(
        "SELECT (SELECT count(*) FROM chats),(SELECT count(*) FROM messages)",
        [],
        |r| Ok((r.get(0)?, r.get(1)?)),
    )
}

fn open_store(
    dir: &Path,
    load: impl FnOnce(bool) -> DbResult<Zeroizing<Vec<u8>>>,
) -> DbResult<Connection> {
    std::fs::create_dir_all(dir)?;
    let lock = OpenOptions::new()
        .create(true)
        .append(true)
        .mode(0o600)
        .open(dir.join("history.lock"))?;
    lock.lock()?;
    let path = dir.join("history.sqlite3");
    let mut file = OpenOptions::new()
        .read(true)
        .append(true)
        .create(true)
        .mode(0o600)
        .open(&path)?;
    let empty = file.metadata()?.len() == 0;
    let mut header = [0; 16];
    if !empty {
        file.read_exact(&mut header)?;
    }
    let plaintext = header == *b"SQLite format 3\0";
    let bytes = load(empty || plaintext)?;
    let mut key = Zeroizing::new(String::with_capacity(67));
    key.push_str("x'");
    use std::fmt::Write;
    for byte in bytes.iter() {
        write!(&mut *key, "{byte:02x}")?;
    }
    key.push('\'');
    // Keep the original locked until a separately reopened, verified export
    // replaces it atomically on the same filesystem.
    if plaintext {
        let original = Connection::open(&path)?;
        let tmp = tempfile::NamedTempFile::new_in(dir)?;
        original.execute_batch(
            "PRAGMA temp_store=MEMORY; PRAGMA journal_mode=DELETE; PRAGMA locking_mode=EXCLUSIVE;",
        )?;
        original.execute(
            "ATTACH DATABASE ?1 AS protected KEY ?2",
            params![tmp.path().to_str().ok_or("Invalid path")?, key.as_str()],
        )?;
        original.execute_batch("BEGIN EXCLUSIVE; SELECT sqlcipher_export('protected'); COMMIT; DETACH DATABASE protected;")?;
        {
            let check = encrypted(tmp.path(), &key)?;
            let integrity: String = check.query_row("PRAGMA integrity_check", [], |r| r.get(0))?;
            if integrity != "ok" || counts(&check)? != counts(&original)? {
                return Err("Migration verification failed".into());
            }
        }
        tmp.as_file().sync_all()?;
        tmp.persist(&path)?;
        drop(original);
        File::open(dir)?.sync_all()?;
    }
    let db = encrypted(&path, &key)?;
    initialize(&db)?;
    Ok(db)
}

async fn database<T: Send + 'static>(
    view: Webview,
    operation: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    launcher_only(&view)?;
    store(view.app_handle(), operation).await
}

/// Runs `operation` on the encrypted store. For app code that is not a launcher command
/// (saved Cloudflare cookies are restored while the site view is created).
pub(crate) async fn store<R: tauri::Runtime, T: Send + 'static>(
    app: &tauri::AppHandle<R>,
    operation: impl FnOnce(&mut Connection) -> Result<T> + Send + 'static,
) -> std::result::Result<T, String> {
    let dir = app
        .path()
        .app_data_dir()
        .map_err(|_| "History unavailable")?;
    tauri::async_runtime::spawn_blocking(move || {
        let mut db = DB.lock().map_err(|_| "History unavailable")?;
        if db.is_none() {
            *db = Some(
                open_store(&dir, |create| keychain(ACCOUNT, create))
                    .map_err(|_| "Encrypted history unavailable")?,
            );
        }
        operation(db.as_mut().unwrap()).map_err(|_| "History operation failed".to_string())
    })
    .await
    .map_err(|_| "History worker unavailable")?
}

fn append(
    db: &mut Connection,
    id: &str,
    country: Option<String>,
    messages: Vec<Message>,
) -> Result<()> {
    let tx = db.transaction()?;
    if let Some(last) = messages.iter().map(|m| m.at).max() {
        tx.execute(
            "INSERT INTO chats VALUES (?1, ?2, ?3)
          ON CONFLICT(id) DO UPDATE SET updated = max(updated, excluded.updated)",
            params![id, country, last],
        )?;
        let mut stmt = tx.prepare("INSERT OR IGNORE INTO messages VALUES (?1, ?2, ?3, ?4, ?5)")?;
        for m in messages {
            stmt.execute(params![id, m.id, m.at, m.mine, m.text])?;
        }
    }
    if country.is_some() {
        tx.execute(
            "UPDATE chats SET country = ?2 WHERE id = ?1",
            params![id, country],
        )?;
    }
    tx.commit()
}

fn list(db: &Connection, query: &str) -> Result<Vec<Preview>> {
    let mut stmt = db.prepare(
        "SELECT id, country, updated,
           (SELECT text FROM messages WHERE chat = id ORDER BY seq DESC LIMIT 1),
           coalesce((SELECT mine FROM messages WHERE chat = id ORDER BY seq DESC LIMIT 1), 0),
           (SELECT count(*) FROM messages WHERE chat = id),
           coalesce((SELECT min(at) FROM messages WHERE chat = id), updated),
           coalesce(meta.bookmarked,0), meta.title
         FROM chats LEFT JOIN chat_metadata meta ON meta.chat = chats.id
         WHERE instr(lower(coalesce(meta.title,'')),lower(?1)) OR ?1 = '' OR instr(lower(coalesce(country,'Country unknown')),lower(?1))
         OR EXISTS (SELECT 1 FROM messages WHERE chat = id AND instr(lower(text),lower(?1)))
         ORDER BY updated DESC, chats.rowid DESC")?;
    let rows = stmt.query_map([query], |row| {
        Ok(Preview {
            id: row.get(0)?,
            country: row.get(1)?,
            at: row.get(2)?,
            text: row.get(3)?,
            mine: row.get(4)?,
            count: row.get(5)?,
            started: row.get(6)?,
            bookmarked: row.get(7)?,
            custom_title: row.get(8)?,
        })
    })?;
    rows.collect()
}

fn read(db: &Connection, id: &str) -> Result<Vec<Message>> {
    let mut stmt =
        db.prepare("SELECT seq, at, mine, text FROM messages WHERE chat = ?1 ORDER BY seq")?;
    let rows = stmt.query_map([id], |row| {
        Ok(Message {
            id: row.get(0)?,
            at: row.get(1)?,
            mine: row.get(2)?,
            text: row.get(3)?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn save_history(
    webview: Webview,
    id: String,
    country: Option<String>,
    messages: Vec<Message>,
) -> Result<(), String> {
    database(webview, move |db| append(db, &id, country, messages)).await
}

#[tauri::command]
pub async fn list_history(webview: Webview, query: String) -> Result<Vec<Preview>, String> {
    database(webview, move |db| list(db, &query)).await
}

#[tauri::command]
pub async fn update_metadata(
    webview: Webview,
    id: String,
    bookmarked: bool,
    title: Option<String>,
) -> Result<(), String> {
    let title = title
        .map(|s| s.trim().chars().take(80).collect::<String>())
        .filter(|s| !s.is_empty());
    database(webview, move |db| {
        db.execute("INSERT INTO chat_metadata(chat,bookmarked,title) VALUES(?1,?2,?3)
                    ON CONFLICT(chat) DO UPDATE SET bookmarked=excluded.bookmarked,title=excluded.title",
                    params![id,bookmarked,title]).map(|_| ())
    }).await
}

#[derive(serde::Deserialize, Serialize, Default)]
pub struct Totals {
    day: i64,
    matches: u32,
    chats: u32,
    duration: u64,
    longest: u64,
    sent: u32,
    received: u32,
    search: u64,
    skips: u32,
    countries: std::collections::BTreeMap<String, u32>,
}

fn record(db: &mut Connection, t: Totals) -> Result<()> {
    let tx = db.transaction()?;
    tx.execute(
        "INSERT INTO daily_statistics VALUES(?1,?2,?3,?4,?5,?6,?7,?8,?9)
        ON CONFLICT(day) DO UPDATE SET matches=matches+excluded.matches, chats=chats+excluded.chats,
        duration=duration+excluded.duration, longest=max(longest,excluded.longest),
        sent=sent+excluded.sent, received=received+excluded.received, search=search+excluded.search,
        skips=skips+excluded.skips",
        params![
            t.day, t.matches, t.chats, t.duration, t.longest, t.sent, t.received, t.search, t.skips
        ],
    )?;
    for (code, total) in t.countries {
        if code.len() == 2 && code.bytes().all(|b| b.is_ascii_uppercase()) {
            tx.execute(
                "INSERT INTO country_statistics VALUES(?1,?2,?3)
                ON CONFLICT(day,code) DO UPDATE SET total=total+excluded.total",
                params![t.day, code, total],
            )?;
        }
    }
    tx.commit()
}

fn totals(db: &Connection, from: i64) -> Result<Vec<Totals>> {
    let mut countries = db.prepare("SELECT code,total FROM country_statistics WHERE day=?1")?;
    let mut stmt = db.prepare("SELECT * FROM daily_statistics WHERE day>=?1 ORDER BY day")?;
    let rows = stmt.query_map([from], |r| {
        let day = r.get(0)?;
        Ok(Totals {
            day,
            matches: r.get(1)?,
            chats: r.get(2)?,
            duration: r.get(3)?,
            longest: r.get(4)?,
            sent: r.get(5)?,
            received: r.get(6)?,
            search: r.get(7)?,
            skips: r.get(8)?,
            countries: countries
                .query_map([day], |c| Ok((c.get(0)?, c.get(1)?)))?
                .collect::<Result<_>>()?,
        })
    })?;
    rows.collect()
}

#[tauri::command]
pub async fn record_statistics(webview: Webview, delta: Totals) -> Result<(), String> {
    database(webview, move |db| record(db, delta)).await
}
#[tauri::command]
pub async fn read_statistics(webview: Webview, from: i64) -> Result<Vec<Totals>, String> {
    database(webview, move |db| totals(db, from)).await
}
#[tauri::command]
pub async fn reset_statistics(webview: Webview) -> Result<(), String> {
    database(webview, |db| {
        let tx = db.transaction()?;
        tx.execute_batch("DELETE FROM country_statistics; DELETE FROM daily_statistics;")?;
        tx.commit()
    })
    .await
}

#[tauri::command]
pub async fn read_history(webview: Webview, id: String) -> Result<Vec<Message>, String> {
    database(webview, move |db| read(db, &id)).await
}

#[tauri::command]
pub async fn delete_history(webview: Webview, id: Option<String>) -> Result<(), String> {
    database(webview, move |db| {
        db.execute("DELETE FROM chats WHERE ?1 IS NULL OR id = ?1", [id])
            .map(|_| ())
    })
    .await
}

/// Opens (and if needed migrates) the encrypted store, so the launcher can report its state.
/// Saved chats are kept until the user deletes them; nothing expires.
#[tauri::command]
pub async fn open_history(webview: Webview) -> Result<(), String> {
    database(webview, |_| Ok(())).await
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn aggregate_and_bookmark() -> Result<()> {
        let mut db = Connection::open_in_memory()?;
        initialize(&db)?;
        initialize(&db)?;
        db.execute_batch(
            "INSERT INTO chats VALUES ('a','Japan',2);
            INSERT INTO messages VALUES ('a',1,2,1,'hi');
            INSERT INTO chat_metadata VALUES ('a',1,'Tokyo');",
        )?;
        assert!(list(&db, "tokyo")?[0].bookmarked);
        for n in [5, 8] {
            record(
                &mut db,
                Totals {
                    day: 20261213,
                    chats: 1,
                    duration: n,
                    longest: n,
                    countries: [("JP".into(), 1)].into(),
                    ..Default::default()
                },
            )?;
        }
        db.execute("DELETE FROM chats", [])?;
        assert_eq!(
            db.query_row("SELECT count(*) FROM chat_metadata", [], |r| r
                .get::<_, i64>(0))?,
            0
        );
        let t = &totals(&db, 0)?[0];
        assert_eq!((t.duration, t.longest, t.countries["JP"]), (13, 8, 2));
        assert!(totals(&db, 20261214)?.is_empty());
        Ok(())
    }

    #[test]
    fn migrate_and_reopen() -> DbResult<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("history.sqlite3");
        let db = Connection::open(&path)?;
        initialize(&db)?;
        db.execute_batch("INSERT INTO chats VALUES('id','Indonesia',1); INSERT INTO messages VALUES('id',1,1,1,'private test phrase');")?;
        drop(db);
        let original = std::fs::read(&path)?;
        assert!(open_store(dir.path(), |_| Err("Locked".into())).is_err());
        assert_eq!(std::fs::read(&path)?, original);
        let load = |_| Ok(Zeroizing::new(vec![42; 32]));
        drop(open_store(dir.path(), load)?);
        let bytes = std::fs::read(&path)?;
        assert!(
            !bytes.starts_with(b"SQLite")
                && !String::from_utf8_lossy(&bytes).contains("private test phrase")
        );
        assert!(open_store(dir.path(), |create| {
            assert!(!create);
            Ok(Zeroizing::new(vec![7; 32]))
        })
        .is_err());
        let reopened = open_store(dir.path(), load)?;
        assert_eq!(list(&reopened, "Indonesia")?[0].text, "private test phrase");
        Ok(())
    }
    #[test]
    #[ignore = "uses a disposable entry in the macOS login Keychain"]
    fn disposable_keychain() -> DbResult<()> {
        let dir = tempfile::tempdir()?;
        let account = format!("test-{}", dir.path().file_name().unwrap().to_string_lossy());
        let first = keychain(&account, true)?;
        let reopened = keychain(&account, false);
        security_framework::passwords::delete_generic_password(SERVICE, &account)?;
        assert!(first.len() == 32 && first == reopened?);
        Ok(())
    }

    #[test]
    fn invalid_legacy_schema_stays_intact() -> DbResult<()> {
        let dir = tempfile::tempdir()?;
        let path = dir.path().join("history.sqlite3");
        Connection::open(&path)?
            .execute_batch("CREATE TABLE legacy(value TEXT); INSERT INTO legacy VALUES('keep');")?;
        assert!(open_store(dir.path(), |_| Ok(Zeroizing::new(vec![4; 32]))).is_err());
        let value: String =
            Connection::open(path)?.query_row("SELECT value FROM legacy", [], |r| r.get(0))?;
        assert_eq!(value, "keep");
        Ok(())
    }

    #[test]
    fn incremental_history() -> Result<()> {
        let mut db = Connection::open_in_memory()?;
        initialize(&db)?;
        let msg = |id, text: &str| Message {
            id,
            at: id,
            text: text.into(),
            mine: false,
        };
        append(&mut db, "empty", None, vec![])?;
        append(&mut db, "a", None, vec![msg(1, "hello")])?;
        append(
            &mut db,
            "a",
            Some("🇯🇵 Japan".into()),
            vec![msg(1, "hello"), msg(2, "bye")],
        )?;
        append(&mut db, "b", None, vec![msg(3, "other")])?;
        assert_eq!(list(&db, "")?.len(), 2);
        assert_eq!(list(&db, "")?[0].id, "b");
        assert_eq!(list(&db, "HELLO")?[0].text, "bye");
        assert_eq!(list(&db, "japan")?[0].id, "a");
        let a = &list(&db, "japan")?[0];
        assert_eq!((a.mine, a.count, a.started), (false, 2, 1));
        assert_eq!(read(&db, "a")?.len(), 2);
        assert_eq!(read(&db, "b")?.len(), 1);
        Ok(())
    }
}
