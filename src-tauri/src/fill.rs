//! Filling in a template before it goes into a note: the template's blanks
//! become a short form, and the Gardener suggests answers from the meeting
//! the note is planted in and your recent notes in the same bed. You check
//! the suggestions and change what you like; nothing is written until you
//! choose to insert.

use crate::app::App;
use crate::error::Result;
use crate::gardener::{check, gardener_system, ollama};
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Blank {
    pub label: String,
    /// "line" (a value after the label) or "list" (bullets under a heading).
    pub kind: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct Suggestion {
    pub label: String,
    pub value: String,
}

/// What the Gardener can see when it fills in a note's template.
fn context(app: &App, id: &str) -> Result<String> {
    let seed = app.load(id)?;
    let mut out = String::new();
    if !seed.title.trim().is_empty() {
        out.push_str(&format!("The note is titled “{}”.\n", seed.title));
    }
    if let Some(e) = &seed.soil.event {
        let people: Vec<String> = e.attendees.iter().map(|p| p.name.clone()).filter(|n| !n.is_empty()).collect();
        out.push_str(&format!("It's for the meeting “{}” at {}, with {}.\n", e.title, &e.start[..16.min(e.start.len())], if people.is_empty() { "no one listed".into() } else { people.join(", ") }));
        if let Some(d) = e.description.as_deref().filter(|d| !d.trim().is_empty()) {
            out.push_str(&format!("Meeting description: {}\n", d.chars().take(800).collect::<String>()));
        }
    }
    if !seed.soil.jira.is_empty() {
        out.push_str(&format!("Tickets: {}\n", seed.soil.jira.join(", ")));
    }
    // The last notes in the same bed: last week's standup, the previous retro…
    if let Some(bed) = &seed.bed {
        let mut earlier: Vec<_> = app.seeds_in(bed).unwrap_or_default().into_iter().filter(|s| s.id != seed.id && !s.body.trim().is_empty()).collect();
        earlier.sort_by(|a, b| b.updated.cmp(&a.updated));
        for s in earlier.into_iter().take(2) {
            out.push_str(&format!("\nAn earlier note in the same bed, “{}” ({}):\n{}\n", s.title, &s.updated[..10.min(s.updated.len())], s.body.chars().take(1500).collect::<String>()));
        }
    }
    // Open to-dos, which standups and 1:1s usually start from.
    let open: Vec<String> = app.sprouts(false, None).unwrap_or_default().into_iter().take(12).map(|s| format!("- {} (in “{}”)", s.text, s.seed_title)).collect();
    if !open.is_empty() {
        out.push_str(&format!("\nMy open to-dos:\n{}\n", open.join("\n")));
    }
    Ok(out)
}

/// Suggested answers for a template's blanks. Blanks the Gardener can't
/// fill from what it sees come back empty rather than guessed.
pub async fn suggest(app: &App, id: &str, template: &str, blanks: &[Blank]) -> Result<Vec<Suggestion>> {
    if blanks.is_empty() {
        return Ok(vec![]);
    }
    if !check(app).await.ok {
        crate::bail!("Suggestions need the Gardener: set up the Gardener in Settings and try again.");
    }
    let labels: Vec<String> = blanks.iter().map(|b| b.label.clone()).collect();
    let schema = serde_json::json!({
        "type": "object",
        "properties": { "answers": { "type": "array", "items": { "type": "object", "properties": {
            "label": { "type": "string", "enum": labels },
            "value": { "type": "string" } }, "required": ["label", "value"] } } },
        "required": ["answers"]
    });
    let wanted = blanks
        .iter()
        .map(|b| format!("- {} ({})", b.label, if b.kind == "list" { "a few short bullet lines, one per line, without the leading dash" } else { "one short line" }))
        .collect::<Vec<_>>()
        .join("\n");
    // Nothing to go on (a first note): an empty form at once beats a wait for nothing.
    let known = context(app, id)?;
    if known.trim().is_empty() {
        return Ok(vec![]);
    }
    let prompt = format!(
        "Today is {}. I'm starting a note from this template:\n<<<\n{}\n>>>\n\nWhat I know:\n{}\n\n\
         Suggest an answer for each of these blanks, using only what's above:\n{wanted}\n\n\
         Leave a value empty (\"\") when the information above doesn't say. Never invent names, numbers or dates. \
         Dates as YYYY-MM-DD. People by their names as written above.",
        chrono::Local::now().format("%Y-%m-%d (%A)"),
        template.chars().take(3000).collect::<String>(),
        known
    );
    let a = app.almanac();
    let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), &gardener_system(a.persona), &prompt, schema).await?;
    Ok(v["answers"]
        .as_array()
        .map(|xs| {
            xs.iter()
                .filter_map(|x| Some(Suggestion { label: x["label"].as_str()?.to_string(), value: x["value"].as_str().unwrap_or("").trim().to_string() }))
                .filter(|s| !s.value.is_empty() && blanks.iter().any(|b| b.label == s.label))
                .collect()
        })
        .unwrap_or_default())
}
