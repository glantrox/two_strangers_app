use serde::{Deserialize, Serialize};
use std::sync::Mutex;
use tauri::{LogicalSize, Manager, PhysicalPosition, PhysicalSize, Webview, Window};

#[derive(Clone, Copy, Serialize, Deserialize)]
pub struct Bounds {
    x: i32,
    y: i32,
    width: f64,
    height: f64,
}

#[derive(Default)]
pub struct Mode(Mutex<Option<Bounds>>);

fn bounds(w: &Window) -> tauri::Result<Bounds> {
    let p = w.outer_position()?;
    let size = w.inner_size()?.to_logical::<f64>(w.scale_factor()?);
    Ok(Bounds {
        x: p.x,
        y: p.y,
        width: size.width,
        height: size.height,
    })
}

fn save(w: &Window, b: Bounds) {
    if let Ok(dir) = w.app_handle().path().app_data_dir() {
        if let Ok(data) = serde_json::to_vec(&b) {
            let _ = std::fs::create_dir_all(&dir);
            let _ = std::fs::write(dir.join("mini.json"), data);
        }
    }
}

pub fn closing(w: &Window) {
    if w.state::<Mode>().0.try_lock().is_ok_and(|v| v.is_some()) {
        if let Ok(b) = bounds(w) {
            save(w, b);
        }
    }
}

fn resize(w: &Window, b: Bounds, compact: bool, pinned: bool) -> tauri::Result<()> {
    let (mw, mh) = if compact { (360., 440.) } else { (660., 560.) };
    let monitor = w
        .monitor_from_point(b.x as f64, b.y as f64)?
        .or(w.current_monitor()?)
        .ok_or(tauri::Error::AssetNotFound("monitor".into()))?;
    let area = monitor.work_area();
    let scale = monitor.scale_factor();
    let size: PhysicalSize<u32> =
        LogicalSize::new(b.width.max(mw), b.height.max(mh)).to_physical(scale);
    let width = size.width.min(area.size.width);
    let height = size.height.min(area.size.height);
    let x = b.x.clamp(
        area.position.x,
        area.position.x + (area.size.width - width) as i32,
    );
    let y = b.y.clamp(
        area.position.y,
        area.position.y + (area.size.height - height) as i32,
    );
    w.set_min_size(Some(LogicalSize::new(mw, mh)))?;
    w.set_size(PhysicalSize::new(width, height))?;
    w.set_position(PhysicalPosition::new(x, y))?;
    w.set_always_on_top(compact && pinned)
}

#[tauri::command]
pub async fn mini_mode(webview: Webview, compact: bool, pinned: bool) -> Result<(), String> {
    super::launcher_only(&webview)?;
    let w = webview.window();
    if w.is_fullscreen().map_err(|e| e.to_string())? {
        w.set_fullscreen(false).map_err(|e| e.to_string())?;
        for _ in 0..50 {
            tokio::time::sleep(std::time::Duration::from_millis(50)).await;
            if !w.is_fullscreen().unwrap_or(true) {
                break;
            }
        }
        if w.is_fullscreen().unwrap_or(true) {
            return Err("Exit full screen first".into());
        }
        tokio::time::sleep(std::time::Duration::from_millis(450)).await;
    }
    let state = w.state::<Mode>();
    let mut normal = state.0.lock().map_err(|_| "Window unavailable")?;
    if compact == normal.is_some() {
        return w
            .set_always_on_top(compact && pinned)
            .map_err(|e| e.to_string());
    }
    let current = bounds(&w).map_err(|e| e.to_string())?;
    let destination = if let Some(previous) = *normal {
        save(&w, current);
        previous
    } else {
        w.app_handle()
            .path()
            .app_data_dir()
            .ok()
            .and_then(|dir| std::fs::read(dir.join("mini.json")).ok())
            .and_then(|data| serde_json::from_slice(&data).ok())
            .unwrap_or(Bounds {
                width: 400.,
                height: 520.,
                ..current
            })
    };
    if let Err(e) = resize(&w, destination, compact, pinned) {
        let _ = resize(&w, current, !compact, pinned);
        return Err(e.to_string());
    }
    *normal = compact.then_some(current);
    Ok(())
}
