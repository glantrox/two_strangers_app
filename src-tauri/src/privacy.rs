// WebKit objects never leave the main thread. Navigate only after installation.
use block2::RcBlock;
use objc2::{rc::Retained, MainThreadMarker};
use objc2_foundation::{NSBundle, NSError, NSString};
use objc2_web_kit::{
    WKContentRuleList, WKContentRuleListStore, WKWebView, WKWebViewConfiguration, WKWebsiteDataStore,
};
use std::{
    cell::{OnceCell, RefCell},
    sync::atomic::{AtomicU8, Ordering},
    time::Duration,
};
use tauri::{AppHandle, Runtime, Webview};
use tokio::{
    sync::oneshot,
    time::{sleep, timeout},
};

thread_local! {
    static RULES: OnceCell<Retained<WKContentRuleList>> = const { OnceCell::new() };
    // One in-memory store shared by chat views for this app run. Nothing is
    // written to disk, and WebKit discards it when the app quits.
    static STORE: RefCell<Option<Retained<WKWebsiteDataStore>>> = const { RefCell::new(None) };
}

/// A configuration created on the main thread for a single chat view.
pub struct ChatConfiguration(pub Retained<WKWebViewConfiguration>);
// SAFETY: it is only created and used on the main thread. Tauri moves it
// inside WebviewAttributes, which is itself Send for the same reason.
unsafe impl Send for ChatConfiguration {}

/// A fresh configuration per view, so scripts and handlers never accumulate,
/// that points at the shared non-persistent store.
pub async fn chat_configuration<R: Runtime>(app: &AppHandle<R>) -> Result<ChatConfiguration, String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        let config = MainThreadMarker::new().map(|mtm| {
            let store = STORE.with(|cell| {
                cell.borrow_mut()
                    .get_or_insert_with(|| unsafe { WKWebsiteDataStore::nonPersistentDataStore(mtm) })
                    .clone()
            });
            // SAFETY: main thread, plain WebKit object construction.
            unsafe {
                let config = WKWebViewConfiguration::new(mtm);
                config.setWebsiteDataStore(&store);
                if let Some(name) = safari_name() {
                    config.setApplicationNameForUserAgent(Some(&NSString::from_str(&name)));
                }
                ChatConfiguration(config)
            }
        });
        let _ = tx.send(config);
    })
    .map_err(|_| "Privacy unavailable")?;
    match timeout(Duration::from_secs(3), rx).await {
        Ok(Ok(Some(config))) => Ok(config),
        _ => Err("Privacy unavailable".into()),
    }
}

/// The token Safari itself appends to WebKit's user agent, for the Safari installed on this
/// Mac. The chat view runs that same system WebKit, so this presents it as the browser it is
/// rather than as an unnamed embedded client. `None` (bare WebKit agent) if Safari is missing.
fn safari_name() -> Option<String> {
    let bundle = NSBundle::bundleWithPath(&NSString::from_str("/Applications/Safari.app"))?;
    let version = bundle.objectForInfoDictionaryKey(&NSString::from_str("CFBundleShortVersionString"))?;
    let version = version.downcast::<NSString>().ok()?.to_string();
    let valid = !version.is_empty() && version.chars().all(|c| c.is_ascii_digit() || c == '.');
    valid.then(|| format!("Version/{version} Safari/605.1.15"))
}

/// The run's shared store, if a chat view has created it. Main thread only.
#[allow(dead_code)] // Not used by the private_check example, which includes this file.
pub fn current_store() -> Option<Retained<WKWebsiteDataStore>> {
    STORE.with(|cell| cell.borrow().clone())
}

/// Forget this run's website data. Views that already exist keep their store.
pub async fn reset_store<R: Runtime>(app: &AppHandle<R>) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    app.run_on_main_thread(move || {
        STORE.with(|cell| cell.borrow_mut().take());
        let _ = tx.send(());
    })
    .map_err(|e| e.to_string())?;
    timeout(Duration::from_secs(3), rx)
        .await
        .map_err(|_| "Timed out".to_string())?
        .map_err(|e| e.to_string())
}
static STATUS: AtomicU8 = AtomicU8::new(0);
const FILTER: &str = r#"[
{"trigger":{"url-filter":"^https?://(static\\.)?cloudflareinsights\\.com/"},"action":{"type":"block"}},
{"trigger":{"url-filter":"^https?://[^/]+/cdn-cgi/rum"},"action":{"type":"block"}},
{"trigger":{"url-filter":"^https?://api\\.fontshare\\.com/"},"action":{"type":"block"}},
{"trigger":{"url-filter":"^https?://cdn\\.fontshare\\.com/"},"action":{"type":"block"}}
]"#;

pub fn prepare() {
    let Some(mtm) = MainThreadMarker::new() else {
        STATUS.store(2, Ordering::Release);
        return;
    };
    // SAFETY: called from setup on the main thread. WebKit copies the block
    // and calls it on the main thread with a nullable borrowed result.
    unsafe {
        let Some(store) = WKContentRuleListStore::defaultStore(mtm) else {
            STATUS.store(2, Ordering::Release);
            return;
        };
        let done = RcBlock::new(|list: *mut WKContentRuleList, _error: *mut NSError| {
            if let Some(rule) = Retained::retain(list) {
                RULES.with(|cell| {
                    let _ = cell.set(rule);
                });
                STATUS.store(1, Ordering::Release);
            } else {
                STATUS.store(2, Ordering::Release);
            }
        });
        store.compileContentRuleListForIdentifier_encodedContentRuleList_completionHandler(
            Some(&NSString::from_str("TwoStrangersPrivacy-v1")),
            Some(&NSString::from_str(FILTER)),
            Some(&done),
        );
    }
}

pub async fn ready() -> bool {
    for _ in 0..100 {
        match STATUS.load(Ordering::Acquire) {
            1 => return true,
            2 => return false,
            _ => sleep(Duration::from_millis(30)).await,
        }
    }
    false
}

pub async fn install(view: &Webview) -> Result<(), String> {
    let (tx, rx) = oneshot::channel();
    view.with_webview(move |native| {
        let ok = RULES.with(|cell| {
            let Some(rule) = cell.get() else { return false };
            // SAFETY: Tauri supplies a borrowed WKWebView on its UI thread.
            unsafe {
                let config = (&*native.inner().cast::<WKWebView>()).configuration();
                if config.websiteDataStore().isPersistent() {
                    return false;
                }
                config.userContentController().addContentRuleList(rule);
            }
            true
        });
        let _ = tx.send(ok);
    })
    .map_err(|_| "Privacy unavailable")?;
    if matches!(timeout(Duration::from_secs(3), rx).await, Ok(Ok(true))) {
        Ok(())
    } else {
        Err("Privacy unavailable".into())
    }
}
