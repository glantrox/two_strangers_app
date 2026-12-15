#[path = "../src/privacy.rs"]
mod privacy;
use std::time::Duration;
use tauri::{webview::WebviewBuilder, window::WindowBuilder, LogicalPosition, Manager, WebviewUrl};

// Opt-in only. Use a fresh store, observe the public verification panel,
// and close immediately. No access to history, cookies or the challenge frame.
async fn live_check(window: tauri::Window) -> Result<(), String> {
    let config = privacy::chat_configuration(window.app_handle()).await?;
    let view = window
        .add_child(
            WebviewBuilder::new("chat", WebviewUrl::External("about:blank".parse().unwrap()))
                .incognito(true)
                .with_webview_configuration(config.0)
                .initialization_script(include_str!("../src/bridge.js"))
                .on_navigation(|url| {
                    matches!(
                        url.origin().ascii_serialization().as_str(),
                        "https://twostrangers.social" | "https://challenges.cloudflare.com"
                    ) || matches!(url.as_str(), "about:blank" | "about:srcdoc")
                }),
            LogicalPosition::new(0, 0),
            tauri::LogicalSize::new(400., 200.),
        )
        .map_err(|e| e.to_string())?;
    privacy::install(&view).await?;
    view.navigate("https://twostrangers.social/".parse().unwrap())
        .map_err(|e| e.to_string())?;
    let result = tokio::time::timeout(Duration::from_secs(25), async {
        loop {
            let (tx, mut rx) = tokio::sync::mpsc::channel(1);
            view.eval_with_callback(r#"(() => {
                if (!window.__twoChat || document.readyState === 'loading') return false;
                if (!window.startedTest) {
                    const page = window.__twoInspect();
                    if (!page?.ready || !page.branded || !['known','label','structure'].includes(page.start)) return false;
                    window.startedTest = window.__twoChat({kind:'start'}).accepted;
                }
                const panel = document.querySelector('[data-two-panel]');
                return window.__twoChat({kind:'read',force:true}).state?.phase === 'verify' &&
                    !!panel?.getClientRects().length && getComputedStyle(panel).visibility === 'visible' &&
                    panel.getBoundingClientRect().top >= 0 && panel.getBoundingClientRect().top < innerHeight;
            })()"#, move |value| { let _ = tx.try_send(value); }).map_err(|e| e.to_string())?;
            if rx.recv().await.as_deref() == Some("true") {
                eprintln!("Live site reached visible verification in WebKit");
                return Ok(());
            }
            tokio::time::sleep(Duration::from_millis(80)).await;
        }
    }).await;
    view.close().map_err(|e| e.to_string())?;
    result.map_err(|_| "Live verification did not appear".to_string())?
}

// Expected (stored before this view, analytics blocked, mock verification).
const STEPS: [(&str, bool); 3] = [("first", false), ("shared", true), ("after reset", false)];

async fn verify(window: tauri::Window) -> Result<(), String> {
    assert!(privacy::ready().await);
    if std::env::args().any(|arg| arg == "--live") {
        return live_check(window).await;
    }
    for (n, (name, stored)) in STEPS.into_iter().enumerate() {
        if n == 2 {
            privacy::reset_store(window.app_handle()).await?;
        }
        let config = privacy::chat_configuration(window.app_handle()).await?;
        let view = window
            .add_child(
                WebviewBuilder::new("chat", WebviewUrl::External("about:blank".parse().unwrap()))
                    .incognito(true)
                    .with_webview_configuration(config.0)
                    .initialization_script(
                        include_str!("../src/bridge.js")
                            .replace("https://twostrangers.social", "http://localhost:1420"),
                    ),
                LogicalPosition::new(0, 0),
                window.inner_size().unwrap(),
            )
            .unwrap();
        // install() also rejects persistent stores.
        privacy::install(&view).await?;
        view.show().unwrap();
        view.navigate("http://localhost:1420/tests/service.html".parse().unwrap())
            .unwrap();
        // Wait for real readiness even when a release build is using the CPU.
        // The fixture must be started once, and storage sampled only once.
        tokio::time::timeout(Duration::from_secs(12), async {
            loop {
                let (tx, mut rx) = tokio::sync::mpsc::channel(1);
                view.eval_with_callback(r#"(() => {
                    if (!window.__twoChat || document.readyState === 'loading') return false;
                    if (!window.startedTest) {
                        window.startedTest = window.__twoChat({kind:'start'}).accepted;
                        fetch('/cdn-cgi/rum').then(()=>window.blocked=false,()=>window.blocked=true);
                    }
                    return window.blocked !== undefined &&
                        window.__twoChat({kind:'read', force:true}).state?.phase === 'verify';
                })()"#, move |value| { let _ = tx.try_send(value); }).unwrap();
                if rx.recv().await.as_deref() == Some("true") { break; }
                tokio::time::sleep(Duration::from_millis(80)).await;
            }
        }).await.map_err(|_| "Local verification did not appear".to_string())?;
        let (tx, mut rx) = tokio::sync::mpsc::channel(1);
        view.eval_with_callback(
            "(()=>{const had=localStorage.fixture==='1'&&document.cookie.includes('fixture=1');localStorage.fixture='1';document.cookie='fixture=1; path=/; max-age=3600';return JSON.stringify([had,window.blocked===true,window.__twoChat({kind:'read',force:true}).state.phase==='verify'])})()",
            move |data| { let _ = tx.try_send(data); },
        )
        .unwrap();
        let result = tokio::time::timeout(Duration::from_secs(2), rx.recv())
            .await
            .unwrap()
            .unwrap_or_default();
        let expected = format!("{:?}", format!("[{stored},true,true]"));
        eprintln!("{name} view: [stored before, analytics blocked, mock verification] = {result}");
        assert!(
            result == expected || result == expected.trim_matches('"'),
            "expected {expected}"
        );
        view.close().unwrap();
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    Ok(())
}
fn main() {
    tauri::Builder::default()
        .setup(|app| {
            privacy::prepare();
            let window = WindowBuilder::new(app, "main")
                .title("Isolated privacy test")
                .build()?;
            let handle = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = tauri::async_runtime::spawn(verify(window)).await;
                eprintln!("smoke {result:?}");
                handle.exit(if matches!(result, Ok(Ok(()))) { 0 } else { 1 });
            });
            Ok(())
        })
        .run(tauri::generate_context!())
        .unwrap()
}
