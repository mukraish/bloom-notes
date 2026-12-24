//! An MCP server over stdio, so AI assistants (Claude and others) can search
//! and read your garden: `bloom-notes --mcp`. It reads the garden's files
//! into its own in-memory index, so it never interferes with the running app.
//! Everything stays on this Mac; the only write it can make is adding a new
//! note to Unsorted.

use crate::almanac::Almanac;
use crate::app::App;
use crate::index::Index;
use serde_json::{json, Value};
use std::io::{BufRead, Write};

const PROTOCOL: &str = "2025-06-18";

fn tools() -> Value {
    let s = |props: Value, required: &[&str]| json!({ "type": "object", "properties": props, "required": required });
    json!([
        { "name": "search_notes", "description": "Search the user's Bloom Notes garden. Words match text; filters can be mixed in: @name (mentions a person), #theme, in:bed, is:open (has open to-dos), is:high (high priority), is:thorn (has friction). Returns note ids, titles, beds and snippets.",
          "inputSchema": s(json!({ "query": { "type": "string" } }), &["query"]) },
        { "name": "read_note", "description": "Read one note in full (Markdown), by id from search_notes.",
          "inputSchema": s(json!({ "id": { "type": "string" } }), &["id"]) },
        { "name": "list_people", "description": "People in the garden (only those the user mentions or meets with), with their aliases and handles across Slack, Jira, email and GitHub.",
          "inputSchema": s(json!({ "query": { "type": "string", "description": "Optional name or handle to filter by" } }), &[]) },
        { "name": "notes_about_person", "description": "Every note that mentions a person (any of their names or handles), newest first, plus their open to-dos.",
          "inputSchema": s(json!({ "name": { "type": "string" } }), &["name"]) },
        { "name": "open_todos", "description": "Open to-dos across the garden, with due dates and the note they're in.",
          "inputSchema": s(json!({}), &[]) },
        { "name": "garden_overview", "description": "How the garden is organized (strategy, beds, themes) and what's pressing today: due promises, focus items, thorns (friction) and loose threads.",
          "inputSchema": s(json!({}), &[]) },
        { "name": "add_note", "description": "Add a new note to the user's Unsorted, for them to sort into the garden later. Markdown is fine. The only write this server can make.",
          "inputSchema": s(json!({ "text": { "type": "string" }, "title": { "type": "string" } }), &["text"]) }
    ])
}

fn call(app: &App, name: &str, args: &Value) -> crate::error::Result<String> {
    let arg = |k: &str| args.get(k).and_then(Value::as_str).unwrap_or("").to_string();
    // An assistant is usually an online AI: it gets what an online Gardener would.
    let one_on_ones = app.almanac().online_one_on_ones;
    let ok = |id: &str| app.load(id).is_ok_and(|s| App::may_go_out(&s, one_on_ones));
    Ok(match name {
        "search_notes" => {
            let hits: Vec<_> = app.search(&arg("query"))?.into_iter().filter(|h| ok(&h.id)).collect();
            if hits.is_empty() {
                "No notes found.".into()
            } else {
                hits.iter()
                    .map(|h| format!("- {} (id: {}{})\n  {}", if h.title.is_empty() { "Untitled" } else { &h.title }, h.id, h.bed.as_deref().map(|b| format!(", bed: {b}")).unwrap_or_default(), h.snippet.replace("<b>", "").replace("</b>", "")))
                    .collect::<Vec<_>>()
                    .join("\n")
            }
        }
        "read_note" => {
            let s = app.load(&arg("id"))?;
            if !App::may_go_out(&s, one_on_ones) {
                crate::bail!("That note is private on this Mac.");
            }
            let said = crate::connections::Connections::load(&app.almanac().garden_root());
            let links: Vec<String> = said
                .connection
                .iter()
                .filter(|c| !c.hidden && (c.a == s.id || c.b == s.id))
                .filter_map(|c| {
                    let other = app.load(if c.a == s.id { &c.b } else { &c.a }).ok().filter(|o| App::may_go_out(o, one_on_ones))?;
                    let kind = if c.kind.is_empty() { "connected to".to_string() } else if c.a == s.id { c.kind.clone() } else { format!("({}) ←", c.kind) };
                    Some(format!("- {kind} “{}” (id: {}){}", other.title, other.id, if c.why.is_empty() { String::new() } else { format!(": {}", c.why) }))
                })
                .collect();
            let connected = if links.is_empty() { String::new() } else { format!("\n\n---\nConnections the user noted:\n{}", links.join("\n")) };
            format!(
                "# {}\nbed: {}\nupdated: {}\nthemes: {}\n\n{}",
                if s.title.is_empty() { "Untitled" } else { &s.title },
                s.plot.as_ref().zip(s.bed.as_ref()).map(|(p, b)| format!("{p}/{b}")).unwrap_or_else(|| "seedbed".into()),
                s.updated,
                s.markers.iter().cloned().chain(crate::text::themes(&s.body)).collect::<Vec<_>>().join(", "),
                s.body
            ) + &connected
        }
        "list_people" => {
            let people = app.find_farmers(&arg("query"))?;
            people
                .iter()
                .map(|p| {
                    let f = &p.farmer;
                    let handles = f.handles.iter().map(|(k, v)| format!("{k}: {v}")).collect::<Vec<_>>().join(", ");
                    format!("- {} ({} {}){}{}{}", f.name, p.notes, if p.notes == 1 { "note" } else { "notes" }, f.role.as_ref().map(|r| format!(", {r}")).unwrap_or_default(), if f.aliases.is_empty() { String::new() } else { format!("; aka {}", f.aliases.join(", ")) }, if handles.is_empty() { String::new() } else { format!("; {handles}") })
                })
                .collect::<Vec<_>>()
                .join("\n")
        }
        "notes_about_person" => {
            let found = app.find_farmers(&arg("name"))?;
            let Some(f) = found.first() else { return Ok("No one by that name in the garden.".into()) };
            let page = app.farmer(&f.farmer.id)?;
            let notes = page.seeds.iter().filter(|s| ok(&s.id)).map(|s| format!("- {} (id: {}, updated {})", if s.title.is_empty() { "Untitled" } else { &s.title }, s.id, &s.updated[..10.min(s.updated.len())])).collect::<Vec<_>>().join("\n");
            let todos = page.todos.iter().filter(|t| ok(&t.seed_id)).map(|t| format!("- [ ] {}{} (in {})", t.text, t.due.as_ref().map(|d| format!(" due {d}")).unwrap_or_default(), t.seed_title)).collect::<Vec<_>>().join("\n");
            format!("{}\n\nNotes:\n{notes}\n\nOpen to-dos:\n{}", f.farmer.name, if todos.is_empty() { "(none)".into() } else { todos })
        }
        "open_todos" => app
            .sprouts(false, None)?
            .iter()
            .filter(|t| ok(&t.seed_id))
            .take(100)
            .map(|t| format!("- [ ] {}{} (in {})", t.text, t.due.as_ref().map(|d| format!(" due {d}")).unwrap_or_default(), t.seed_title))
            .collect::<Vec<_>>()
            .join("\n"),
        "garden_overview" => {
            let a = app.almanac();
            let tree = app.tree()?;
            let beds = tree.plots.iter().flat_map(|p| p.beds.iter().map(move |b| format!("- {} / {} ({} notes)", p.title, b.title, b.seeds.len()))).collect::<Vec<_>>().join("\n");
            let today = app.today()?;
            let themes = app.themes()?.iter().take(15).map(|t| format!("#{} ({})", t.slug, t.count)).collect::<Vec<_>>().join(", ");
            format!(
                "Strategy: {}\nSeedbed (unsorted): {}\n\nBeds:\n{beds}\n\nThemes: {themes}\n\nDue soon:\n{}\n\nFocus today:\n{}\n\nThorns:\n{}\n\nLoose threads:\n{}",
                a.strategy.guide().name,
                tree.seedbed.len(),
                today.due.iter().filter(|d| ok(&d.seed_id)).map(|d| format!("- {} (due {}, in {})", d.text, d.due.clone().unwrap_or_default(), d.seed_title)).collect::<Vec<_>>().join("\n"),
                today.focus.iter().filter(|f| ok(&f.seed.id)).map(|f| format!("- {}: {}", f.seed.title, f.why.join(", "))).collect::<Vec<_>>().join("\n"),
                today.thorns.iter().filter(|t| ok(&t.seed_id)).map(|t| format!("- {} ({})", t.text, t.category.clone().unwrap_or_default())).collect::<Vec<_>>().join("\n"),
                today.threads.iter().filter(|t| ok(&t.seed_id)).map(|t| format!("- {} (in {})", t.text, t.seed_title)).collect::<Vec<_>>().join("\n"),
            )
        }
        "add_note" => {
            let text = arg("text");
            if text.trim().is_empty() {
                crate::bail!("Nothing to add.");
            }
            let s = app.unsorted_note(arg("title").trim(), &text)?;
            app.emit("garden-changed");
            format!("Added a note to Unsorted ({}).", s.id)
        }
        _ => crate::bail!("Unknown tool {name}"),
    })
}

/// Handles one JSON-RPC message; None for notifications.
pub fn handle(app: &App, msg: &Value) -> Option<Value> {
    let id = msg.get("id").cloned()?;
    let method = msg.get("method").and_then(Value::as_str).unwrap_or("");
    let result = match method {
        "initialize" => {
            let version = msg.pointer("/params/protocolVersion").and_then(Value::as_str).unwrap_or(PROTOCOL);
            Ok(json!({
                "protocolVersion": version,
                "capabilities": { "tools": {} },
                "serverInfo": { "name": "bloom-notes", "version": env!("CARGO_PKG_VERSION") },
                "instructions": "Bloom Notes is the user's local note garden. Search before answering questions about their work, people or plans; read notes for detail. Notes are called seeds; beds are subjects."
            }))
        }
        "ping" => Ok(json!({})),
        "tools/list" => Ok(json!({ "tools": tools() })),
        "tools/call" => {
            let name = msg.pointer("/params/name").and_then(Value::as_str).unwrap_or("");
            let args = msg.pointer("/params/arguments").cloned().unwrap_or(json!({}));
            Ok(match call(app, name, &args) {
                Ok(text) => json!({ "content": [{ "type": "text", "text": text }], "isError": false }),
                Err(e) => json!({ "content": [{ "type": "text", "text": e.to_string() }], "isError": true }),
            })
        }
        _ => Err(json!({ "code": -32601, "message": format!("Method not found: {method}") })),
    };
    Some(match result {
        Ok(r) => json!({ "jsonrpc": "2.0", "id": id, "result": r }),
        Err(e) => json!({ "jsonrpc": "2.0", "id": id, "error": e }),
    })
}

/// Runs the server until stdin closes.
pub fn run_stdio() -> crate::error::Result<()> {
    let almanac = Almanac::load().unwrap_or_default();
    let app = App::new(almanac, Index::in_memory()?)?;
    let stdin = std::io::stdin();
    let mut out = std::io::stdout().lock();
    for line in stdin.lock().lines() {
        let line = line?;
        if line.trim().is_empty() {
            continue;
        }
        let reply = match serde_json::from_str::<Value>(&line) {
            Ok(msg) => handle(&app, &msg),
            Err(e) => Some(json!({ "jsonrpc": "2.0", "id": null, "error": { "code": -32700, "message": e.to_string() } })),
        };
        if let Some(r) = reply {
            writeln!(out, "{r}")?;
            out.flush()?;
        }
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn answers_assistants_over_mcp() {
        let dir = tempfile::tempdir().unwrap();
        let app = App::new(Almanac { garden_path: dir.path().join("g").to_string_lossy().into(), ..Default::default() }, Index::in_memory().unwrap()).unwrap();
        let s = app.create(false, None, None).await.unwrap();
        app.save_from_ui(crate::model::Seed { body: "token svc migration w/ [@Sam Lee](person:sam@x.com)\n- [ ] draft cutover plan w/ @Sam Lee".into(), ..s.clone() }).unwrap();

        let init = handle(&app, &json!({"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26"}})).unwrap();
        assert_eq!(init["result"]["protocolVersion"], "2025-03-26");
        assert!(handle(&app, &json!({"jsonrpc":"2.0","method":"notifications/initialized"})).is_none());
        let list = handle(&app, &json!({"jsonrpc":"2.0","id":2,"method":"tools/list"})).unwrap();
        assert_eq!(list["result"]["tools"].as_array().unwrap().len(), 7);

        let text = |r: Value| r["result"]["content"][0]["text"].as_str().unwrap().to_string();
        let found = text(handle(&app, &json!({"jsonrpc":"2.0","id":3,"method":"tools/call","params":{"name":"search_notes","arguments":{"query":"@sam is:open"}}})).unwrap());
        assert!(found.contains(&s.id), "{found}");
        let about = text(handle(&app, &json!({"jsonrpc":"2.0","id":4,"method":"tools/call","params":{"name":"notes_about_person","arguments":{"name":"Sam"}}})).unwrap());
        assert!(about.contains("draft cutover plan"), "{about}");
        let added = text(handle(&app, &json!({"jsonrpc":"2.0","id":5,"method":"tools/call","params":{"name":"add_note","arguments":{"text":"idea from Claude"}}})).unwrap());
        let id = added.split('(').nth(1).unwrap().trim_end_matches(").");
        let note = app.load(id).unwrap();
        assert_eq!((note.body.as_str(), note.bed.as_deref()), ("idea from Claude\n", None), "{added}");
        // A private note and a 1:1 stay on this Mac.
        let p = app.create(false, None, None).await.unwrap();
        app.save_from_ui(crate::model::Seed { body: "svc migration: Sam is on a performance plan".into(), private: true, ..p.clone() }).unwrap();
        let found = text(handle(&app, &json!({"jsonrpc":"2.0","id":7,"method":"tools/call","params":{"name":"search_notes","arguments":{"query":"migration"}}})).unwrap());
        assert!(found.contains(&s.id) && !found.contains(&p.id), "{found}");
        let read = handle(&app, &json!({"jsonrpc":"2.0","id":8,"method":"tools/call","params":{"name":"read_note","arguments":{"id":p.id}}})).unwrap();
        assert_eq!(read["result"]["isError"], true);
        let bad = handle(&app, &json!({"jsonrpc":"2.0","id":6,"method":"tools/call","params":{"name":"read_note","arguments":{"id":"nope"}}})).unwrap();
        assert_eq!(bad["result"]["isError"], true);
    }
}
