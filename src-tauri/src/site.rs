use super::{launcher_only, Sessions, SITE};
use serde::{Deserialize, Serialize};
use std::{io::Write, net::IpAddr, path::Path, time::Duration};
use tauri::{Manager, Url, Webview};

#[derive(Clone, Serialize, Deserialize)]
pub struct SiteConfig {
    pub current: Url,
    previous: Option<Url>,
}
impl Default for SiteConfig {
    fn default() -> Self {
        Self {
            current: SITE.parse().unwrap(),
            previous: None,
        }
    }
}
fn valid(url: &Url) -> bool {
    url.scheme() == "https"
        && url.port().is_none()
        && url.username().is_empty()
        && url.password().is_none()
        && url.path() == "/"
        && url.query().is_none()
        && url.fragment().is_none()
        && url.domain().is_some_and(|host| {
            host.contains('.')
                && ![
                    "local",
                    "localhost",
                    "internal",
                    "home",
                    "lan",
                    "invalid",
                    "test",
                    "onion",
                    "arpa",
                ]
                .contains(&host.rsplit('.').next().unwrap())
                && host.split('.').all(|part| {
                    !part.is_empty()
                        && !part.starts_with('-')
                        && !part.ends_with('-')
                        && part.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-')
                })
        })
}
pub fn matches_site(root: &Url, url: &Url) -> bool {
    root.origin() == url.origin() && url.username().is_empty() && url.password().is_none()
}
pub fn allowed(root: &Url, url: &Url) -> bool {
    matches_site(root, url)
        || url.origin().ascii_serialization() == "https://challenges.cloudflare.com"
        || matches!(url.as_str(), "about:blank" | "about:srcdoc")
}
fn public(ip: IpAddr) -> bool {
    match ip {
        IpAddr::V4(a) => {
            !(a.is_private()
                || a.is_loopback()
                || a.is_link_local()
                || a.is_documentation()
                || a.is_multicast()
                || matches!(
                    a.octets(),
                    [0, ..]
                        | [100, 64..=127, ..]
                        | [192, 0, 0, _]
                        | [198, 18..=19, ..]
                        | [240..=255, ..]
                ))
        }
        IpAddr::V6(a) => {
            (a.segments()[0] & 0xe000) == 0x2000
                && !matches!(a.segments(), [0x2001, 0xdb8, ..] | [0x2002, ..])
        }
    }
}

impl SiteConfig {
    pub fn load(app: &tauri::App) -> Self {
        app.path()
            .app_data_dir()
            .ok()
            .map(|dir| Self::load_from(&dir))
            .unwrap_or_default()
    }
    fn load_from(dir: &Path) -> Self {
        let mut config = std::fs::read(dir.join("site.json"))
            .ok()
            .and_then(|data| serde_json::from_slice::<Self>(&data).ok())
            .filter(|s| valid(&s.current) && s.previous.as_ref().is_none_or(valid))
            .unwrap_or_default();
        // Migrate only the retired built-in address. Never roll back to a
        // redirect that the single-origin chat view cannot follow.
        let old: Url = "https://twostrangers.pages.dev/".parse().unwrap();
        if config.current == old || config.previous.as_ref() == Some(&old) {
            if config.current == old {
                config.current = Self::default().current;
            }
            if config.previous.as_ref() == Some(&old) {
                config.previous = Some(Self::default().current);
            }
            if config.previous.as_ref() == Some(&config.current) {
                config.previous = None;
            }
            // A read-only directory must not force the broken URL back into use.
            let _ = config.persist(dir);
        }
        config
    }
    fn persist(&self, dir: &Path) -> Result<(), String> {
        std::fs::create_dir_all(dir).map_err(|_| "No app directory")?;
        let mut temp = tempfile::NamedTempFile::new_in(dir).map_err(|_| "Could not save site")?;
        temp.write_all(&serde_json::to_vec(self).unwrap())
            .map_err(|_| "Could not save site")?;
        temp.persist(dir.join("site.json"))
            .map_err(|_| "Could not save site")?;
        Ok(())
    }
    fn switch(&mut self, view: &Webview, url: Url) -> Result<(), String> {
        let config = Self {
            current: url,
            previous: Some(self.current.clone()),
        };
        let dir = view.path().app_data_dir().map_err(|_| "No app directory")?;
        config.persist(&dir)?;
        *self = config;
        Ok(())
    }
}
fn candidate(root: &Url, status: u16, location: Option<&str>) -> Option<Url> {
    if !matches!(status, 301 | 308) {
        return None;
    }
    let url = root.join(location?).ok()?;
    (valid(&url) && url.origin() != root.origin()).then_some(url)
}
async fn addresses(url: &Url) -> Result<Vec<std::net::SocketAddr>, String> {
    let host = url.domain().ok_or("Invalid domain")?;
    let addrs: Vec<_> =
        tokio::time::timeout(Duration::from_secs(4), tokio::net::lookup_host((host, 443)))
            .await
            .map_err(|_| "DNS timeout")?
            .map_err(|_| "DNS error")?
            .collect();
    if addrs.is_empty() || addrs.iter().any(|addr| !public(addr.ip())) {
        return Err("Non-public address".into());
    }
    Ok(addrs)
}
async fn fetch(url: &Url) -> Result<reqwest::Response, String> {
    let addrs = addresses(url).await?;
    reqwest::Client::builder()
        .no_proxy()
        .redirect(reqwest::redirect::Policy::none())
        .resolve_to_addrs(url.domain().unwrap(), &addrs)
        .timeout(Duration::from_secs(5))
        .build()
        .map_err(|_| "Client unavailable")?
        .get(url.clone())
        .send()
        .await
        .map_err(|_| "Site unavailable".into())
}
#[tauri::command]
pub async fn check_site(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
) -> Result<Option<Url>, String> {
    launcher_only(&webview)?;
    let root = {
        let mut state = sessions.lock().await;
        if state.active {
            return Err("End the chat first".into());
        }
        state.candidate = None;
        state.site.current.clone()
    };
    let response = fetch(&root).await?;
    if response.status().is_success() {
        return Ok(None);
    }
    let next = candidate(
        &root,
        response.status().as_u16(),
        response
            .headers()
            .get("location")
            .and_then(|h| h.to_str().ok()),
    )
    .ok_or("No trusted redirect")?;
    let mut state = sessions.lock().await;
    if state.active || state.site.current != root {
        return Err("Site changed".into());
    }
    state.candidate = Some(next.clone());
    Ok(Some(next))
}
#[tauri::command]
pub async fn switch_site(
    webview: Webview,
    sessions: tauri::State<'_, Sessions>,
    approved: Option<Url>,
) -> Result<SiteConfig, String> {
    launcher_only(&webview)?;
    let mut state = sessions.lock().await;
    if state.active {
        return Err("End the chat first".into());
    }
    let target = if let Some(url) = approved {
        if state.candidate.as_ref() != Some(&url) {
            return Err("Check the address again".into());
        }
        if !fetch(&url).await?.status().is_success() {
            return Err("Destination unavailable or redirected".into());
        }
        super::probe(&webview, &url).await?;
        url
    } else {
        state.site.previous.clone().ok_or("No previous site")?
    };
    state.site.switch(&webview, target)?;
    state.candidate = None;
    // A new address never inherits the previous site's cookies or storage.
    super::clearance::forget(webview.app_handle()).await;
    super::privacy::reset_store(webview.app_handle()).await?;
    Ok(state.site.clone())
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn migrate_retired_address_and_preserve_custom_sites() {
        let dir = tempfile::tempdir().unwrap();
        let dir = dir.path();
        let old = "https://twostrangers.pages.dev/";
        let other = "https://chat.example.org/";
        assert_eq!(
            SiteConfig::load_from(dir).current.as_str(),
            "https://twostrangers.social/"
        );
        for (current, previous, expected, rollback) in [
            (old, None, SITE, None),
            (old, Some(other), SITE, Some(other)),
            (SITE, Some(old), SITE, None),
            (other, Some(old), other, Some(SITE)),
            (other, Some(SITE), other, Some(SITE)),
        ] {
            SiteConfig {
                current: current.parse().unwrap(),
                previous: previous.map(|url| url.parse().unwrap()),
            }
            .persist(dir)
            .unwrap();
            let config = SiteConfig::load_from(dir);
            assert_eq!(config.current.as_str(), expected);
            assert_eq!(config.previous.as_ref().map(Url::as_str), rollback);
            assert!(!std::fs::read_to_string(dir.join("site.json"))
                .unwrap()
                .contains(old));
        }
    }
    #[test]
    fn redirect_policy() {
        let root = SiteConfig::default().current;
        for status in [301, 308] {
            assert!(candidate(&root, status, Some("https://new.example.org")).is_some());
        }
        for status in [200, 302, 303, 307] {
            assert!(candidate(&root, status, Some("https://new.example.org")).is_none());
        }
        for bad in [
            "http://example.org",
            "https://localhost",
            "https://127.0.0.1",
            "https://[::1]",
            "https://a.local",
            "https://user@example.org",
            "https://example.org:9999",
            "https://example.org/other",
            "/",
        ] {
            assert!(candidate(&root, 301, Some(bad)).is_none(), "{bad}");
        }
        for addr in [
            "127.0.0.1",
            "10.1.2.3",
            "169.254.169.254",
            "::1",
            "::ffff:192.168.1.1",
            "fc00::1",
        ] {
            assert!(!public(addr.parse().unwrap()));
        }
    }
}
