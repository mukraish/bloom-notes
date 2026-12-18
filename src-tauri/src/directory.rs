//! 🏢 Who's who: where people sit in the organization, and who to ask about
//! something. Details come from you, or from a directory you import: Slack,
//! Google Workspace, or anything pasted (a spreadsheet, an HR export, an
//! email signature). An import shows what it would change and waits for you.

use crate::app::App;
use crate::error::{Error, Result};
use crate::farmers::{norm, Farmer};
use crate::quality::words;
use serde::{Deserialize, Serialize};
use serde_json::Value;
use std::collections::HashMap;

/// One person as a directory describes them. Empty means it didn't say.
#[derive(Debug, Clone, Default, Serialize, Deserialize, PartialEq)]
#[serde(default)]
pub struct Entry {
    pub name: String,
    pub email: String,
    pub title: String,
    pub company: String,
    pub department: String,
    pub manager: String,
    pub duties: String,
    pub products: Vec<String>,
    pub location: String,
    /// Their Slack handle.
    pub slack: String,
    /// The farmer this is, if you know them already.
    pub farmer: Option<String>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Change {
    pub field: &'static str,
    pub from: String,
    pub to: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Row {
    pub entry: Entry,
    /// The name you know them by.
    pub known_as: Option<String>,
    pub changes: Vec<Change>,
}

fn list(s: &str) -> Vec<String> {
    s.split([',', ';', '|']).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()
}

/// What an entry would change. Blank fields never erase yours.
fn changes(f: &Farmer, e: &Entry) -> Vec<Change> {
    let some = |o: &Option<String>| o.clone().unwrap_or_default();
    let handle = |k: &str| f.handles.get(k).cloned().unwrap_or_default();
    [
        ("Job title", some(&f.role), e.title.clone()),
        ("Department", some(&f.department), e.department.clone()),
        ("Manager", some(&f.manager), e.manager.clone()),
        ("Duties", some(&f.duties), e.duties.clone()),
        ("Works on", f.products.join(", "), e.products.join(", ")),
        ("Company", some(&f.company), e.company.clone()),
        ("Location", some(&f.location), e.location.clone()),
        ("Email", handle("email"), e.email.clone()),
        ("Slack", handle("slack"), e.slack.clone()),
    ]
    .into_iter()
    .filter(|(_, from, to)| !to.trim().is_empty() && from.trim().to_lowercase() != to.trim().to_lowercase())
    .map(|(field, from, to)| Change { field, from, to })
    .collect()
}

/// Matches entries to the people you know, and says what would change.
/// People you know come first.
fn preview(app: &App, entries: Vec<Entry>) -> Vec<Row> {
    let r = app.roster();
    let mut seen = std::collections::HashSet::new();
    let mut rows: Vec<Row> = entries
        .into_iter()
        .filter(|e| !e.name.trim().is_empty() && seen.insert((norm(&e.name), e.email.to_lowercase())))
        .map(|mut e| {
            let hit = r.resolve(&e.name, Some(e.email.as_str()).filter(|x| !x.is_empty())).map(|i| &r.farmers[i]);
            // The same name with a different email is someone else.
            let hit = hit.filter(|f| e.email.is_empty() || f.handles.get("email").is_none_or(|x| x.eq_ignore_ascii_case(&e.email)));
            e.farmer = hit.map(|f| f.id.clone());
            let changes = changes(hit.unwrap_or(&Farmer::default()), &e);
            Row { known_as: hit.map(|f| f.name.clone()), changes, entry: e }
        })
        .filter(|row| row.known_as.is_none() || !row.changes.is_empty())
        .collect();
    rows.sort_by(|a, b| a.known_as.is_none().cmp(&b.known_as.is_none()).then_with(|| a.entry.name.to_lowercase().cmp(&b.entry.name.to_lowercase())));
    rows
}

/// Takes in the entries you picked. Returns how many people changed.
pub fn apply(app: &App, entries: Vec<Entry>) -> Result<usize> {
    let mut r = app.roster();
    // Keep the file as it was, in case the directory was wrong.
    let file = app.garden.lock().unwrap_or_else(|p| p.into_inner()).root.join(crate::farmers::FILE);
    if file.exists() {
        let to = crate::almanac::data_dir().join("backups");
        std::fs::create_dir_all(&to)?;
        std::fs::copy(&file, to.join(format!("farmers-before-import-{}.toml", chrono::Local::now().format("%Y%m%d-%H%M%S"))))?;
    }
    let n = entries.len();
    for e in entries {
        let i = match e.farmer.as_deref().and_then(|id| r.farmers.iter().position(|f| f.id == id)) {
            Some(i) => i,
            None => {
                let base = crate::text::slugify(&e.name);
                let mut id = base.clone();
                let mut k = 2;
                while r.farmers.iter().any(|f| f.id == id) {
                    id = format!("{base}-{k}");
                    k += 1;
                }
                r.ignored.retain(|x| *x != norm(&e.name));
                r.farmers.push(Farmer { id, name: e.name.trim().to_string(), pinned: true, ..Default::default() });
                r.farmers.len() - 1
            }
        };
        let f = &mut r.farmers[i];
        let set = |to: &mut Option<String>, v: &str| {
            if !v.trim().is_empty() {
                *to = Some(v.trim().to_string());
            }
        };
        set(&mut f.role, &e.title);
        set(&mut f.company, &e.company);
        set(&mut f.department, &e.department);
        set(&mut f.manager, &e.manager);
        set(&mut f.duties, &e.duties);
        set(&mut f.location, &e.location);
        if !e.products.is_empty() {
            f.products = e.products;
        }
        for (k, v) in [("email", e.email), ("slack", e.slack)] {
            if !v.trim().is_empty() {
                f.handles.insert(k.into(), v.trim().to_string());
            }
        }
    }
    app.save_roster(&r)?;
    app.emit("garden-changed");
    Ok(n)
}

// ------------------------------------------------------------------ pasted

/// Rows of a table: commas, semicolons or tabs, with quotes.
fn table(text: &str) -> Vec<Vec<String>> {
    let first = text.lines().next().unwrap_or("");
    let sep = ['\t', ';', ','].into_iter().max_by_key(|c| first.matches(*c).count()).unwrap_or(',');
    let (mut rows, mut row, mut cell, mut quoted) = (vec![], vec![], String::new(), false);
    let mut it = text.chars().peekable();
    while let Some(c) = it.next() {
        match c {
            '"' if quoted && it.peek() == Some(&'"') => {
                cell.push('"');
                it.next();
            }
            '"' if quoted || cell.trim().is_empty() => quoted = !quoted,
            c if c == sep && !quoted => row.push(std::mem::take(&mut cell).trim().to_string()),
            '\r' if !quoted => {}
            '\n' if !quoted => {
                row.push(std::mem::take(&mut cell).trim().to_string());
                rows.push(std::mem::take(&mut row));
            }
            c => cell.push(c),
        }
    }
    row.push(cell.trim().to_string());
    rows.push(row);
    rows.retain(|r| r.iter().any(|c| !c.is_empty()));
    rows
}

/// What a column holds, by its heading.
fn column(h: &str) -> Option<&'static str> {
    let h = h.to_lowercase().replace(['_', '-', '/', '['], " ").replace([']', '*'], "");
    let h = h.split_whitespace().collect::<Vec<_>>().join(" ");
    let has = |xs: &[&str]| xs.iter().any(|x| h.contains(x));
    Some(match h.as_str() {
        "first name" | "given name" | "firstname" | "first" => "first",
        "last name" | "family name" | "surname" | "lastname" | "last" => "last",
        "company" | "organization" | "organisation" | "employer" | "company name" => "company",
        "handle" | "username" | "slack" | "slack handle" | "display name" => "slack",
        _ if has(&["email id", "manager email", "manager id", "supervisor email", "status", "phone", "secondary", "recovery"]) => return None,
        _ if has(&["manager", "supervisor", "reports to", "reporting to"]) => "manager",
        _ if has(&["email", "e mail"]) => "email",
        _ if has(&["title", "position", "role"]) => "title",
        _ if has(&["department", "team", "division", "org unit", "business unit", "group", "cost center"]) => "department",
        _ if has(&["product", "feature", "system", "works on", "owns"]) => "products",
        _ if has(&["duties", "responsib", "description", "what i do", "about"]) => "duties",
        _ if has(&["location", "office", "city", "time zone", "timezone"]) => "location",
        _ if has(&["name", "employee", "person", "member"]) => "name",
        _ => return None,
    })
}

/// Reads a table with headings; `None` if it isn't one.
fn from_table(text: &str) -> Option<Vec<Entry>> {
    let rows = table(text.trim().trim_start_matches('\u{feff}'));
    let cols: Vec<Option<&str>> = rows.first()?.iter().map(|h| column(h)).collect();
    let known = cols.iter().flatten().count();
    let named = cols.contains(&Some("name")) || cols.contains(&Some("first")) || cols.contains(&Some("email"));
    if rows.len() < 2 || known < 2 || !named {
        return None;
    }
    Some(
        rows[1..]
            .iter()
            .map(|r| {
                let get = |k: &str| cols.iter().position(|c| *c == Some(k)).and_then(|i| r.get(i)).cloned().unwrap_or_default();
                let email = get("email");
                let full = get("name");
                let full = if full.is_empty() { format!("{} {}", get("first"), get("last")).trim().to_string() } else { full };
                Entry {
                    name: tidy_name(if full.is_empty() { email.split('@').next().unwrap_or("") } else { &full }),
                    title: get("title"),
                    company: get("company"),
                    department: get("department"),
                    manager: tidy_name(&get("manager")),
                    duties: get("duties"),
                    products: list(&get("products")),
                    location: get("location"),
                    slack: get("slack"),
                    email,
                    farmer: None,
                }
            })
            .collect(),
    )
}

/// "Lee, Sam" → "Sam Lee"; "sam.lee" → "Sam Lee".
fn tidy_name(s: &str) -> String {
    let s = s.trim();
    if s.contains('@') {
        return crate::farmers::display_name(s.split('@').next().unwrap_or(s));
    }
    match s.split_once(',') {
        Some((last, first)) if !first.trim().is_empty() && !first.contains(',') && last.split_whitespace().count() <= 2 => format!("{} {}", first.trim(), last.trim()),
        _ => crate::farmers::display_name(s),
    }
}

pub async fn pasted(app: &App, text: &str) -> Result<Vec<Row>> {
    if text.trim().is_empty() {
        crate::bail!("Paste something first.");
    }
    if let Some(e) = from_table(text) {
        return Ok(preview(app, e));
    }
    // Not a table: a signature, an intro, an org chart in words.
    if !crate::gardener::check(app).await.ok {
        crate::bail!("That isn't a table with headings, and reading anything else needs the Gardener, which is offline.");
    }
    let text: String = text.chars().take(12000).collect();
    let f = serde_json::json!({ "type": "string" });
    let schema = serde_json::json!({ "type": "object", "required": ["people"], "properties": { "people": { "type": "array", "items": { "type": "object",
        "required": ["name", "email", "title", "company", "department", "manager", "duties", "products", "location"],
        "properties": { "name": f, "email": f, "title": f, "company": f, "department": f, "manager": f, "duties": f, "products": { "type": "array", "items": f }, "location": f } } } } });
    let prompt = format!("<<<\n{text}\n>>>\n\nList each person described here with what it says about them: job title, company, department or team, manager (who they report to), duties, the products, features or systems they work on, and location. Copy the words used. Leave a field empty when it isn't stated; never guess.");
    let a = app.almanac();
    let v = crate::gardener::ollama(app).chat_json(a.model(crate::almanac::Task::Writing), "You read signatures, introductions and org charts. You only report what is written.", &prompt, schema).await?;
    let low = text.to_lowercase();
    let there = |s: String| if s.split_whitespace().next().is_some_and(|w| low.contains(&w.trim_matches(',').to_lowercase())) { s } else { String::new() };
    let entries = v["people"]
        .as_array()
        .into_iter()
        .flatten()
        .map(|p| {
            let get = |k: &str| there(p[k].as_str().unwrap_or("").trim().to_string());
            Entry {
                name: get("name"),
                email: get("email"),
                title: get("title"),
                company: get("company"),
                department: get("department"),
                manager: get("manager"),
                duties: get("duties"),
                products: p["products"].as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(|s| there(s.trim().into())).filter(|s| !s.is_empty()).collect(),
                location: get("location"),
                ..Default::default()
            }
        })
        .collect();
    Ok(preview(app, entries))
}

// ------------------------------------------------------------------ Slack

async fn slack(http: &reqwest::Client, method: &str, query: &[(&str, &str)]) -> Result<Value> {
    let token = crate::secrets::get("slack_token").ok_or_else(|| Error::msg("Add your Slack token first."))?;
    for _ in 0..3 {
        let resp = http.get(format!("https://slack.com/api/{method}")).query(query).bearer_auth(&token).send().await?;
        if resp.status().as_u16() == 429 {
            let wait = resp.headers().get("retry-after").and_then(|h| h.to_str().ok()).and_then(|s| s.parse().ok()).unwrap_or(5u64);
            tokio::time::sleep(std::time::Duration::from_secs(wait.min(60))).await;
            continue;
        }
        let v: Value = resp.json().await?;
        if v["ok"] != true {
            crate::bail!(
                "Slack said no: {}",
                match v["error"].as_str().unwrap_or("unknown") {
                    "invalid_auth" | "not_authed" | "token_revoked" | "account_inactive" => "it doesn't accept that token.".to_string(),
                    "missing_scope" => format!("the token is missing the permission {}.", v["needed"].as_str().unwrap_or("users:read")),
                    e => e.replace('_', " "),
                }
            );
        }
        return Ok(v);
    }
    crate::bail!("Slack is busy. Try again in a few minutes.")
}

/// People in `users.list`, with their Slack ids. No bots, guests' apps or people who left.
fn slack_people(members: &[Value]) -> Vec<(String, Entry)> {
    let text = |v: &Value| v.as_str().unwrap_or("").trim().to_string();
    members
        .iter()
        .filter(|m| m["deleted"] != true && m["is_bot"] != true && m["id"] != "USLACKBOT")
        .map(|m| {
            let p = &m["profile"];
            let name = [&p["real_name"], &m["real_name"], &m["name"]].into_iter().map(text).find(|s| !s.is_empty()).unwrap_or_default();
            (text(&m["id"]), Entry { name, email: text(&p["email"]), title: text(&p["title"]), location: text(&m["tz_label"]), slack: format!("@{}", text(&m["name"])), ..Default::default() })
        })
        .collect()
}

/// Adds a profile's custom fields (Department, Manager…), by their labels.
fn slack_fields(e: &mut Entry, profile: &Value, labels: &HashMap<String, String>, names: &HashMap<String, String>) {
    for (id, f) in profile["fields"].as_object().into_iter().flatten() {
        let raw = f["value"].as_str().unwrap_or("").trim();
        // A field that points at a person holds their id.
        let v = names.get(raw).cloned().unwrap_or_else(|| raw.to_string());
        if v.is_empty() {
            continue;
        }
        match labels.get(id).and_then(|l| column(l)) {
            Some("manager") => e.manager = v,
            Some("department") => e.department = v,
            Some("duties") => e.duties = v,
            Some("products") => e.products = list(&v),
            Some("location") => e.location = v,
            Some("company") => e.company = v,
            Some("title") if e.title.is_empty() => e.title = v,
            _ => {}
        }
    }
}

pub async fn from_slack(app: &App) -> Result<Vec<Row>> {
    let (mut members, mut cursor) = (vec![], String::new());
    for _ in 0..100 {
        let mut q = vec![("limit", "200")];
        if !cursor.is_empty() {
            q.push(("cursor", &cursor));
        }
        let v = slack(&app.http, "users.list", &q).await?;
        members.extend(v["members"].as_array().cloned().unwrap_or_default());
        cursor = v["response_metadata"]["next_cursor"].as_str().unwrap_or("").to_string();
        if cursor.is_empty() {
            break;
        }
    }
    let mut people = slack_people(&members);
    // Department and manager are custom fields, read one person at a time: only
    // for people you know, and only if the token may.
    if let Ok(t) = slack(&app.http, "team.profile.get", &[]).await {
        let labels: HashMap<String, String> = t["profile"]["fields"].as_array().into_iter().flatten().filter_map(|f| Some((f["id"].as_str()?.to_string(), f["label"].as_str()?.to_string()))).collect();
        let names: HashMap<String, String> = people.iter().map(|(id, e)| (id.clone(), e.name.clone())).collect();
        let r = app.roster();
        for (id, e) in people.iter_mut().filter(|(_, e)| r.resolve(&e.name, Some(&e.email)).is_some()).take(150) {
            if let Ok(p) = slack(&app.http, "users.profile.get", &[("user", id)]).await {
                slack_fields(e, &p["profile"], &labels, &names);
            }
        }
    }
    Ok(preview(app, people.into_iter().map(|(_, e)| e).collect()))
}

// ------------------------------------------------------------------ Google

fn google_people(people: &[Value]) -> Vec<Entry> {
    // Managers are given by email: turn those into names.
    let first = |v: &Value, k: &str, f: &str| v[k][0][f].as_str().unwrap_or("").trim().to_string();
    let names: HashMap<String, String> = people.iter().map(|p| (first(p, "emailAddresses", "value").to_lowercase(), first(p, "names", "displayName"))).collect();
    people
        .iter()
        .map(|p| {
            let boss = p["relations"].as_array().into_iter().flatten().find(|r| r["type"] == "manager").and_then(|r| r["person"].as_str()).unwrap_or("").trim();
            Entry {
                name: first(p, "names", "displayName"),
                email: first(p, "emailAddresses", "value"),
                title: first(p, "organizations", "title"),
                company: first(p, "organizations", "name"),
                department: first(p, "organizations", "department"),
                duties: first(p, "organizations", "jobDescription"),
                location: first(p, "locations", "value"),
                manager: names.get(&boss.to_lowercase()).cloned().unwrap_or_else(|| tidy_name(boss)),
                ..Default::default()
            }
        })
        .collect()
}

pub async fn from_google(app: &App) -> Result<Vec<Row>> {
    let people = crate::roots::google::directory(&app.http, &app.almanac().google_client_id).await?;
    Ok(preview(app, google_people(&people)))
}

// ------------------------------------------------------------------ who to ask

#[derive(Debug, Clone, Serialize)]
pub struct Asked {
    pub farmer: Farmer,
    pub why: Vec<String>,
    #[serde(skip)]
    score: f32,
}

/// Who to ask about something: what they own and do first, then who comes up
/// in your notes about it.
pub fn who_to_ask(app: &App, question: &str) -> Vec<Asked> {
    const ASKING: &[&str] = &["who", "ask", "know", "about", "should", "does", "what", "can", "help", "person", "people", "responsible", "own", "work", "team", "which", "where", "when", "how", "why"];
    let skip: std::collections::HashSet<String> = ASKING.iter().flat_map(|w| words(w)).collect();
    let q: std::collections::HashSet<String> = words(question).into_iter().filter(|w| !skip.contains(w)).collect();
    if q.is_empty() {
        return vec![];
    }
    let r = app.roster();
    let seeds = app.live_seeds();
    let place = crate::farmers::who_is_where(&r, &seeds);
    let topical: std::collections::HashSet<&str> = seeds.iter().filter(|s| q.is_subset(&words(&format!("{} {}", s.title, s.body)))).map(|s| s.id.as_str()).collect();
    let mut out: Vec<Asked> = vec![];
    for f in &r.farmers {
        let (mut score, mut why) = (0.0, vec![]);
        let mut say = |label: &str, text: &str, weight: f32| {
            let hit = q.intersection(&words(text)).count() as f32 / q.len() as f32;
            if hit > 0.0 {
                score += weight * hit;
                why.push(format!("{label}: {text}"));
            }
        };
        say("Ask them about", &f.ask_about.join(", "), 5.0);
        say("Works on", &f.products.join(", "), 5.0);
        say("Duties", f.duties.as_deref().unwrap_or(""), 4.0);
        say("Department", f.department.as_deref().unwrap_or(""), 2.5);
        say("Job title", f.role.as_deref().unwrap_or(""), 2.5);
        let mine: Vec<&String> = place.iter().filter(|(_, who)| who.iter().any(|(id, _)| *id == f.id)).map(|(id, _)| id).collect();
        let on_it = mine.iter().filter(|id| topical.contains(id.as_str())).count();
        // Someone in every note is in these too: what counts is how much of theirs is about it.
        if on_it >= 2 || (on_it == 1 && mine.len() <= 3) {
            score += 2.0 * on_it as f32 / mine.len() as f32 + (on_it as f32).ln_1p() * 0.5;
            why.push(format!("Comes up in {on_it} of your notes about it"));
        }
        if score > 0.0 {
            out.push(Asked { farmer: f.clone(), why, score });
        }
    }
    out.sort_by(|a, b| b.score.total_cmp(&a.score).then_with(|| a.farmer.name.cmp(&b.farmer.name)));
    out.truncate(6);
    out
}

/// The same, as lines for the Gardener to answer from.
pub fn for_question(app: &App, question: &str) -> String {
    who_to_ask(app, question)
        .iter()
        .map(|a| {
            let f = &a.farmer;
            let about = [f.role.clone(), f.department.clone(), f.manager.as_ref().map(|m| format!("reports to {m}"))].into_iter().flatten().collect::<Vec<_>>().join(", ");
            format!("- {}{}. {}\n", f.name, if about.is_empty() { String::new() } else { format!(" ({about})") }, a.why.join("; "))
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn reads_an_hr_export() {
        let csv = "First Name,Last Name,Work Email,Job Title,Department,Manager Name,Manager Email,Products\nSam,Lee,sam@x.co,\"Engineer, Staff\",Platform,\"Chen, Maria\",maria@x.co,\"Billing; Ledger\"\n";
        let e = from_table(csv).unwrap().remove(0);
        assert_eq!((e.name.as_str(), e.title.as_str(), e.manager.as_str()), ("Sam Lee", "Engineer, Staff", "Maria Chen"));
        assert_eq!(e.products, ["Billing", "Ledger"]);
        let tabs = "Name\tTitle\tReports to\nRaj Malhotra\tManager\tDana Whitfield\n";
        assert_eq!(from_table(tabs).unwrap()[0].manager, "Dana Whitfield");
        assert!(from_table("Sam Lee\nStaff Engineer, Platform\nsam@x.co").is_none(), "a signature isn't a table");
    }

    #[test]
    fn reads_slack() {
        let members = serde_json::json!([
            { "id": "U1", "name": "slee", "tz_label": "Pacific", "profile": { "real_name": "Sam Lee", "email": "sam@x.co", "title": "Engineer" } },
            { "id": "U2", "name": "maria", "profile": { "real_name": "Maria Chen", "title": "Director" } },
            { "id": "U3", "name": "old", "deleted": true, "profile": { "real_name": "Gone" } },
            { "id": "U4", "name": "bot", "is_bot": true, "profile": { "real_name": "Bot" } }
        ]);
        let mut p = slack_people(members.as_array().unwrap());
        assert_eq!(p.len(), 2);
        let names = p.iter().map(|(i, e)| (i.clone(), e.name.clone())).collect();
        let labels = [("X1".to_string(), "Manager".to_string()), ("X2".to_string(), "Department".to_string())].into();
        slack_fields(&mut p[0].1, &serde_json::json!({ "fields": { "X1": { "value": "U2" }, "X2": { "value": "Platform" } } }), &labels, &names);
        assert_eq!((p[0].1.manager.as_str(), p[0].1.department.as_str(), p[0].1.slack.as_str()), ("Maria Chen", "Platform", "@slee"));
    }

    #[test]
    fn reads_google() {
        let p = serde_json::json!([
            { "names": [{ "displayName": "Sam Lee" }], "emailAddresses": [{ "value": "sam@x.co" }], "organizations": [{ "title": "Engineer", "department": "Platform" }], "relations": [{ "person": "maria@x.co", "type": "manager" }] },
            { "names": [{ "displayName": "Maria Chen" }], "emailAddresses": [{ "value": "maria@x.co" }] }
        ]);
        let e = google_people(p.as_array().unwrap());
        assert_eq!((e[0].manager.as_str(), e[0].department.as_str()), ("Maria Chen", "Platform"));
    }

    #[test]
    fn imports_never_erase_and_find_who_to_ask() {
        let dir = tempfile::tempdir().unwrap();
        let almanac = crate::almanac::Almanac { garden_path: dir.path().join("g").to_string_lossy().into(), ..Default::default() };
        let app = App::new(almanac, crate::index::Index::open(&dir.path().join("i.sqlite3")).unwrap()).unwrap();
        app.save_farmer(Farmer { name: "Sam Lee".into(), role: Some("Engineer".into()), duties: Some("On-call rota".into()), ..Default::default() }).unwrap();
        let rows = preview(&app, from_table("Name,Title,Department,Products\nSam Lee,,Platform,Kafka\nMaria Chen,Director,Finance,Budget\n").unwrap());
        assert_eq!(rows[0].known_as.as_deref(), Some("Sam Lee"));
        assert_eq!(rows[0].changes.iter().map(|c| c.field).collect::<Vec<_>>(), ["Department", "Works on"]);
        let mut r = app.roster();
        r.farmers[0].department = Some("Platform".into());
        r.farmers[0].products = vec!["Kafka ingestion".into()];
        app.save_roster(&r).unwrap();
        let who = who_to_ask(&app, "Who do I ask about Kafka?");
        assert_eq!(who[0].farmer.name, "Sam Lee");
        assert_eq!(who[0].farmer.duties.as_deref(), Some("On-call rota"));
        assert!(who_to_ask(&app, "who should I ask").is_empty());
    }
}
