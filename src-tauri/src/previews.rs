//! Link previews for Keep cards, like Google Keep: a YouTube link shows its
//! thumbnail and title, a web page its Open Graph title, picture and blurb.
//! Fetched once and kept for a week; nothing about you is sent, only the
//! request for the page itself.

use crate::app::App;
use crate::error::Result;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock;
use std::time::Duration;

#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
pub struct LinkPreview {
    pub url: String,
    /// "video" or "page".
    pub kind: String,
    pub title: Option<String>,
    pub description: Option<String>,
    pub image: Option<String>,
    /// The site's name, or its domain.
    pub site: String,
}

const WEEK: i64 = 7 * 24 * 3600;

/// The id of a YouTube video, from its watch, short, embed or youtu.be link.
pub fn youtube_id(url: &str) -> Option<String> {
    static ID: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"^https?://(?:www\.|m\.|music\.)?(?:youtube\.com/(?:watch\?(?:[^#]*&)?v=|shorts/|embed/|live/)|youtu\.be/)([A-Za-z0-9_-]{11})").unwrap()
    });
    ID.captures(url).map(|c| c[1].to_string())
}

fn domain(url: &str) -> String {
    url.split("://").nth(1).unwrap_or(url).split(['/', '?', '#']).next().unwrap_or("").trim_start_matches("www.").to_string()
}

fn decode(s: &str) -> String {
    s.replace("&amp;", "&").replace("&quot;", "\"").replace("&#39;", "'").replace("&#x27;", "'").replace("&lt;", "<").replace("&gt;", ">").replace("&nbsp;", " ").trim().to_string()
}

/// A meta tag's content: `<meta property="og:title" content="…">`, either order.
fn meta(html: &str, names: &[&str]) -> Option<String> {
    static TAG: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?is)<meta\s[^>]*>").unwrap());
    static ATTR: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r#"(?is)([a-z:-]+)\s*=\s*(?:"([^"]*)"|'([^']*)')"#).unwrap());
    for name in names {
        for tag in TAG.find_iter(html) {
            let mut key = None;
            let mut content = None;
            for a in ATTR.captures_iter(tag.as_str()) {
                let v = a.get(2).or(a.get(3)).map(|m| m.as_str()).unwrap_or("");
                match a[1].to_ascii_lowercase().as_str() {
                    "property" | "name" | "itemprop" => key = Some(v.to_ascii_lowercase()),
                    "content" => content = Some(v.to_string()),
                    _ => {}
                }
            }
            if key.as_deref() == Some(*name) {
                if let Some(c) = content.map(|c| decode(&c)).filter(|c| !c.is_empty()) {
                    return Some(c);
                }
            }
        }
    }
    None
}

/// What a page says about itself.
pub fn from_html(url: &str, html: &str) -> LinkPreview {
    static TITLE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?is)<title[^>]*>(.*?)</title>").unwrap());
    let title = meta(html, &["og:title", "twitter:title"]).or_else(|| TITLE.captures(html).map(|c| decode(&c[1])).filter(|t| !t.is_empty()));
    let image = meta(html, &["og:image", "og:image:url", "twitter:image", "twitter:image:src"]).map(|i| absolute(url, &i)).filter(|i| i.starts_with("https://"));
    LinkPreview {
        url: url.to_string(),
        kind: "page".into(),
        title,
        description: meta(html, &["og:description", "twitter:description", "description"]).map(|d| d.chars().take(200).collect()),
        image,
        site: meta(html, &["og:site_name"]).unwrap_or_else(|| domain(url)),
    }
}

fn absolute(base: &str, link: &str) -> String {
    if link.starts_with("http") {
        link.to_string()
    } else if let Some(rest) = link.strip_prefix("//") {
        format!("https://{rest}")
    } else if link.starts_with('/') {
        let scheme = base.split("://").next().unwrap_or("https");
        format!("{scheme}://{}{link}", base.split("://").nth(1).unwrap_or("").split('/').next().unwrap_or(""))
    } else {
        link.to_string()
    }
}

pub async fn preview(app: &App, url: &str) -> Result<LinkPreview> {
    let url = url.trim();
    if !url.starts_with("http://") && !url.starts_with("https://") {
        crate::bail!("Only web links have previews.");
    }
    let key = format!("link:{url}");
    if let Some(json) = app.index.lock().unwrap_or_else(|p| p.into_inner()).cached_jira(&key, WEEK)? {
        if let Ok(p) = serde_json::from_str::<LinkPreview>(&json) {
            return Ok(p);
        }
    }
    let p = fetch(app, url).await;
    // remember failures too (as a bare link), so a dead page isn't asked again and again
    app.index.lock().unwrap_or_else(|p| p.into_inner()).cache_jira(&key, &serde_json::to_string(&p)?)?;
    Ok(p)
}

async fn fetch(app: &App, url: &str) -> LinkPreview {
    let bare = LinkPreview { url: url.into(), kind: "page".into(), site: domain(url), ..Default::default() };
    if let Some(id) = youtube_id(url) {
        let mut p = LinkPreview { url: url.into(), kind: "video".into(), image: Some(format!("https://i.ytimg.com/vi/{id}/hqdefault.jpg")), site: "YouTube".into(), ..Default::default() };
        if let Ok(r) = app.http.get("https://www.youtube.com/oembed").query(&[("url", url), ("format", "json")]).timeout(Duration::from_secs(6)).send().await {
            if let Ok(v) = r.json::<serde_json::Value>().await {
                p.title = v["title"].as_str().map(str::to_string);
                p.description = v["author_name"].as_str().map(str::to_string);
            }
        }
        return p;
    }
    let Ok(resp) = app
        .http
        .get(url)
        .header("User-Agent", "Mozilla/5.0 (compatible; link preview)")
        .header("Accept", "text/html")
        .timeout(Duration::from_secs(6))
        .send()
        .await
    else {
        return bare;
    };
    let html_page = resp.headers().get("content-type").and_then(|c| c.to_str().ok()).is_none_or(|c| c.contains("html"));
    if !resp.status().is_success() || !html_page {
        return bare;
    }
    // the head is enough; stop reading big pages early
    let mut body: Vec<u8> = vec![];
    let mut resp = resp;
    while let Ok(Some(chunk)) = resp.chunk().await {
        body.extend_from_slice(&chunk);
        if body.len() > 400_000 {
            break;
        }
    }
    let p = from_html(url, &String::from_utf8_lossy(&body));
    if p.title.is_none() && p.image.is_none() {
        return bare;
    }
    p
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn finds_youtube_ids() {
        assert_eq!(youtube_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(youtube_id("https://youtu.be/dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(youtube_id("https://youtube.com/shorts/dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(youtube_id("https://www.youtube.com/watch?list=x&v=dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert!(youtube_id("https://example.com/watch?v=dQw4w9WgXcQ").is_none());
    }

    #[test]
    fn reads_open_graph() {
        let html = r#"<html><head><title>Fallback</title>
            <meta content="The Guide &amp; More" property="og:title">
            <meta property="og:image" content="/img/card.png" />
            <meta name="description" content="All about it.">
            <meta property="og:site_name" content="Example"></head></html>"#;
        let p = from_html("https://example.com/guide", html);
        assert_eq!(p.title.as_deref(), Some("The Guide & More"));
        assert_eq!(p.image.as_deref(), Some("https://example.com/img/card.png"));
        assert_eq!(p.description.as_deref(), Some("All about it."));
        assert_eq!(p.site, "Example");
        let plain = from_html("https://www.example.org/x", "<title> Just a title </title>");
        assert_eq!(plain.title.as_deref(), Some("Just a title"));
        assert_eq!(plain.site, "example.org");
    }
}
