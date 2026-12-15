// Cloudflare's own cookies, carried from one app run to the next so its check can recognise a
// returning visitor. Everything else in the in-memory website store still ends with the run.
// The cookies are kept in the encrypted history store, and Clear Website Data or a new site
// address forgets them (privacy::reset_store).
use super::{history, launcher_only, privacy};
use block2::RcBlock;
use objc2::rc::Retained;
use objc2_foundation::{NSArray, NSDictionary, NSHTTPCookie, NSString, NSURL};
use rusqlite::{params, Connection, Result};
use std::{
    cell::{Cell, RefCell},
    ptr::NonNull,
    rc::Rc,
    sync::atomic::{AtomicBool, Ordering},
    time::{Duration, SystemTime, UNIX_EPOCH},
};
use tauri::{AppHandle, Manager, Runtime, Webview};
use tokio::{sync::oneshot, time::timeout};

#[derive(Debug, Clone, PartialEq)]
pub struct Saved {
    pub name: String,
    pub value: String,
    pub domain: String,
    pub path: String,
    /// Milliseconds since the epoch.
    pub expires: i64,
    pub secure: bool,
    pub http_only: bool,
    pub same_site: Option<String>,
}

/// Restored at most once per in-memory store (privacy::reset_store starts a new one).
static RESTORED: AtomicBool = AtomicBool::new(false);

fn now() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as i64)
        .unwrap_or(0)
}

/// Only Cloudflare's: its bot-management and clearance cookies on the site, and anything
/// set on its own domain by the Turnstile widget.
pub fn cloudflare(name: &str, domain: &str) -> bool {
    let host = domain.trim_start_matches('.');
    name.starts_with("cf_")
        || name.starts_with("__cf")
        || name == "_cfuvid"
        || host == "cloudflare.com"
        || host.ends_with(".cloudflare.com")
}

/// Replaces what is saved with the Cloudflare cookies among `all` that outlive the run.
pub fn save(db: &mut Connection, all: &[Saved], at: i64) -> Result<usize> {
    let tx = db.transaction()?;
    tx.execute("DELETE FROM cookies", [])?;
    let mut kept = 0;
    {
        let mut insert = tx.prepare("INSERT OR REPLACE INTO cookies VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)")?;
        for c in all.iter().filter(|c| c.expires > at && cloudflare(&c.name, &c.domain)) {
            insert.execute(params![c.name, c.value, c.domain, c.path, c.expires, c.secure, c.http_only, c.same_site])?;
            kept += 1;
        }
    }
    tx.commit()?;
    Ok(kept)
}

/// The saved cookies still valid at `at`. Expired ones are deleted.
pub fn load(db: &Connection, at: i64) -> Result<Vec<Saved>> {
    // Covers upgrades with no site.json as well as explicitly saved old URLs.
    db.execute(
        "DELETE FROM cookies WHERE expires <= ?1 OR lower(ltrim(domain, '.')) = 'twostrangers.pages.dev'",
        [at],
    )?;
    let mut stmt = db.prepare("SELECT name, value, domain, path, expires, secure, http_only, same_site FROM cookies")?;
    let rows = stmt.query_map([], |r| {
        Ok(Saved {
            name: r.get(0)?,
            value: r.get(1)?,
            domain: r.get(2)?,
            path: r.get(3)?,
            expires: r.get(4)?,
            secure: r.get(5)?,
            http_only: r.get(6)?,
            same_site: r.get(7)?,
        })
    })?;
    rows.collect()
}

pub fn clear(db: &Connection) -> Result<()> {
    db.execute("DELETE FROM cookies", []).map(|_| ())
}

/// A `Set-Cookie` line that recreates `c`, with the time it has left as Max-Age.
fn header(c: &Saved, at: i64) -> String {
    let mut line = format!("{}={}; Path={}; Max-Age={}", c.name, c.value, c.path, ((c.expires - at) / 1000).max(1));
    if c.domain.starts_with('.') {
        line += &format!("; Domain={}", c.domain);
    }
    if c.secure {
        line += "; Secure";
    }
    if c.http_only {
        line += "; HttpOnly";
    }
    if let Some(policy) = &c.same_site {
        line += &format!("; SameSite={policy}");
    }
    line
}

fn read(cookie: &NSHTTPCookie) -> Option<Saved> {
    let expires = cookie.expiresDate()?.timeIntervalSince1970();
    Some(Saved {
        name: cookie.name().to_string(),
        value: cookie.value().to_string(),
        domain: cookie.domain().to_string(),
        path: cookie.path().to_string(),
        expires: (expires * 1000.0) as i64,
        secure: cookie.isSecure(),
        http_only: cookie.isHTTPOnly(),
        same_site: cookie.sameSitePolicy().map(|p| p.to_string()),
    })
}

fn build(c: &Saved, at: i64) -> Option<Retained<NSHTTPCookie>> {
    let url = NSURL::URLWithString(&NSString::from_str(&format!("https://{}{}", c.domain.trim_start_matches('.'), c.path)))?;
    let fields = NSDictionary::from_retained_objects(&[&*NSString::from_str("Set-Cookie")], &[NSString::from_str(&header(c, at))]);
    NSHTTPCookie::cookiesWithResponseHeaderFields_forURL(&fields, &url).firstObject()
}

/// This run's cookies, read from the shared in-memory store on the main thread.
async fn current<R: Runtime>(app: &AppHandle<R>) -> Vec<Saved> {
    let (tx, rx) = oneshot::channel();
    let posted = app.run_on_main_thread(move || {
        let Some(store) = privacy::current_store() else {
            let _ = tx.send(Vec::new());
            return;
        };
        let tx = Cell::new(Some(tx));
        let done = RcBlock::new(move |all: NonNull<NSArray<NSHTTPCookie>>| {
            // SAFETY: WebKit passes a valid array for the duration of the call.
            let all = unsafe { all.as_ref() };
            let saved = all.iter().filter_map(|c| read(&c)).collect();
            if let Some(tx) = tx.take() {
                let _ = tx.send(saved);
            }
        });
        // SAFETY: main thread; WebKit copies the block and calls it on the main thread.
        unsafe { store.httpCookieStore().getAllCookies(&done) };
    });
    if posted.is_err() {
        return Vec::new();
    }
    timeout(Duration::from_secs(3), rx).await.ok().and_then(Result::ok).unwrap_or_default()
}

/// Puts the saved cookies into the in-memory store, once per store, before the site loads.
/// Best effort: a locked Keychain or an unreadable store only means a fresh check.
pub async fn restore<R: Runtime>(app: &AppHandle<R>) {
    if RESTORED.swap(true, Ordering::AcqRel) {
        return;
    }
    let at = now();
    let Ok(saved) = history::store(app, move |db| load(db, at)).await else { return };
    if saved.is_empty() {
        return;
    }
    let (tx, rx) = oneshot::channel();
    let posted = app.run_on_main_thread(move || {
        let Some(store) = privacy::current_store() else {
            let _ = tx.send(());
            return;
        };
        let cookies: Vec<_> = saved.iter().filter_map(|c| build(c, at)).collect();
        let left = Rc::new(Cell::new(cookies.len()));
        let tx = Rc::new(RefCell::new(Some(tx)));
        if cookies.is_empty() {
            let _ = tx.take().map(|tx| tx.send(()));
            return;
        }
        let cookie_store = unsafe { store.httpCookieStore() };
        for cookie in cookies {
            let (left, tx) = (left.clone(), tx.clone());
            let done = RcBlock::new(move || {
                left.set(left.get() - 1);
                if left.get() == 0 {
                    let _ = tx.take().map(|tx| tx.send(()));
                }
            });
            // SAFETY: main thread; WebKit copies the block and calls it on the main thread.
            unsafe { cookie_store.setCookie_completionHandler(&cookie, Some(&done)) };
        }
    });
    if posted.is_ok() {
        let _ = timeout(Duration::from_secs(3), rx).await;
    }
}

/// Saves this run's Cloudflare cookies. Called once a check has passed and when a chat closes.
pub async fn persist<R: Runtime>(app: &AppHandle<R>) -> std::result::Result<usize, String> {
    let all = current(app).await;
    let at = now();
    history::store(app, move |db| save(db, &all, at)).await
}

/// Forgets the saved cookies, and lets the next store be restored into again (it is empty).
pub async fn forget<R: Runtime>(app: &AppHandle<R>) {
    let _ = history::store(app, |db| clear(db)).await;
    RESTORED.store(false, Ordering::Release);
}

#[tauri::command]
pub async fn save_clearance(webview: Webview) -> std::result::Result<usize, String> {
    launcher_only(&webview)?;
    persist(webview.app_handle()).await
}

#[cfg(test)]
mod tests {
    use super::*;

    fn cookie(name: &str, domain: &str, expires: i64) -> Saved {
        Saved {
            name: name.into(),
            value: "v".into(),
            domain: domain.into(),
            path: "/".into(),
            expires,
            secure: true,
            http_only: true,
            same_site: Some("none".into()),
        }
    }

    fn db() -> Result<Connection> {
        let db = Connection::open_in_memory()?;
        db.execute_batch(
            "CREATE TABLE cookies (
               name TEXT NOT NULL, value TEXT NOT NULL, domain TEXT NOT NULL, path TEXT NOT NULL,
               expires INTEGER NOT NULL, secure INTEGER NOT NULL, http_only INTEGER NOT NULL,
               same_site TEXT, PRIMARY KEY(name, domain, path)
             ) WITHOUT ROWID;",
        )?;
        Ok(db)
    }

    #[test]
    fn only_cloudflare_cookies_are_kept() {
        assert!(cloudflare("cf_clearance", ".twostrangers.social"));
        assert!(cloudflare("__cf_bm", "twostrangers.social"));
        assert!(cloudflare("_cfuvid", ".twostrangers.social"));
        assert!(cloudflare("anything", "challenges.cloudflare.com"));
        assert!(cloudflare("anything", ".cloudflare.com"));
        assert!(!cloudflare("session", "twostrangers.social"));
        assert!(!cloudflare("theme", "notcloudflare.com"));
    }

    #[test]
    fn save_keeps_unexpired_cloudflare_cookies_and_load_drops_expired() -> Result<()> {
        let mut db = db()?;
        let all = [
            cookie("cf_clearance", ".twostrangers.social", 5_000),
            cookie("__cf_bm", ".twostrangers.social", 2_000),
            cookie("cf_expired", ".twostrangers.social", 500),
            cookie("session", "twostrangers.social", 9_000),
        ];
        assert_eq!(save(&mut db, &all, 1_000)?, 2);
        assert_eq!(load(&db, 1_000)?, vec![all[1].clone(), all[0].clone()]);
        // Later, the shorter one has expired and is deleted.
        assert_eq!(load(&db, 3_000)?, vec![all[0].clone()]);
        let left: i64 = db.query_row("SELECT count(*) FROM cookies", [], |r| r.get(0))?;
        assert_eq!(left, 1);
        // A save replaces everything saved before.
        save(&mut db, &[], 3_000)?;
        assert!(load(&db, 3_000)?.is_empty());
        Ok(())
    }

    #[test]
    fn retired_site_cookies_are_removed_before_restore() -> Result<()> {
        let mut db = db()?;
        let current = cookie("cf_clearance", ".twostrangers.social", 5_000);
        save(&mut db, &[
            current.clone(),
            cookie("__cf_bm", "twostrangers.pages.dev", 5_000),
            cookie("cf_clearance", ".twostrangers.pages.dev", 5_000),
        ], 0)?;
        assert_eq!(load(&db, 1_000)?, vec![current]);
        Ok(())
    }

    #[test]
    fn clear_forgets_everything() -> Result<()> {
        let mut db = db()?;
        save(&mut db, &[cookie("cf_clearance", ".x.dev", 9_000)], 0)?;
        clear(&db)?;
        assert!(load(&db, 0)?.is_empty());
        Ok(())
    }

    #[test]
    fn header_recreates_the_cookie() {
        let c = cookie("cf_clearance", ".twostrangers.social", 61_000);
        assert_eq!(
            header(&c, 1_000),
            "cf_clearance=v; Path=/; Max-Age=60; Domain=.twostrangers.social; Secure; HttpOnly; SameSite=none"
        );
        let host_only = Saved { domain: "challenges.cloudflare.com".into(), secure: false, http_only: false, same_site: None, ..c };
        assert_eq!(header(&host_only, 1_000), "cf_clearance=v; Path=/; Max-Age=60");
    }

    #[test]
    fn native_cookie_round_trip() {
        let c = cookie("cf_clearance", ".twostrangers.social", now() + 3_600_000);
        let built = build(&c, now()).expect("cookie");
        let back = read(&built).expect("persistent");
        assert_eq!((back.name.as_str(), back.value.as_str(), back.domain.as_str()), ("cf_clearance", "v", ".twostrangers.social"));
        assert!(back.secure && back.http_only);
        assert!((back.expires - c.expires).abs() < 5_000);
    }
}
