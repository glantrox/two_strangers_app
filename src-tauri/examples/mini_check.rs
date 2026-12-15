// Isolated native window test. No website, chat, history or app profile.
#[path = "../src/mini.rs"]
mod mini;
use tauri::{webview::WebviewBuilder, window::WindowBuilder, LogicalPosition, WebviewUrl};

fn launcher_only(view: &tauri::Webview) -> Result<(), String> {
    if view.label() == "launcher" {
        Ok(())
    } else {
        Err("wrong view".into())
    }
}

async fn check(view: tauri::Webview) -> Result<(), String> {
    let w = view.window();
    let original = w.inner_size().unwrap();
    let pos = w.outer_position().unwrap();
    for (compact, pin) in [(true, true), (true, false), (false, false)] {
        mini::mini_mode(view.clone(), compact, pin).await?;
        tokio::time::sleep(std::time::Duration::from_millis(350)).await;
        let size = w.inner_size().unwrap();
        let top = w.is_always_on_top().unwrap();
        eprintln!("compact {compact}, size {size:?}, pinned {top}");
        if pin != top
            || (compact
                && size.to_logical::<u32>(w.scale_factor().unwrap())
                    != tauri::LogicalSize::new(400, 520))
            || (!compact && (size != original || w.outer_position().unwrap() != pos))
        {
            return Err("window state mismatch".into());
        }
    }
    mini::closing(&w);
    Ok(())
}

fn main() {
    let mut context = tauri::generate_context!();
    context.config_mut().identifier =
        format!("dev.twostrangers.windowcheck.p{}", std::process::id());
    tauri::Builder::default()
        .manage(mini::Mode::default())
        .setup(|app| {
            let w = WindowBuilder::new(app, "main")
                .title("Mini Mode test")
                .inner_size(800., 600.)
                .center()
                .build()?;
            let v = w.add_child(
                WebviewBuilder::new(
                    "launcher",
                    WebviewUrl::External("about:blank".parse().unwrap()),
                ),
                LogicalPosition::new(0, 0),
                w.inner_size()?,
            )?;
            let h = app.handle().clone();
            tauri::async_runtime::spawn(async move {
                let result = tauri::async_runtime::spawn(check(v)).await;
                eprintln!("mini {result:?}");
                h.exit(if matches!(result, Ok(Ok(()))) { 0 } else { 1 });
            });
            Ok(())
        })
        .run(context)
        .unwrap()
}
