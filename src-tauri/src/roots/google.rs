//! Google Calendar root: OAuth for desktop apps (loopback redirect + PKCE),
//! then read-only access to your primary calendar.

use crate::error::{Error, Result};
use crate::model::{CalendarEvent, Person};
use crate::secrets;
use base64::Engine;
use chrono::{DateTime, Duration as ChronoDuration, Utc};
use rand::RngExt;
use serde_json::Value;
use sha2::{Digest, Sha256};
use std::time::{Duration, Instant};
use tokio::io::{AsyncReadExt, AsyncWriteExt};
use tokio::net::TcpListener;

const AUTH_URL: &str = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const EVENTS_URL: &str = "https://www.googleapis.com/calendar/v3/calendars/primary/events";

/// Google's addresses, or a stand-in's when `base` is set (the demo services).
fn urls(base: &str) -> (String, String, String) {
    let b = base.trim().trim_end_matches('/');
    if b.is_empty() {
        (AUTH_URL.into(), TOKEN_URL.into(), EVENTS_URL.into())
    } else {
        (format!("{b}/o/oauth2/v2/auth"), format!("{b}/token"), format!("{b}/calendar/v3/calendars/primary/events"))
    }
}
const SCOPE: &str = "https://www.googleapis.com/auth/calendar.readonly";
const DIRECTORY_SCOPE: &str = "https://www.googleapis.com/auth/directory.readonly";
const DIRECTORY_URL: &str = "https://people.googleapis.com/v1/people:listDirectoryPeople";

#[derive(Default)]
pub struct GoogleState {
    access: Option<(String, Instant)>,
    events: Option<(Vec<CalendarEvent>, Instant)>,
}

pub fn connected() -> bool {
    secrets::has("google_refresh_token")
}

fn random_string(len: usize) -> String {
    rand::rng().sample_iter(&rand::distr::Alphanumeric).take(len).map(char::from).collect()
}

/// Runs the browser sign-in and stores the refresh token in the keychain.
pub async fn connect(http: &reqwest::Client, client_id: &str, base: &str, open_browser: impl FnOnce(&str) -> Result<()>) -> Result<()> {
    sign_in(http, client_id, base, SCOPE, "google_refresh_token", open_browser).await
}

/// The company directory is a separate permission with its own token, so the
/// calendar keeps working if your company doesn't allow it.
pub async fn connect_directory(http: &reqwest::Client, client_id: &str, open_browser: impl FnOnce(&str) -> Result<()>) -> Result<()> {
    sign_in(http, client_id, "", DIRECTORY_SCOPE, "google_directory_token", open_browser).await
}

/// Everyone in the company directory, as Google returns them.
pub async fn directory(http: &reqwest::Client, client_id: &str) -> Result<Vec<Value>> {
    let refresh = secrets::get("google_directory_token").ok_or_else(|| Error::msg("The Google directory isn't connected."))?;
    let token = refreshed(http, client_id, "", &refresh).await?.0;
    let (mut out, mut page) = (vec![], String::new());
    // A hundred thousand people is plenty.
    for _ in 0..100 {
        let mut q = vec![("readMask", "names,emailAddresses,organizations,relations,locations"), ("sources", "DIRECTORY_SOURCE_TYPE_DOMAIN_PROFILE"), ("pageSize", "1000")];
        if !page.is_empty() {
            q.push(("pageToken", &page));
        }
        let resp = http.get(DIRECTORY_URL).query(&q).bearer_auth(&token).send().await?;
        let ok = resp.status().is_success();
        let v: Value = resp.json().await?;
        if !ok {
            crate::bail!("Google said no: {}", v["error"]["message"].as_str().unwrap_or("the directory isn't available to this account"));
        }
        out.extend(v["people"].as_array().cloned().unwrap_or_default());
        page = v["nextPageToken"].as_str().unwrap_or("").to_string();
        if page.is_empty() {
            break;
        }
    }
    Ok(out)
}

async fn sign_in(http: &reqwest::Client, client_id: &str, base: &str, scope: &str, keep_as: &str, open_browser: impl FnOnce(&str) -> Result<()>) -> Result<()> {
    if client_id.trim().is_empty() {
        crate::bail!("Add your Google OAuth client ID in the Almanac first.");
    }
    let client_secret = secrets::get("google_client_secret").unwrap_or_default();
    let listener = TcpListener::bind("127.0.0.1:0").await?;
    let redirect = format!("http://127.0.0.1:{}", listener.local_addr()?.port());
    let verifier = random_string(64);
    let challenge = base64::engine::general_purpose::URL_SAFE_NO_PAD.encode(Sha256::digest(verifier.as_bytes()));
    let state = random_string(24);

    let (auth_url, token_url, _) = urls(base);
    let mut url = url::Url::parse(&auth_url).map_err(|e| Error::msg(format!("Bad Google address {auth_url}: {e}")))?;
    url.query_pairs_mut()
        .append_pair("client_id", client_id.trim())
        .append_pair("redirect_uri", &redirect)
        .append_pair("response_type", "code")
        .append_pair("scope", scope)
        .append_pair("code_challenge", &challenge)
        .append_pair("code_challenge_method", "S256")
        .append_pair("access_type", "offline")
        .append_pair("prompt", "consent")
        .append_pair("state", &state);
    open_browser(url.as_str())?;

    let code = tokio::time::timeout(Duration::from_secs(300), wait_for_code(&listener, &state))
        .await
        .map_err(|_| Error::msg("Timed out waiting for Google sign-in."))??;

    let resp: Value = http
        .post(&token_url)
        .form(&[
            ("code", code.as_str()),
            ("client_id", client_id.trim()),
            ("client_secret", client_secret.as_str()),
            ("redirect_uri", redirect.as_str()),
            ("grant_type", "authorization_code"),
            ("code_verifier", verifier.as_str()),
        ])
        .send()
        .await?
        .json()
        .await?;
    let Some(refresh) = resp["refresh_token"].as_str() else {
        crate::bail!("Google didn't return a refresh token: {}", resp["error_description"].as_str().unwrap_or("unknown error"));
    };
    secrets::set(keep_as, refresh)?;
    Ok(())
}

/// Serves the loopback redirect until Google sends us the code.
async fn wait_for_code(listener: &TcpListener, expected_state: &str) -> Result<String> {
    loop {
        let (mut sock, _) = listener.accept().await?;
        let mut buf = vec![0u8; 8192];
        let n = sock.read(&mut buf).await.unwrap_or(0);
        let req = String::from_utf8_lossy(&buf[..n]);
        let path = req.split_whitespace().nth(1).unwrap_or("/");
        let url = url::Url::parse(&format!("http://127.0.0.1{path}")).unwrap_or_else(|_| url::Url::parse("http://127.0.0.1/").unwrap());
        let get = |k: &str| url.query_pairs().find(|(key, _)| key == k).map(|(_, v)| v.to_string());

        let (status, page, outcome) = match (get("code"), get("error")) {
            (Some(code), _) if get("state").as_deref() == Some(expected_state) => {
                ("200 OK", "🌼 Bloom Notes is connected to Google. You can close this tab.", Some(Ok(code)))
            }
            (_, Some(err)) => ("200 OK", "Google sign-in was cancelled. You can close this tab.", Some(Err(Error::msg(format!("Google sign-in failed: {err}"))))),
            _ => ("404 Not Found", "", None),
        };
        let html = format!("<!doctype html><meta charset=utf-8><body style=\"font:16px system-ui;padding:3em\">{page}</body>");
        let _ = sock
            .write_all(format!("HTTP/1.1 {status}\r\nContent-Type: text/html; charset=utf-8\r\nContent-Length: {}\r\nConnection: close\r\n\r\n{html}", html.len()).as_bytes())
            .await;
        if let Some(result) = outcome {
            return result;
        }
    }
}

async fn access_token(http: &reqwest::Client, client_id: &str, base: &str, st: &mut GoogleState) -> Result<String> {
    if let Some((tok, exp)) = &st.access {
        if Instant::now() < *exp {
            return Ok(tok.clone());
        }
    }
    let refresh = secrets::get("google_refresh_token").ok_or_else(|| Error::msg("Google Calendar isn't connected."))?;
    let (tok, ttl) = refreshed(http, client_id, base, &refresh).await?;
    st.access = Some((tok.clone(), Instant::now() + ttl));
    Ok(tok)
}

/// A fresh access token, and how long it lasts.
async fn refreshed(http: &reqwest::Client, client_id: &str, base: &str, refresh: &str) -> Result<(String, Duration)> {
    let secret = secrets::get("google_client_secret").unwrap_or_default();
    let resp: Value = http
        .post(urls(base).1)
        .form(&[
            ("client_id", client_id.trim()),
            ("client_secret", secret.as_str()),
            ("refresh_token", refresh),
            ("grant_type", "refresh_token"),
        ])
        .send()
        .await?
        .json()
        .await?;
    let Some(tok) = resp["access_token"].as_str() else {
        crate::bail!("Couldn't refresh Google access: {}", resp["error_description"].as_str().or(resp["error"].as_str()).unwrap_or("unknown"));
    };
    let ttl = resp["expires_in"].as_u64().unwrap_or(3600).saturating_sub(60);
    Ok((tok.to_string(), Duration::from_secs(ttl)))
}

/// Today's timed events (cached for five minutes).
pub async fn todays_events(http: &reqwest::Client, client_id: &str, base: &str, st: &mut GoogleState) -> Result<Vec<CalendarEvent>> {
    if let Some((events, at)) = &st.events {
        if at.elapsed() < Duration::from_secs(300) {
            return Ok(events.clone());
        }
    }
    let now = chrono::Local::now();
    let start = now.date_naive().and_hms_opt(0, 0, 0).unwrap().and_local_timezone(chrono::Local).single().unwrap_or(now);
    let events = events_between(http, client_id, base, st, start, start + ChronoDuration::days(1)).await?;
    st.events = Some((events.clone(), Instant::now()));
    Ok(events)
}

/// Meetings from `start` to `end`, in order (for picking one to link a note to).
pub async fn events_between(
    http: &reqwest::Client,
    client_id: &str,
    base: &str,
    st: &mut GoogleState,
    start: chrono::DateTime<chrono::Local>,
    end: chrono::DateTime<chrono::Local>,
) -> Result<Vec<CalendarEvent>> {
    let token = access_token(http, client_id, base, st).await?;
    let resp: Value = http
        .get(urls(base).2)
        .bearer_auth(token)
        .query(&[
            ("singleEvents", "true"),
            ("orderBy", "startTime"),
            ("maxResults", "250"),
            ("timeMin", &start.to_rfc3339()),
            ("timeMax", &end.to_rfc3339()),
        ])
        .send()
        .await?
        .error_for_status()?
        .json()
        .await?;
    Ok(resp["items"].as_array().map(|a| a.iter().filter_map(parse_event).collect()).unwrap_or_default())
}

/// The meeting you're in now, or one starting in the next 10 minutes,
/// or one that ended in the last 10 (notes often trail a meeting).
pub fn current_of(events: &[CalendarEvent], now: DateTime<Utc>) -> Option<CalendarEvent> {
    let slack = ChronoDuration::minutes(10);
    let parse = |s: &str| DateTime::parse_from_rfc3339(s).ok().map(|d| d.with_timezone(&Utc));
    let mut best: Option<(i64, &CalendarEvent)> = None;
    for e in events {
        let (Some(start), Some(end)) = (parse(&e.start), parse(&e.end)) else { continue };
        if now >= start - slack && now <= end + slack {
            // In progress beats about-to-start beats just-ended.
            let rank = if now >= start && now <= end { 0 } else if now < start { 1 } else { 2 };
            if best.map_or(true, |(r, _)| rank < r) {
                best = Some((rank, e));
            }
        }
    }
    best.map(|(_, e)| e.clone())
}

fn parse_event(v: &Value) -> Option<CalendarEvent> {
    // All-day events have `date` instead of `dateTime`; they aren't meetings.
    let start = v["start"]["dateTime"].as_str()?;
    let end = v["end"]["dateTime"].as_str()?;
    let attendees_raw = v["attendees"].as_array().cloned().unwrap_or_default();
    if attendees_raw.iter().any(|a| a["self"].as_bool() == Some(true) && a["responseStatus"] == "declined") {
        return None;
    }
    let people: Vec<&Value> = attendees_raw.iter().filter(|a| a["resource"].as_bool() != Some(true)).collect();
    let headcount = people.len();
    // You are in every meeting; the soil lists everyone else.
    let attendees: Vec<Person> = people
        .into_iter()
        .filter(|a| a["self"].as_bool() != Some(true))
        .map(|a| {
            let email = a["email"].as_str().map(str::to_string);
            let name = a["displayName"]
                .as_str()
                .map(str::to_string)
                .or_else(|| email.as_ref().map(|e| name_from_email(e)))
                .unwrap_or_default();
            Person { name, email, source: Some("calendar".into()) }
        })
        .collect();
    let title = v["summary"].as_str().unwrap_or("Untitled meeting").to_string();
    Some(CalendarEvent {
        id: v["id"].as_str()?.to_string(),
        is_one_on_one: is_one_on_one(&title, headcount),
        title,
        start: start.to_string(),
        end: end.to_string(),
        attendees,
        recurring_id: v["recurringEventId"].as_str().map(str::to_string),
        description: v["description"].as_str().map(|d| d.chars().take(2000).collect()),
        html_link: v["htmlLink"].as_str().map(str::to_string),
    })
}

pub fn is_one_on_one(title: &str, attendee_count: usize) -> bool {
    let t = title.to_lowercase();
    attendee_count == 2 || t.contains("1:1") || t.contains("1on1") || t.contains("1-on-1") || t.contains("one on one") || t.contains("<>")
}

/// "sarah.chen@acme.com" -> "Sarah Chen".
pub fn name_from_email(email: &str) -> String {
    let local = email.split('@').next().unwrap_or(email);
    crate::text::titleize(&local.replace(['.', '_'], "-"))
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn parses_events() {
        let v = json!({
            "id": "e1", "summary": "Sarah / Mike", "recurringEventId": "r1",
            "start": {"dateTime": "2026-12-17T15:00:00-05:00"}, "end": {"dateTime": "2026-12-17T15:30:00-05:00"},
            "attendees": [
                {"email": "sarah.chen@acme.com"},
                {"email": "mike@acme.com", "displayName": "Mike", "self": true},
                {"email": "room@resource.calendar.google.com", "resource": true}
            ]
        });
        let e = parse_event(&v).unwrap();
        assert!(e.is_one_on_one);
        assert_eq!(e.attendees.len(), 1, "you are left out of your own attendee list");
        assert_eq!(e.attendees[0].name, "Sarah Chen");
        assert!(parse_event(&json!({"id": "x", "start": {"date": "2026-12-17"}, "end": {"date": "2026-12-18"}})).is_none());
    }

    #[test]
    fn finds_the_current_meeting() {
        let ev = |id: &str, s: &str, e: &str| CalendarEvent { id: id.into(), start: s.into(), end: e.into(), ..Default::default() };
        let events = vec![
            ev("past", "2026-12-17T13:00:00Z", "2026-12-17T13:55:00Z"),
            ev("now", "2026-12-17T14:00:00Z", "2026-12-17T14:30:00Z"),
            ev("soon", "2026-12-17T14:35:00Z", "2026-12-17T15:00:00Z"),
        ];
        let at = |t: &str| DateTime::parse_from_rfc3339(t).unwrap().with_timezone(&Utc);
        assert_eq!(current_of(&events, at("2026-12-17T14:10:00Z")).unwrap().id, "now");
        assert_eq!(current_of(&events, at("2026-12-17T13:58:00Z")).unwrap().id, "now");
        assert!(current_of(&events, at("2026-12-17T18:00:00Z")).is_none());
    }
}
