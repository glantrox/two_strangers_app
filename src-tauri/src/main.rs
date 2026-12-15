mod alerts;
mod clearance;
mod history;
mod mini;
mod privacy;
mod site;
use serde::{Deserialize, Serialize};
use site::{allowed, matches_site, SiteConfig};
use std::time::Duration;
use tauri::{
    webview::{NewWindowResponse, PageLoadEvent, PermissionResponse, WebviewBuilder},
    window::{Color, Effect, EffectState, EffectsBuilder, WindowBuilder},
    LogicalPosition, LogicalSize, Manager, Rect, TitleBarStyle, Url, Webview, WebviewUrl, Window,
    WindowEvent,
};
use tokio::{
    sync::{mpsc, Mutex},
    time::timeout,
};

const SITE: &str = "https://twostrangers.social/";

// Legacy persistent profile, used only for explicit removal.
const SITE_PROFILE: [u8; 16] = [
    0x6f, 0x76, 0x91, 0x48, 0xdb, 0xfd, 0x42, 0xeb, 0xa4, 0x45, 0x31, 0x73, 0x72, 0x84, 0xa0, 0x9c,
];

#[derive(Default)]
struct ChatState {
    site: SiteConfig,
    candidate: Option<Url>,
    generation: u64,
    active: bool,
    visible: bool,
    ready: Option<mpsc::Receiver<bool>>,
    cancel: Option<mpsc::Sender<bool>>,
}

impl ChatState {
    fn owns(&self, generation: u64) -> bool {
        self.active && self.generation == generation
    }

    fn close(&mut self, launcher: &Webview) -> Result<(), String> {
        if let Some(chat) = launcher.get_webview("chat") {
            chat.close().map_err(|e| e.to_string())?;
        }
        if let Some(cancel) = self.cancel.take() {
            let _ = cancel.try_send(false);
        }
        self.ready = None;
        self.visible = false;
        self.active = false;
        Ok(())
    }
}

type Sessions = Mutex<ChatState>;

fn launcher_only(view: &Webview) -> Result<(), String> {
    if view.label() != "launcher" {
        return Err("Only the local launcher can control the chat".into());
    }
    Ok(())
}

// The compact site hides its peer banner and preferences below 251pt.
fn chat_bounds() -> Rect {
    Rect {
        position: LogicalPosition::new(-16000.0, 0.0).into(),
        size: LogicalSize::new(850.0, 620.0).into(),
    }
}

fn verification_bounds(window: &Window) -> tauri::Result<Rect> {
    let size = window
        .inner_size()?
        .to_logical::<f64>(window.scale_factor()?);
    // Match .welcome's bottom padding minus the gap below the button.
    let available = (size.height / 2.0 - 130.0).max(160.0);
    Ok(Rect {
        position: LogicalPosition::new((size.width - 400.0) / 2.0, size.height - available).into(),
        size: LogicalSize::new(400.0, available.min(240.0)).into(),
    })
}

#[tauri::command]
async fn privacy_status(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
) -> Result<serde_json::Value, String> {
    launcher_only(&webview)?;
    let ready = privacy::ready().await;
    let legacy = webview
        .app_handle()
        .fetch_profile_identifiers()
        .await
        .map_err(|_| "Profile unavailable")?
        .contains(&SITE_PROFILE);
    Ok(serde_json::json!({"ready":ready,"legacy":legacy,"site":sessions.lock().await.site}))
}

async fn create_view(
    launcher: &Webview,
    root: &Url,
    label: &str,
    loaded: mpsc::Sender<bool>,
) -> Result<Webview, String> {
    if !privacy::ready().await {
        return Err("Privacy unavailable".into());
    }
    let origin = root.clone();
    let expected = root.clone();
    let mut builder =
        WebviewBuilder::new(label, WebviewUrl::External("about:blank".parse().unwrap()))
            .incognito(true)
            .transparent(true)
            .on_navigation(move |url| allowed(&origin, url))
            .on_new_window(|_, _| NewWindowResponse::Deny)
            .on_permission_request(|_, _| PermissionResponse::Deny)
            .on_download(|_, _| false)
            .on_page_load(move |_, payload| {
                if payload.event() == PageLoadEvent::Finished
                    && matches_site(&expected, payload.url())
                {
                    let _ = loaded.try_send(true);
                }
            });
    if label == "chat" {
        let config = privacy::chat_configuration(launcher.app_handle()).await?;
        builder = builder.with_webview_configuration(config.0);
    }
    let script = include_str!("bridge.js").replace(
        &format!("'{}'", SITE.trim_end_matches('/')),
        &serde_json::to_string(&root.origin().ascii_serialization()).unwrap(),
    );
    // Probe views install only the read-only resolver, never the dispatcher.
    builder = builder.initialization_script(format!(
        "(() => {{ const twoProbeOnly = {}; {script} }})();",
        label == "probe"
    ));
    let window = launcher.window();
    let bounds = chat_bounds();
    let view = window
        .add_child(builder, bounds.position, bounds.size)
        .map_err(|e| e.to_string())?;
    let start = async {
        view.hide().map_err(|e| e.to_string())?;
        privacy::install(&view).await?;
        if label == "chat" {
            // Cloudflare's cookies from earlier runs go into the store before the site loads.
            clearance::restore(launcher.app_handle()).await;
        }
        view.navigate(root.clone()).map_err(|e| e.to_string())
    }
    .await;
    if let Err(e) = start {
        let _ = view.close();
        return Err(e);
    }
    Ok(view)
}

// Closed vocabularies prevent page-supplied text from entering diagnostics.
#[derive(Deserialize, Serialize, PartialOrd, Ord, PartialEq, Eq)]
#[serde(rename_all = "lowercase")]
enum Component {
    Layout,
    Start,
    Verification,
    Input,
    Send,
    Next,
    Country,
    Messages,
    Typing,
    Retry,
}
#[derive(Clone, Copy, Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Detection {
    Known,
    Label,
    Structure,
    Previous,
    Ambiguous,
    Unavailable,
    Recovering,
}
type Compatibility = std::collections::BTreeMap<Component, Detection>;

#[derive(Deserialize)]
struct Inspection {
    ready: bool,
    branded: bool,
    start: Detection,
}

async fn inspect(view: &Webview, root: &Url) -> Option<Inspection> {
    if !view.url().is_ok_and(|url| matches_site(root, &url)) {
        return None;
    }
    let (tx, mut rx) = mpsc::channel(1);
    view.eval_with_callback("window.__twoInspect?.()", move |raw| {
        let _ = tx.try_send(raw);
    })
    .ok()?;
    let raw = timeout(Duration::from_millis(400), rx.recv())
        .await
        .ok()??;
    serde_json::from_str(&raw).ok()
}

async fn inspect_landing(launcher: &Webview, root: &Url) -> Result<Detection, String> {
    let (tx, _rx) = mpsc::channel(1);
    let view = create_view(launcher, root, "probe", tx).await?;
    let mut result = None;
    let _ = timeout(Duration::from_secs(10), async {
        loop {
            if let Some(page) = inspect(&view, root).await {
                result = Some(if page.branded {
                    page.start
                } else {
                    Detection::Unavailable
                });
                if page.branded
                    && page.ready
                    && matches!(
                        page.start,
                        Detection::Known | Detection::Label | Detection::Structure
                    )
                {
                    break;
                }
            }
            tokio::time::sleep(Duration::from_millis(200)).await;
        }
    })
    .await;
    view.close().map_err(|e| e.to_string())?;
    result.ok_or_else(|| "Could not inspect site".into())
}

async fn probe(launcher: &Webview, root: &Url) -> Result<(), String> {
    match inspect_landing(launcher, root).await? {
        Detection::Known | Detection::Label | Detection::Structure => Ok(()),
        _ => Err("Incompatible site".into()),
    }
}

#[tauri::command]
async fn check_compatibility(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
) -> Result<Compatibility, String> {
    launcher_only(&webview)?;
    let state = sessions.lock().await;
    if state.active {
        return Err("End the chat first".into());
    }
    let start = inspect_landing(&webview, &state.site.current).await?;
    Ok(Compatibility::from([(Component::Start, start)]))
}

#[tauri::command]
async fn prepare_chat(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
) -> Result<u64, String> {
    launcher_only(&webview)?;
    let mut session = sessions.lock().await;
    session.close(&webview)?;
    session.candidate = None;
    let (loaded, ready) = mpsc::channel(1);
    let cancel = loaded.clone();
    create_view(&webview, &session.site.current, "chat", loaded).await?;
    session.generation += 1;
    session.active = true;
    session.ready = Some(ready);
    session.cancel = Some(cancel);
    Ok(session.generation)
}

// Release the lifecycle lock while loading so cancellation can close the
// child immediately. A late page-load event belongs only to its own channel.
#[tauri::command]
async fn await_chat(
    webview: Webview,
    generation: u64,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), String> {
    launcher_only(&webview)?;
    let (mut ready, root, view) = {
        let mut state = sessions.lock().await;
        if !state.owns(generation) {
            return Err("Chat closed".into());
        }
        (
            state.ready.take().ok_or("Already waiting")?,
            state.site.current.clone(),
            webview.get_webview("chat").ok_or("Missing chat")?,
        )
    };
    // Begin as soon as the essential controls exist, even if images are slow.
    let loaded = timeout(Duration::from_secs(25), async {
        loop {
            match timeout(Duration::from_millis(125), ready.recv()).await {
                Ok(result) => return result == Some(true),
                Err(_) if inspect(&view, &root).await.is_some_and(|page| page.ready) => {
                    return true
                }
                _ => {}
            }
        }
    })
    .await;
    if matches!(loaded, Ok(true)) && sessions.lock().await.owns(generation) {
        Ok(())
    } else {
        Err("Could not load TwoStrangers".into())
    }
}

#[tauri::command]
async fn clear_website_data(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), String> {
    launcher_only(&webview)?;
    // Serialize profile removal and view creation. Never clear the default profile.
    let session = sessions.lock().await;
    if session.active || webview.get_webview("chat").is_some() {
        return Err("End the current session first".into());
    }
    let app = webview.app_handle();
    if app
        .fetch_profile_identifiers()
        .await
        .map_err(|e| e.to_string())?
        .contains(&SITE_PROFILE)
    {
        app.remove_profile(SITE_PROFILE)
            .await
            .map_err(|e| e.to_string())?;
    }
    clearance::forget(app).await;
    privacy::reset_store(app).await
}

#[derive(Deserialize, Serialize)]
struct MatchPrefs {
    r: String,
    i: Vec<String>,
}

// The launcher may only request these fixed DOM actions. The remote view has
// no command permissions and cannot supply code to the launcher.
#[derive(Deserialize, Serialize)]
#[serde(tag = "kind", rename_all = "lowercase")]
enum Action {
    Start {
        prefs: Option<MatchPrefs>,
    },
    Preferences {
        prefs: MatchPrefs,
    },
    Rooms,
    Read {
        #[serde(default)]
        force: bool,
    },
    Send {
        text: String,
        r#match: u64,
    },
    Next {
        #[serde(default)]
        unknown: bool,
        confirm: bool,
        r#match: u64,
    },
    Auto {
        confirm: bool,
        r#match: u64,
        target: String,
        ended: bool,
    },
    Retry,
    #[serde(rename = "retryCapacity")]
    RetryCapacity,
    #[serde(rename = "retryVerification")]
    RetryVerification,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Phase {
    Starting,
    Verify,
    Rejected,
    Searching,
    Live,
    Ended,
    Busy,
    Lost,
    Error,
}

#[derive(Deserialize, Serialize)]
struct Message {
    id: i64,
    at: i64,
    mine: bool,
    text: String,
}

#[derive(Deserialize, Serialize)]
#[serde(rename_all = "lowercase")]
enum Stage {
    Loading,
    Challenge,
    Validating,
    Rejected,
}

#[derive(Deserialize, Serialize)]
struct Verification {
    stage: Stage,
    code: Option<u32>,
    retryable: bool,
}

#[derive(Deserialize, Serialize)]
struct Online {
    count: u32,
    plus: bool,
}

#[derive(Deserialize, Serialize)]
struct Snapshot {
    #[serde(default)]
    compatibility: Compatibility,
    phase: Phase,
    verification: Option<Verification>,
    epoch: u64,
    country: Option<String>,
    online: Option<Online>,
    #[serde(default)]
    append: bool,
    messages: Vec<Message>,
    typing: bool,
    confirming: bool,
    #[serde(default, rename = "guardMs")]
    guard_ms: u32,
    #[serde(rename = "serverWait")]
    server_wait: Option<String>,
    #[serde(rename = "interestNotice")]
    interest_notice: Option<String>,
    #[serde(default)]
    rooms: bool,
    #[serde(default)]
    interests: bool,
    limit: u32,
}

#[derive(Deserialize, Serialize)]
struct Update {
    state: Option<Snapshot>,
    accepted: Option<bool>,
    counts: Option<Vec<String>>,
    #[serde(default)]
    resuming: bool,
}

fn present_verification(
    session: &mut ChatState,
    webview: &Webview,
    chat: &Webview,
    show: bool,
) -> Result<(), String> {
    if session.visible == show {
        return Ok(());
    }
    if show {
        let bounds = verification_bounds(&webview.window()).map_err(|e| e.to_string())?;
        chat.set_bounds(bounds)
            .and_then(|_| chat.show())
            .map_err(|e| e.to_string())?;
        // Leave keyboard focus on the launcher until the user enters the check.
    } else {
        chat.hide()
            .and_then(|_| chat.set_bounds(chat_bounds()))
            .map_err(|e| e.to_string())?;
        let _ = webview.set_focus();
    }
    session.visible = show;
    Ok(())
}

#[tauri::command]
async fn chat_action(
    webview: Webview,
    generation: u64,
    action: Action,
    sessions: tauri::State<'_, Sessions>,
) -> Result<Update, String> {
    launcher_only(&webview)?;
    let mut session = sessions.lock().await;
    if !session.owns(generation) {
        return Err("Chat closed".into());
    }
    let chat = webview.get_webview("chat").ok_or("Missing chat")?;
    if !matches_site(
        &session.site.current,
        &chat.url().map_err(|e| e.to_string())?,
    ) {
        return Err("Unexpected page".into());
    }
    // Start and reconnect can mount a challenge immediately, before the next poll.
    if matches!(
        action,
        Action::Start { .. } | Action::Retry | Action::RetryCapacity
    ) {
        present_verification(&mut session, &webview, &chat, true)?;
    }
    let encoded = serde_json::to_string(&action).map_err(|e| e.to_string())?;
    let (tx, mut rx) = mpsc::channel(1);
    chat.eval_with_callback(format!("window.__twoChat({encoded})"), move |json| {
        let _ = tx.try_send(json);
    })
    .map_err(|e| e.to_string())?;
    drop(session);
    let raw = timeout(Duration::from_secs(5), rx.recv())
        .await
        .map_err(|_| "No response")?
        .ok_or("Chat closed")?;
    let result: Update = serde_json::from_str(&raw).map_err(|_| "Unsupported site response")?;
    let mut session = sessions.lock().await;
    if !session.owns(generation) {
        return Err("Chat closed".into());
    }
    if let Some(state) = &result.state {
        let verify = matches!(
            state.phase,
            Phase::Starting | Phase::Verify | Phase::Rejected
        );
        present_verification(&mut session, &webview, &chat, verify)?;
    }
    Ok(result)
}

#[tauri::command]
async fn open_site(webview: Webview, sessions: tauri::State<'_, Sessions>) -> Result<(), String> {
    launcher_only(&webview)?;
    let status = std::process::Command::new("/usr/bin/open")
        .arg(sessions.lock().await.site.current.as_str())
        .status()
        .map_err(|e| e.to_string())?;
    if !status.success() {
        return Err("Could not open the browser".into());
    }
    Ok(())
}

#[tauri::command]
async fn close_chat(
    webview: Webview,
    generation: u64,
    sessions: tauri::State<'_, Sessions>,
) -> Result<(), String> {
    launcher_only(&webview)?;
    {
        let mut session = sessions.lock().await;
        if !session.owns(generation) {
            return Ok(());
        }
        session.close(&webview)?;
        let _ = webview.set_focus();
    }
    // Keep what Cloudflare learned during this chat for the next run. Never fails the close.
    let _ = clearance::persist(webview.app_handle()).await;
    Ok(())
}

fn main() {
    tauri::Builder::default()
        .manage(Sessions::default())
        .manage(mini::Mode::default())
        .invoke_handler(tauri::generate_handler![
            privacy_status,
            mini::mini_mode,
            site::check_site,
            site::switch_site,
            prepare_chat,
            await_chat,
            check_compatibility,
            clear_website_data,
            chat_action,
            open_site,
            close_chat,
            alerts::alert,
            alerts::clear_alerts,
            history::save_history,
            history::list_history,
            history::read_history,
            history::delete_history,
            history::open_history,
            history::update_metadata,
            history::record_statistics,
            history::read_statistics,
            history::reset_statistics,
            clearance::save_clearance
        ])
        .setup(|app| {
            privacy::prepare();
            app.state::<Sessions>().try_lock().unwrap().site = SiteConfig::load(app);
            // Centre the native buttons on the same 64pt row as the launcher.
            let config = tauri::utils::config::WindowConfig {
                label: "main".into(),
                traffic_light_position: Some(tauri::utils::config::LogicalPosition {
                    x: 16.0,
                    y: 34.0,
                }),
                ..Default::default()
            };
            let window = WindowBuilder::from_config(app, &config)?
                .title("TwoStrangers")
                .inner_size(1000.0, 680.0)
                .min_inner_size(660.0, 560.0)
                .title_bar_style(TitleBarStyle::Overlay)
                .hidden_title(true)
                // Dark liquid glass behind the launcher. macOS 26+ uses native Liquid Glass;
                // older systems fall back to the HUD material.
                .transparent(true)
                .effects(
                    EffectsBuilder::new()
                        .effect(Effect::LiquidGlassRegular)
                        .effect(Effect::HudWindow)
                        .state(EffectState::Active)
                        .color(Color(10, 11, 14, 150))
                        .build(),
                )
                .center()
                .build()?;

            let launcher = WebviewBuilder::new("launcher", WebviewUrl::default())
                .transparent(true)
                .auto_resize()
                .on_new_window(|_, _| NewWindowResponse::Deny)
                .on_navigation(|url| {
                    (url.scheme() == "tauri" && url.host_str() == Some("localhost"))
                        || (cfg!(debug_assertions)
                            && url.origin().ascii_serialization() == "http://localhost:1420")
                });
            window.add_child(launcher, LogicalPosition::new(0, 0), window.inner_size()?)?;
            Ok(())
        })
        .on_window_event(|window, event| {
            if matches!(event, WindowEvent::CloseRequested { .. }) {
                mini::closing(window);
            }
            if matches!(event, WindowEvent::Focused(true)) {
                alerts::focused(window);
            }
            if matches!(
                event,
                WindowEvent::Resized(_) | WindowEvent::ScaleFactorChanged { .. }
            ) {
                let sessions = window.state::<Sessions>();
                let Ok(session) = sessions.try_lock() else {
                    return;
                };
                if !session.visible {
                    return;
                }
                if let Some(chat) = window.get_webview("chat") {
                    if let Ok(bounds) = verification_bounds(window) {
                        let _ = chat.set_bounds(bounds);
                    }
                }
            }
        })
        .build(tauri::generate_context!())
        .expect("could not start TwoStrangers")
        .run(|app, event| {
            if matches!(event, tauri::RunEvent::ExitRequested { .. }) {
                if let Some(window) = app.get_window("main") {
                    mini::closing(&window);
                }
            }
        });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn diagnostics_have_closed_keys_and_values() {
        assert!(
            serde_json::from_str::<Compatibility>(r#"{"input":"label","send":"ambiguous"}"#)
                .is_ok()
        );
        assert!(serde_json::from_str::<Compatibility>(r#"{"text":"known"}"#).is_err());
        assert!(serde_json::from_str::<Compatibility>(r#"{"send":"raw error"}"#).is_err());
    }

    #[test]
    fn normal_and_recovery_reads_reach_the_bridge() {
        for force in [false, true] {
            let mut request = serde_json::json!({ "kind": "read" });
            if force {
                request["force"] = true.into();
            }
            let action: Action = serde_json::from_value(request).unwrap();
            let encoded = serde_json::to_value(action).unwrap();
            assert_eq!(encoded["kind"], "read");
            assert_eq!(encoded["force"], force);
        }
    }

    #[test]
    fn stale_generation_is_never_the_owner() {
        let mut state = ChatState {
            generation: 2,
            active: true,
            ..Default::default()
        };
        assert!(!state.owns(1));
        assert!(state.owns(2));
        state.active = false;
        assert!(!state.owns(2));
    }

    #[test]
    fn local_frames_are_allowed_but_have_no_site_access() {
        let root = SiteConfig::default().current;
        for address in [
            "about:blank",
            "about:srcdoc",
            "https://challenges.cloudflare.com/test",
        ] {
            let url = Url::parse(address).unwrap();
            assert!(allowed(&root, &url));
            assert!(!matches_site(&root, &url));
        }
        assert!(allowed(&root, &Url::parse(SITE).unwrap()));
        for address in [
            "about:config",
            "file:///tmp/test",
            "https://example.org",
            "https://challenges.cloudflare.com.example.org/",
        ] {
            assert!(!allowed(&root, &Url::parse(address).unwrap()));
        }
    }
}
