// System notifications and the Dock/taskbar badge. Cross-platform: only the
// badge differs (count on macOS/Linux, overlay dot on Windows). Uses
// notify-rust directly so nothing is injected into the remote site's page.
use serde::Deserialize;
use std::sync::atomic::{AtomicU32, Ordering};
use tauri::{Manager, UserAttentionType, Webview, Window};

static UNREAD: AtomicU32 = AtomicU32::new(0);
const BODY_LIMIT: usize = 160;

#[derive(Clone, Copy, Deserialize)]
#[serde(rename_all = "lowercase")]
enum Sound {
    Match,
    Default,
}

#[derive(Deserialize)]
pub struct Alert {
    title: String,
    body: String,
    /// How much to add to the badge.
    count: u32,
    sound: Option<Sound>,
    attention: bool,
}

/// Plain text only, bounded, never empty.
fn clean(text: &str, fallback: &str) -> String {
    let flat: String = text
        .chars()
        .map(|c| if c.is_control() { ' ' } else { c })
        .collect();
    let flat = flat.split_whitespace().collect::<Vec<_>>().join(" ");
    if flat.is_empty() {
        return fallback.into();
    }
    if flat.chars().count() <= BODY_LIMIT {
        return flat;
    }
    let cut: String = flat.chars().take(BODY_LIMIT - 1).collect();
    format!("{}…", cut.trim_end())
}

fn away(window: &Window) -> bool {
    !window.is_focused().unwrap_or(false)
        || window.is_minimized().unwrap_or(false)
        || !window.is_visible().unwrap_or(true)
}

fn badge(window: &Window, count: u32) {
    #[cfg(not(windows))]
    let _ = window.set_badge_count((count > 0).then_some(i64::from(count)));
    #[cfg(windows)]
    let _ = window.set_overlay_icon((count > 0).then(dot));
}

/// A 16×16 blue dot for the Windows taskbar overlay.
#[cfg(windows)]
fn dot() -> tauri::image::Image<'static> {
    const SIZE: u32 = 16;
    let mut rgba = Vec::with_capacity((SIZE * SIZE * 4) as usize);
    for y in 0..SIZE {
        for x in 0..SIZE {
            let (dx, dy) = (x as f32 - 7.5, y as f32 - 7.5);
            let alpha = ((7.5 - (dx * dx + dy * dy).sqrt()) * 255.0).clamp(0.0, 255.0) as u8;
            rgba.extend_from_slice(&[0x40, 0xa0, 0xff, alpha]);
        }
    }
    tauri::image::Image::new_owned(rgba, SIZE, SIZE)
}

/// Clear the badge and any pending attention request once the user is back.
pub fn focused(window: &Window) {
    UNREAD.store(0, Ordering::Relaxed);
    badge(window, 0);
    let _ = window.request_user_attention(None);
}

fn show(identifier: &str, title: &str, body: &str, sound: bool) {
    let mut notification = notify_rust::Notification::new();
    notification.summary(title).body(body).auto_icon();
    if sound {
        #[cfg(target_os = "macos")]
        notification.sound_name("NSUserNotificationDefaultSoundName");
        #[cfg(windows)]
        notification.sound_name("Default");
        #[cfg(all(unix, not(target_os = "macos")))]
        notification.sound_name("message-new-instant");
    }
    #[cfg(target_os = "macos")]
    {
        static APP: std::sync::Once = std::sync::Once::new();
        // Dev builds have no bundle of their own, so macOS attributes them to Terminal.
        let id = if tauri::is_dev() { "com.apple.Terminal" } else { identifier };
        APP.call_once(|| {
            let _ = notify_rust::set_application(id);
        });
    }
    #[cfg(windows)]
    {
        // Toasts need the AppUserModelID the installer registers. Unpackaged
        // builds fall back to PowerShell's.
        let installed = std::env::current_exe().ok().and_then(|exe| {
            exe.parent().map(|dir| {
                let dir = dir.to_string_lossy().to_string();
                !(dir.ends_with("target\\debug") || dir.ends_with("target\\release"))
            })
        });
        if installed == Some(true) {
            notification.app_id(identifier);
        }
    }
    let _ = identifier;
    let _ = notification.show();
}

#[cfg(target_os = "macos")]
thread_local! {
    // The main thread keeps one decoded clip for all matches. Native playback
    // works while the WebView is hidden and requires no browser gesture.
    static ANSWER: Option<objc2::rc::Retained<objc2_app_kit::NSSound>> = {
        use objc2::AnyThread;
        use objc2_app_kit::NSSound;
        use objc2_foundation::NSData;

        NSSound::initWithData(
            NSSound::alloc(),
            &NSData::with_bytes(include_bytes!("../sounds/call-answer.mp3")),
        )
    };
}

#[cfg(target_os = "macos")]
fn play_match() {
    ANSWER.with(|sound| {
        if let Some(sound) = sound {
            if sound.isPlaying() {
                sound.stop();
            }
            sound.play();
        }
    });
}

/// The match cue is audible in either window state. Only background
/// matches get a badge and banner, and the banner must not chime again.
#[tauri::command]
pub async fn alert(webview: Webview, alert: Alert) -> Result<bool, String> {
    super::launcher_only(&webview)?;
    #[cfg(target_os = "macos")]
    if matches!(alert.sound, Some(Sound::Match)) {
        webview
            .run_on_main_thread(play_match)
            .map_err(|e| e.to_string())?;
    }
    let window = webview.window();
    if !away(&window) {
        return Ok(false);
    }
    let unread = UNREAD.fetch_add(alert.count, Ordering::Relaxed) + alert.count;
    badge(&window, unread);
    if alert.attention {
        let _ = window.request_user_attention(Some(UserAttentionType::Informational));
    }
    let identifier = webview.app_handle().config().identifier.clone();
    let title = clean(&alert.title, "TwoStrangers");
    let body = clean(&alert.body, "Open TwoStrangers");
    // Showing can block on some platforms. Fire and forget.
    let system_sound = match alert.sound {
        Some(Sound::Match) => !cfg!(target_os = "macos"),
        Some(Sound::Default) => true,
        None => false,
    };
    tauri::async_runtime::spawn_blocking(move || show(&identifier, &title, &body, system_sound));
    Ok(true)
}

/// Used when the user turns notifications off.
#[tauri::command]
pub fn clear_alerts(webview: Webview) -> Result<(), String> {
    super::launcher_only(&webview)?;
    focused(&webview.window());
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::clean;

    #[cfg(target_os = "macos")]
    #[test]
    #[ignore = "requires an audio output device"]
    fn answer_clip_plays() {
        super::ANSWER.with(|clip| {
            let sound = clip.as_ref().expect("decode the bundled answer clip");
            assert!((1.6..1.9).contains(&sound.duration()));
            sound.setVolume(0.0);
            super::play_match();
            assert!(sound.isPlaying());
            sound.stop();
        });
    }

    #[test]
    fn bodies_are_plain_bounded_and_never_empty() {
        assert_eq!(clean("  hi\n\tthere\u{7}  ", "x"), "hi there");
        assert_eq!(clean(" \n ", "fallback"), "fallback");
        let long = "a".repeat(500);
        let out = clean(&long, "x");
        assert_eq!(out.chars().count(), 160);
        assert!(out.ends_with('…'));
    }
}
