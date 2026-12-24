//! **Tidy**: a note, read as a whole and written again
//! as organized notes. Related points come together under a heading wherever
//! they came up, repeats merge, what was said and later changed keeps its
//! final version (the earlier one noted), and what someone has to do becomes
//! a to-do. Nothing is replaced until you've seen it, and anything of yours it
//! lost (a person, a number, a link) is named. It keeps no log of what it did:
//! the notes are the point, and the review shows them side by side.

use crate::app::App;
use crate::error::Result;
use crate::gardener::{check, ollama};
use crate::recall::shield;
use serde::Serialize;
use std::collections::BTreeSet;
use std::sync::LazyLock;

#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct CleanedUp {
    /// What the notes are about as a whole, to name the note by; empty if it gave nothing usable.
    pub title: String,
    /// The organized notes, in Markdown.
    pub text: String,
    /// People, numbers, links and the like from your notes that aren't in the new version.
    pub missing: Vec<String>,
}

/// A question about the notes, with likely answers from around them.
#[derive(Debug, Clone, Serialize, PartialEq)]
pub struct Ask {
    /// The words in the notes it's about.
    pub quote: String,
    pub question: String,
    /// Likely answers, from the notes; you can also write your own.
    pub options: Vec<String>,
}

/// Your answer to one of the questions, for the next try.
#[derive(Debug, Clone, serde::Deserialize)]
pub struct Answer {
    pub quote: String,
    pub question: String,
    pub answer: String,
}

const SYSTEM: &str = "You turn messy notes, typed quickly as things came up, into clean, organized notes. \
    You keep every fact, you never invent one, and you write plainly.";

pub async fn clean_up(app: &App, md: &str, answers: &[Answer]) -> Result<CleanedUp> {
    if md.trim().is_empty() {
        return Ok(CleanedUp { title: String::new(), text: String::new(), missing: vec![] });
    }
    if !check(app).await.ok {
        crate::bail!("Tidy needs the Gardener: set up the Gardener in Settings and try again.");
    }
    let (organize, pick, kept) = tidy_prompts(md, answers);
    let organize_schema = serde_json::json!({
        "type": "object",
        "properties": { "title": { "type": "string" }, "text": { "type": "string" } },
        "required": ["title", "text"]
    });
    let item = serde_json::json!({ "type": "string" });
    let pick_schema = serde_json::json!({
        "type": "object",
        "properties": {
            "todos": { "type": "array", "items": { "type": "object", "properties": { "text": item, "owner": item, "due": item }, "required": ["text"] } },
            "decisions": { "type": "array", "items": item },
            "questions": { "type": "array", "items": item }
        },
        "required": ["todos", "decisions", "questions"]
    });
    let a = app.almanac();
    let model = a.model(crate::almanac::Task::Writing).to_string();
    let gardener = ollama(app);
    let (organized, picked) = tokio::join!(
        gardener.chat_json(&model, SYSTEM, &organize, organize_schema),
        gardener.chat_json(&model, SYSTEM, &pick, pick_schema)
    );
    // The to-dos and the rest are worth having even if the second answer failed.
    finish(md, &kept, &organized?, &picked.unwrap_or_default())
}

/// What's sent to the model for a tidy: the organizing and the picking out,
/// and the links and chips shielded from it.
fn tidy_prompts(md: &str, answers: &[Answer]) -> (String, String, Vec<String>) {
    let (shielded, kept) = shield(md);
    let answered: String = answers
        .iter()
        .filter(|a| !a.answer.trim().is_empty())
        .map(|a| format!("- Where the notes say \"{}\" ({}): {}\n", a.quote.trim(), a.question.trim(), a.answer.trim()))
        .collect();
    let shielded = if answered.is_empty() {
        shielded
    } else {
        format!("{shielded}\n>>>\nThe author answered these questions about the notes. Use the answers in what you write, in place of the unclear words:\n{answered}<<<")
    };
    let organize = format!(
        "These notes were typed quickly, in the order things came up. Write them again as one organized set of notes in Markdown.\n\
         - Group related points under short `## ` headings by subject, wherever in the notes each point came up. Use only `## ` headings: no `#` or `###`.\n\
         - Merge points that say the same thing into one.\n\
         - When something was said and later changed or corrected, keep only the final version and give the earlier one, as the notes \
         put it, in brackets after it: \"<final version> (earlier: <what the notes said first>)\". Only when the notes really changed something.\n\
         - Simplify. Write each point plainly, the way a careful colleague would write it up: short, clear wording, spelling fixed. \
         Fewer, clearer points are better than many fragments: where several bullets are really one idea (parts of one question, \
         steps on one scale, the same thing said a few ways), write them as one point.\n\
         - Keep every fact, name, @mention, number, date and opinion. Don't end bullets with a full stop unless the author did, and don't add \
         facts, advice, to-dos or a summary. Never combine two points into a new claim neither one made.\n\
         - Keep markers like ⟦3⟧ exactly as written, each one once, beside the words it belongs with.\n\
         - Use `- ` bullets, with sub-points indented by two spaces.\n\
         Write only the notes: no section or list of what you changed, merged or moved.\n\
         Also give `title`: 2 to 7 words for what the notes are about as a whole, with the people or project they concern \
         (\"Onboarding with @Matt: Blackboard data\"), never the name of one section such as To-dos or Open questions.\n<<<\n{shielded}\n>>>"
    );
    let pick = format!(
        "These notes were typed quickly, as things came up. List three things from them, in the notes' own words, each item one short line.\n\
         - todos: the next steps the notes leave someone with: what the author or a named person has to do, decide, find out or deliver. \
         Include ones the notes only imply: \"wants to hire for X\" is \"Hire someone to own X\", and \"the 2027 plan is due January 7th\" is \
         \"2027 plan (budget, people)\" due \"January 7th\". Someone's current job, situation, wish or opinion is not a to-do: \
         \"@Petr wants to move to Sr. Manager\" and \"@Thomas is desired here\" are not to-dos. Give the owner (an @name) only when the notes say \
         it's theirs, and the due date only when the notes give one.\n\
         - decisions: only what the notes say was decided or agreed. Facts, plans and wishes aren't decisions. Usually there are few or none.\n\
         - questions: questions asked in the notes that nobody answered.\n\
         Write each to-do and question so it makes sense on its own, away from the notes: say who \"they\", \"he\" or \"it\" are when the \
         notes around it make that clear (\"Can they work from home?\" right after \"Closing the Czech office\" is \"Can the Czech office staff \
         work from home?\"). When the notes don't make it clear, keep the words.\n\
         Keep markers like ⟦3⟧ exactly as written.\n<<<\n{shielded}\n>>>"
    );
    (organize, pick, kept)
}

/// The models' answers made safe to show: sections written out, made-up
/// owners and earlier versions taken out, lost people and numbers named.
/// Its questions were all asked before it started: the review asks none.
fn finish(md: &str, kept: &[String], organized: &serde_json::Value, picked: &serde_json::Value) -> Result<CleanedUp> {
    let body = organized["text"].as_str().unwrap_or("").trim().to_string();
    if body.is_empty() {
        crate::bail!("The Gardener didn't send anything back. Try again, or a different model in Settings.");
    }
    let (lists, _) = sections(picked, md);
    let (body, _) = founded(&body, md);
    let (text, mut missing) = restore(&format!("{lists}{body}"), kept);
    let text = tidy_up(md, &text);
    missing.extend(lost(md, &text));
    let title = crate::gardener::parse_title(organized).unwrap_or_default();
    Ok(CleanedUp { title, text, missing })
}

static ACTION: LazyLock<regex::Regex> = LazyLock::new(|| {
    regex::Regex::new(r"(?i)^(todo|to do|need to|needs to|have to|ask|ping|send|follow up|find out|figure out|schedule|book|email|call|review|draft|hire|check|confirm|decide|get to know|reach out|set up|share|write up)\b").unwrap()
});

/// The words that carry meaning: four letters or more.
fn words(s: &str) -> Vec<String> {
    s.split(|c: char| !c.is_alphanumeric() && c != '@').filter(|w| w.len() >= 4).map(str::to_lowercase).collect()
}

/// How many meaningful words two lines share.
fn overlap(a: &str, b: &str) -> usize {
    let b = words(b);
    words(a).iter().filter(|w| b.contains(w)).count()
}

/// The lines of the notes a to-do was made from.
fn source_lines<'a>(md: &'a str, todo: &str) -> Vec<&'a str> {
    let need = 2.min(words(todo).len()).max(1);
    md.lines().filter(|l| overlap(todo, l) >= need).collect()
}

/// Headings at one level, and "(earlier: …)" only where the notes really
/// said it: a model will otherwise make up what something used to be.
fn founded(body: &str, md: &str) -> (String, Vec<String>) {
    static EARLIER: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\s*\((?i:earlier|previously|was)[:\s]+([^)]*)\)").unwrap());
    let mut dropped = vec![];
    let lines: Vec<String> = body
        .lines()
        .map(|l| {
            let l = if l.starts_with('#') && l.trim_start_matches('#').starts_with(' ') { format!("## {}", l.trim_start_matches('#').trim()) } else { l.to_string() };
            EARLIER
                .replace_all(&l, |c: &regex::Captures| {
                    let said = words(&c[1]);
                    let notes = words(md);
                    if !said.is_empty() && said.iter().all(|w| notes.contains(w)) || said.is_empty() && md.to_lowercase().contains(&c[1].trim().to_lowercase()) {
                        c[0].to_string()
                    } else {
                        dropped.push(format!("Took out \"{}\": the notes never said it.", c[0].trim()));
                        String::new()
                    }
                })
                .into_owned()
        })
        .collect();
    (lines.join("\n"), dropped)
}

/// The questions to ask before tidying: wherever a reader couldn't tell who
/// or what is meant. The model finds most; any line saying "they" or "he"
/// that it passed over is asked about too, with guesses from around it.
pub async fn questions(app: &App, md: &str) -> Result<Vec<Ask>> {
    if md.trim().is_empty() {
        return Ok(vec![]);
    }
    if !check(app).await.ok {
        crate::bail!("Tidy needs the Gardener: set up the Gardener in Settings and try again.");
    }
    let (prompt, found) = questions_prompt(md);
    let item = serde_json::json!({ "type": "string" });
    let schema = serde_json::json!({
        "type": "object",
        "properties": {
            "lines": { "type": "array", "items": { "type": "object", "properties": {
                "n": { "type": "integer" }, "options": { "type": "array", "items": item }
            }, "required": ["n", "options"] } },
            "unclear": { "type": "array", "items": { "type": "object", "properties": {
                "quote": item, "question": item, "options": { "type": "array", "items": item }
            }, "required": ["quote", "question", "options"] } }
        },
        "required": ["lines", "unclear"]
    });
    let a = app.almanac();
    let v = ollama(app).chat_json(a.model(crate::almanac::Task::Writing), SYSTEM, &prompt, schema).await?;
    Ok(questions_finish(md, found, &v))
}

/// What's sent to the model to find what's unclear, and the lines saying
/// "they" or "he" that are asked about whatever it says.
fn questions_prompt(md: &str) -> (String, Vec<Ask>) {
    let (shielded, _) = shield(md);
    let found = unclear_lines(md, &[]);
    let listed: String = found.iter().enumerate().map(|(n, a)| format!("{}. {}\n", n + 1, a.quote)).collect();
    let prompt = format!(
        "These notes were typed quickly, as things came up. Before they're tidied, the author will be asked who or what some words mean.\n\
         1. In `lines`, for each numbered line below, say who or what its \"they\", \"he\", \"their\" (and so on) most likely means, from the rest \
         of the notes: 1 to 3 answers, most likely first, in a few words each (\"the Czech office staff\", \"@Petr\"). Leave a line out if the \
         word isn't about a person or group.\n{listed}\
         2. In `unclear`, anything else a reader couldn't tell: \"the team\" or \"the project\" without a clear one, an acronym or name that isn't \
         explained, a date like \"Friday\" with no week. For each: quote, the exact words from the notes (a short phrase); question, a short question; \
         options, 2 to 4 likely answers from the notes. None if it's all clear.\n<<<\n{shielded}\n>>>"
    );
    (prompt, found)
}

/// Tidy asks at most this many questions, all before it starts.
const MAX_QUESTIONS: usize = 8;

/// The questions, with the model's guesses first and the line-by-line ones kept.
fn questions_finish(md: &str, mut found: Vec<Ask>, v: &serde_json::Value) -> Vec<Ask> {
    for l in v["lines"].as_array().into_iter().flatten() {
        let Some(ask) = l["n"].as_u64().and_then(|n| found.get_mut((n as usize).wrapping_sub(1))) else { continue };
        let theirs: Vec<String> = l["options"].as_array().into_iter().flatten().filter_map(|o| o.as_str()).map(|o| o.trim().to_string()).filter(|o| !o.is_empty()).collect();
        let mut options: Vec<String> = vec![];
        let key = |x: &str| x.trim().to_lowercase().trim_start_matches("the ").to_string();
        for o in theirs.into_iter().chain(ask.options.drain(..)) {
            if !options.iter().any(|x| key(x) == key(&o)) && options.len() < 4 {
                options.push(o);
            }
        }
        ask.options = options;
    }
    // One round of questions, and not too many: the model's real gaps first,
    // then the lines that say "they" or "he", shown in the notes' order.
    let mut out = asks(v, md, &[], MAX_QUESTIONS);
    out.retain(|a| !found.iter().any(|f| f.quote.eq_ignore_ascii_case(&a.quote)));
    out.extend(found);
    out.truncate(MAX_QUESTIONS);
    let lower = md.to_lowercase();
    out.sort_by_key(|a| lower.find(&a.quote.to_lowercase()).unwrap_or(usize::MAX));
    out
}

static WHO: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?i)\b(they|them|their|theirs|he|him|his|she|her|hers)\b").unwrap());

/// A line's words without its bullet or checkbox.
fn bare(l: &str) -> String {
    l.trim().trim_start_matches(['-', '*', '+']).trim().trim_start_matches("[ ]").trim().to_string()
}

/// Lines saying "they" or "he" with no one named on them, that `have`
/// doesn't already ask about.
fn unclear_lines(md: &str, have: &[Ask]) -> Vec<Ask> {
    let lines: Vec<&str> = md.lines().collect();
    let mut out: Vec<Ask> = vec![];
    for (i, l) in lines.iter().enumerate() {
        let line = bare(l);
        let Some(m) = WHO.find(&line) else { continue };
        if MENTION.is_match(&line) {
            continue;
        }
        let low = line.to_lowercase();
        if have.iter().chain(out.iter()).any(|a| low.contains(&a.quote.to_lowercase()) || a.quote.to_lowercase().contains(&low)) {
            continue;
        }
        let word = m.as_str().to_lowercase();
        let quote: String = if line.chars().count() > 90 { line.chars().take(90).collect::<String>().trim_end().to_string() + "…" } else { line.clone() };
        let question = if word == "they" || word == "them" { format!("Who are \"{word}\"?") } else { format!("Who is \"{word}\"?") };
        // The real quote has to be in the notes to be found again.
        let quote = if quote.ends_with('…') { line.clone() } else { quote };
        out.push(Ask { quote, question, options: guesses(&lines, i) });
    }
    out
}

/// Who "they" on line `at` might be: what it sits under, the people
/// mentioned nearest, and names written nearby.
fn guesses(lines: &[&str], at: usize) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    fn add(out: &mut Vec<String>, x: String) {
        let x = x.trim().trim_end_matches([':', ',', '.']).trim().to_string();
        if !x.is_empty() && x.split_whitespace().count() <= 6 && !out.iter().any(|o| o.eq_ignore_ascii_case(&x)) && out.len() < 4 {
            out.push(x);
        }
    }
    let indent = |l: &str| l.len() - l.trim_start().len();
    let mine = indent(lines[at]);
    if let Some(parent) = lines[..at].iter().rev().take_while(|l| !l.trim().is_empty()).find(|l| indent(l) < mine || mine == 0) {
        let p = bare(parent);
        let head = p.split([',', '(', '.']).next().unwrap_or("");
        if !WHO.is_match(head) {
            add(&mut out, head.to_string());
        }
    }
    let mut near: Vec<(usize, String)> = vec![];
    for (i, l) in lines.iter().enumerate() {
        for m in MENTION.captures_iter(l) {
            near.push((i.abs_diff(at), format!("@{}", m[1].trim_end_matches("'s"))));
        }
    }
    near.sort();
    let names: Vec<String> = near.iter().map(|(_, n)| n.to_lowercase()).collect();
    let everyone: Vec<(usize, String)> = near.into_iter().filter(|(_, n)| !(n.ends_with('s') && names.contains(&n[..n.len() - 1].to_lowercase()))).collect();
    for (d, n) in &everyone {
        if *d <= 6 {
            add(&mut out, n.clone());
        }
    }
    // No one nearby: everyone the notes mention, nearest first.
    if out.is_empty() {
        for (_, n) in everyone {
            add(&mut out, n);
        }
    }
    // Names nearby: CamelCase or capitals (BlackBoard, GSD), or capitalized mid-line.
    static NAME: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\b[A-Z][A-Za-z]*[A-Z][A-Za-z]*\b|\b[A-Z]{2,}\b").unwrap());
    let from = at.saturating_sub(4);
    let to = (at + 5).min(lines.len());
    let mut ix: Vec<usize> = (from..to).filter(|&i| i != at).collect();
    ix.sort_by_key(|&i| i.abs_diff(at));
    for i in ix {
        for m in NAME.find_iter(lines[i]) {
            add(&mut out, m.as_str().to_string());
        }
    }
    out
}

/// Whether one of your answers already covers these words.
fn answered(answers: &[Answer], quote: &str) -> bool {
    let q = quote.to_lowercase();
    answers.iter().any(|a| {
        let a = a.quote.to_lowercase();
        a == q || a.contains(&q) || q.contains(&a)
    })
}

/// The questions worth asking: about words that are really in the notes,
/// not already answered, each with a few distinct suggestions.
fn asks(v: &serde_json::Value, md: &str, answers: &[Answer], max: usize) -> Vec<Ask> {
    let lower = md.to_lowercase();
    let mut out: Vec<Ask> = vec![];
    for u in v["unclear"].as_array().into_iter().flatten() {
        let (Some(quote), Some(question)) = (u["quote"].as_str().map(str::trim), u["question"].as_str().map(str::trim)) else { continue };
        if quote.is_empty() || question.is_empty() || !lower.contains(&quote.to_lowercase()) {
            continue;
        }
        // A word alone ("they") could be any line: show the whole line it's on,
        // and leave single words to the line-by-line look for "they" and "he".
        if quote.split_whitespace().count() < 2 {
            continue;
        }
        let ql = quote.to_lowercase();
        let Some(line) = md.lines().map(bare).find(|l| l.to_lowercase().contains(&ql)) else { continue };
        let quote = line.as_str();
        if answered(answers, quote) || out.iter().any(|a| a.quote.eq_ignore_ascii_case(quote)) {
            continue;
        }
        let mut options: Vec<String> = vec![];
        for o in u["options"].as_array().into_iter().flatten().filter_map(|o| o.as_str()).map(str::trim) {
            if !o.is_empty() && !options.iter().any(|x| x.eq_ignore_ascii_case(o)) && options.len() < 4 {
                options.push(o.to_string());
            }
        }
        out.push(Ask { quote: quote.to_string(), question: question.to_string(), options });
        if out.len() == max {
            break;
        }
    }
    out
}

/// A to-do or question pulled out of the notes still saying "they" or "it"
/// with no name: what it was about, from the line it came from (the rest of
/// that line, or the line it sits under), so it still makes sense up top.
fn with_context(item: &str, md: &str) -> String {
    static VAGUE: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"(?i)\b(they|them|their|he|she|him|her|his|it)\b").unwrap());
    if !VAGUE.is_match(item) || MENTION.is_match(item) {
        return item.to_string();
    }
    let need = 2.min(words(item).len()).max(1);
    let lines: Vec<&str> = md.lines().collect();
    let Some(at) = lines.iter().position(|l| overlap(item, l) >= need) else { return item.to_string() };
    let bare = |l: &str| l.trim().trim_start_matches(['-', '*', '+']).trim().trim_start_matches("[ ]").trim().to_string();
    // The other sentences on the same line.
    let rest: Vec<String> = bare(lines[at])
        .split_inclusive(['.', '?', '!'])
        .map(|x| x.trim().trim_end_matches('.').trim().to_string())
        .filter(|x| !x.is_empty() && overlap(item, x) < need)
        .collect();
    let context = if !rest.is_empty() {
        rest.join(". ")
    } else {
        // Else the line it's indented under, or the one before it in the
        // same paragraph: never across a blank line.
        let indent = |l: &str| l.len() - l.trim_start().len();
        let mine = indent(lines[at]);
        lines[..at].iter().rev().take_while(|l| !l.trim().is_empty()).find(|l| indent(l) < mine || mine == 0).map(|l| bare(l)).unwrap_or_default()
    };
    if context.is_empty() || item.to_lowercase().contains(&context.to_lowercase()) {
        return item.to_string();
    }
    format!("{item} (re: {context})")
}

/// To-dos, decisions and open questions, written out as the sections at the
/// top, and a line for each saying what was added.
fn sections(v: &serde_json::Value, md: &str) -> (String, Vec<String>) {
    let strings = |key: &str| -> Vec<String> {
        v[key].as_array().into_iter().flatten().filter_map(|x| x.as_str()).map(|x| x.trim().to_string()).filter(|x| !x.is_empty()).collect()
    };
    let mut out = String::new();
    let mut made = vec![];
    let todos: Vec<String> = v["todos"]
        .as_array()
        .into_iter()
        .flatten()
        .filter_map(|t| {
            let text = t["text"].as_str()?.trim();
            if text.is_empty() {
                return None;
            }
            let field = |k: &str| t[k].as_str().map(str::trim).filter(|x| !x.is_empty() && !x.eq_ignore_ascii_case("none") && !x.eq_ignore_ascii_case("n/a"));
            let mut line = format!("- [ ] {}", with_context(text, md));
            // Only an owner the notes give, on a line the to-do came from.
            if let Some(who) = field("owner").filter(|who| source_lines(md, text).iter().any(|l| l.to_lowercase().contains(&who.trim_start_matches('@').to_lowercase()))) {
                let who = if who.starts_with('@') { who.to_string() } else { format!("@{who}") };
                if !line.contains(&who) {
                    line.push_str(&format!(" ({who})"));
                }
            }
            if let Some(due) = field("due") {
                if !line.to_lowercase().contains(&due.to_lowercase()) {
                    line.push_str(&format!(" (due {due})"));
                }
            }
            Some(line)
        })
        .collect();
    let mut todos = todos;
    // Lines that say outright that something has to be done are to-dos,
    // whether or not the model saw them.
    let mut added = 0;
    for l in md.lines() {
        let t = l.trim().trim_start_matches(['-', '*', '+']).trim_start().trim_start_matches("[ ]").trim();
        if ACTION.is_match(t) && !todos.iter().any(|d| overlap(d, t) >= 2.min(words(t).len())) {
            todos.push(format!("- [ ] {t}"));
            added += 1;
        }
    }
    if added > 0 {
        made.push(format!("Added {added} to-do{} the notes spell out.", if added == 1 { "" } else { "s" }));
    }
    let mut section = |title: &str, lines: Vec<String>, what: &str| {
        if lines.is_empty() {
            return;
        }
        made.push(format!("Listed {} {what} at the top.", lines.len()));
        out.push_str(&format!("## {title}\n{}\n\n", lines.join("\n")));
    };
    section("To-dos", todos, "to-dos");
    section("Decisions", strings("decisions").into_iter().map(|d| format!("- {d}")).collect(), "decisions");
    section("Open questions", strings("questions").into_iter().map(|q| format!("- {}", with_context(&q, md))).collect(), "open questions");
    (out, made)
}

/// The markers put back, in whatever order the notes now have them. One that
/// went missing is named rather than refused: the rest is still worth seeing.
fn restore(text: &str, kept: &[String]) -> (String, Vec<String>) {
    let mut out = text.to_string();
    let mut missing = vec![];
    for (i, k) in kept.iter().enumerate() {
        let mark = format!("⟦{i}⟧");
        if out.contains(&mark) {
            out = out.replace(&mark, k);
        } else {
            missing.push(k.clone());
        }
    }
    (out, missing)
}

/// What a model does whatever it's told: sections with nothing in them
/// ("None stated"), and full stops on bullets that never had them.
/// A heading over a list of what was changed ("## Changes", "## What I changed").
fn change_log(line: &str) -> bool {
    static LOG: LazyLock<regex::Regex> = LazyLock::new(|| {
        regex::Regex::new(r"(?i)^#+\s*(changes( made)?|what (i |was |we )?(changed|did)|edits( made)?|change ?log|summary of changes|notes on (the )?changes)\s*:?\s*$").unwrap()
    });
    LOG.is_match(line.trim())
}

fn tidy_up(original: &str, text: &str) -> String {
    let bullet = |l: &str| {
        let t = l.trim_start();
        t.starts_with("- ") || t.starts_with("* ")
    };
    let theirs: Vec<&str> = original.lines().filter(|l| bullet(l)).collect();
    let stops = theirs.iter().filter(|l| l.trim_end().ends_with('.') && !l.trim_end().ends_with("..")).count();
    let keep_stops = stops * 2 > theirs.len();
    let mut out: Vec<String> = vec![];
    let mut section: Vec<String> = vec![];
    // A log of what it changed is the model talking about its work, not your notes.
    let logs_in_original = original.lines().any(change_log);
    let flush = |section: &mut Vec<String>, out: &mut Vec<String>| {
        let body: Vec<&String> = section.iter().skip(1).filter(|l| !l.trim().is_empty()).collect();
        let empty = section.first().is_some_and(|h| h.starts_with("## "))
            && (body.is_empty() || (body.len() == 1 && body[0].trim_start_matches(['-', ' ', '*']).to_lowercase().starts_with("none")));
        let log = !logs_in_original && section.first().is_some_and(|h| change_log(h));
        if !empty && !log {
            out.append(section);
        }
        section.clear();
    };
    for line in text.lines() {
        if line.starts_with("## ") {
            flush(&mut section, &mut out);
        }
        let line = if !keep_stops && bullet(line) && line.ends_with('.') && !line.ends_with("..") && !line.ends_with("etc.") { &line[..line.len() - 1] } else { line };
        section.push(line.to_string());
    }
    flush(&mut section, &mut out);
    out.join("\n").trim().to_string()
}

static MENTION: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"@([A-Za-z][\w.-]*[A-Za-z0-9])").unwrap());
static NUMBER: LazyLock<regex::Regex> = LazyLock::new(|| regex::Regex::new(r"\$?\d[\d,.]*\d|\$?\d").unwrap());

/// People and numbers from the notes that the organized version doesn't have.
fn lost(original: &str, organized: &str) -> Vec<String> {
    let lower = organized.to_lowercase();
    let mut out = BTreeSet::new();
    for m in MENTION.captures_iter(original) {
        // "@Matts advice" is still @Matt.
        let name = m[1].trim_end_matches("'s").to_string();
        let base = name.strip_suffix('s').filter(|b| b.len() > 1).unwrap_or(&name);
        if !lower.contains(&format!("@{}", base.to_lowercase())) {
            out.insert(format!("@{name}"));
        }
    }
    let digits = |s: &str| s.chars().filter(|c| c.is_ascii_digit()).collect::<String>();
    let theirs: BTreeSet<String> = NUMBER.find_iter(organized).map(|m| digits(m.as_str())).collect();
    for m in NUMBER.find_iter(original) {
        if !theirs.contains(&digits(m.as_str())) {
            out.insert(m.as_str().trim_end_matches(['.', ',']).to_string());
        }
    }
    out.into_iter().collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    /// For trying another model by hand: what Tidy would send it for the notes
    /// in BLOOM_TRY_NOTES, written to BLOOM_TRY_OUT as questions.txt,
    /// organize.txt and pick.txt.
    #[test]
    #[ignore]
    fn try_write_prompts() {
        let (Ok(notes), Ok(out)) = (std::env::var("BLOOM_TRY_NOTES"), std::env::var("BLOOM_TRY_OUT")) else { return };
        let md = std::fs::read_to_string(notes).unwrap();
        let out = std::path::Path::new(&out);
        let (q, _) = questions_prompt(&md);
        let (organize, pick, _) = tidy_prompts(&md, &[]);
        for (name, prompt, shape) in [
            ("questions", q, r#"{"lines":[{"n":1,"options":["..."]}],"unclear":[{"quote":"...","question":"...","options":["..."]}]}"#),
            ("organize", organize, r#"{"title":"...","text":"..."}"#),
            ("pick", pick, r#"{"todos":[{"text":"...","owner":"","due":""}],"decisions":["..."],"questions":["..."]}"#),
        ] {
            std::fs::write(out.join(format!("{name}.txt")), format!("SYSTEM: {SYSTEM}\n\nAnswer with JSON only, shaped like {shape}\n\n{prompt}")).unwrap();
        }
    }

    /// The other half: a model's answers (questions.json, organize.json and
    /// pick.json in BLOOM_TRY_OUT) through everything Tidy does with them.
    #[test]
    #[ignore]
    fn try_from_replies() {
        let (Ok(notes), Ok(out)) = (std::env::var("BLOOM_TRY_NOTES"), std::env::var("BLOOM_TRY_OUT")) else { return };
        let md = std::fs::read_to_string(notes).unwrap();
        let read = |n: &str| -> serde_json::Value { serde_json::from_str(&std::fs::read_to_string(std::path::Path::new(&out).join(format!("{n}.json"))).unwrap()).unwrap() };
        let (_, found) = questions_prompt(&md);
        for q in questions_finish(&md, found, &read("questions")) {
            println!("?? \"{}\": {} {:?}", q.quote, q.question, q.options);
        }
        let (_, _, kept) = tidy_prompts(&md, &[]);
        let got = finish(&md, &kept, &read("organize"), &read("pick")).unwrap();
        println!("{}\n\n== MISSING {:?}", got.text, got.missing);
    }

    /// The notes in BLOOM_TRY_NOTES cleaned up by BLOOM_TRY_MODEL (or the
    /// default), with what changed and what it lost. A throwaway garden.
    #[tokio::test]
    #[ignore]
    async fn try_clean_up() {
        let Ok(notes) = std::env::var("BLOOM_TRY_NOTES") else { return };
        let model = std::env::var("BLOOM_TRY_MODEL").unwrap_or_else(|_| "qwen3.5:9b".into());
        let dir = tempfile::tempdir().unwrap();
        let mut almanac = crate::almanac::Almanac { garden_path: dir.path().join("garden").display().to_string(), chat_model: model.clone(), ..Default::default() };
        // BLOOM_TRY_PROVIDER=anthropic (with BLOOM_TEST_ANTHROPIC_API_KEY set) tries Claude instead of Ollama.
        if let Ok(p) = std::env::var("BLOOM_TRY_PROVIDER") {
            almanac.provider = p;
            almanac.cloud.anthropic = crate::almanac::CloudModels { model: model.clone(), quick: model.clone() };
        }
        println!("== {} {model}", almanac.provider);
        let app = App::new(almanac, crate::index::Index::open(&dir.path().join("index.sqlite3")).unwrap()).unwrap();
        let t = std::time::Instant::now();
        let notes_text = std::fs::read_to_string(&notes).unwrap();
        for q in questions(&app, &notes_text).await.unwrap() {
            println!("?? \"{}\": {} {:?}", q.quote, q.question, q.options);
        }
        println!("== questions {}s", t.elapsed().as_secs());
        let got = clean_up(&app, &std::fs::read_to_string(notes).unwrap(), &[]).await.unwrap();
        println!("{}\n\n== MISSING {:?}", got.text, got.missing);
        println!("== {}s", t.elapsed().as_secs());
    }

    #[test]
    fn markers_come_back_in_any_order_and_lost_ones_are_named() {
        let kept = vec!["[@Sam Lee](person:sam)".to_string(), "PLAT-12".to_string(), "#hiring".to_string()];
        let (text, missing) = restore("## Hiring\n- ⟦2⟧ with ⟦0⟧", &kept);
        assert_eq!(text, "## Hiring\n- #hiring with [@Sam Lee](person:sam)");
        assert_eq!(missing, vec!["PLAT-12"]);
    }

    #[test]
    fn drops_empty_sections_and_full_stops_the_author_never_used() {
        let original = "- one\n- two\n- three.";
        let text = "## To-dos\n- [ ] Call Sam.\n\n## Decisions\n- None explicitly stated.\n\n## Open questions\n\n## Notes\n- one, etc.\n- two.";
        assert_eq!(tidy_up(original, text), "## To-dos\n- [ ] Call Sam\n\n## Notes\n- one, etc.\n- two");
        // Someone who writes full stops keeps them.
        assert_eq!(tidy_up("- one.\n- two.", "## Notes\n- one."), "## Notes\n- one.");
        // The model's log of what it did goes; a heading of yours that happens to say "changes" stays.
        let logged = "## Desired Changes\n- New Salesforce\n\n## Changes\n- Merged the four Omni bullets\n- Moved @Thomas into People";
        assert_eq!(tidy_up("- New Salesforce", logged), "## Desired Changes\n- New Salesforce");
        assert!(tidy_up("## Changes\n- v2 ships", "## Changes\n- v2 ships").contains("v2 ships"));
    }

    #[test]
    fn asks_only_about_words_in_the_notes_and_not_twice() {
        let v = serde_json::json!({ "unclear": [
            { "quote": "what he needs", "question": "Who is he?", "options": ["@Matt", "@Petr", "@matt", ""] },
            { "quote": "the BB team", "question": "Which team is BB?", "options": [] },
            { "quote": "words that aren't there", "question": "?", "options": [] },
            { "quote": "What he needs", "question": "Who again?", "options": [] }
        ]});
        let md = "Ask @Matt what he needs\nWorks with the BB team";
        let got = asks(&v, md, &[], 6);
        assert_eq!(got.len(), 2);
        assert_eq!(got[0].options, vec!["@Matt", "@Petr"]);
        let answered = [Answer { quote: "the BB team".into(), question: "Which team is BB?".into(), answer: "Blackboard".into() }];
        assert_eq!(asks(&v, md, &answered, 6).len(), 1);
    }

    #[test]
    fn owners_and_earlier_versions_only_from_the_notes() {
        let md = "GovCloud is a June deadline\n@Petr to send the org chart\nWants to hire for owning data governance\nFind out what he needs for the budget";
        let (body, dropped) = founded("# GovCloud\n- June deadline (earlier: May)\n### Org\n- org chart", md);
        assert_eq!(body, "## GovCloud\n- June deadline\n## Org\n- org chart");
        assert_eq!(dropped.len(), 1);
        let v = serde_json::json!({ "todos": [
            { "text": "Hire someone to own data governance", "owner": "@Matt" },
            { "text": "Send the org chart", "owner": "Petr" }
        ], "decisions": [], "questions": [] });
        let (lists, made) = sections(&v, md);
        assert!(lists.contains("- [ ] Hire someone to own data governance\n"), "{lists}");
        assert!(lists.contains("- [ ] Send the org chart (@Petr)"), "{lists}");
        assert!(lists.contains("- [ ] Find out what he needs for the budget"), "{lists}");
        assert!(made.iter().any(|m| m.contains("Added 1 to-do")), "{made:?}");
    }

    #[test]
    fn a_question_pulled_out_keeps_what_it_was_about() {
        let md = "Closing Czech office, but might open a new one.  Can they work from home?\n\nGet Illuminate into GovCloud\n - Can it run on Snowflake there?";
        assert_eq!(with_context("Can they work from home?", md), "Can they work from home? (re: Closing Czech office, but might open a new one)");
        assert_eq!(with_context("Can it run on Snowflake there?", md), "Can it run on Snowflake there? (re: Get Illuminate into GovCloud)");
        // Nothing to go on in its own paragraph: no context borrowed from another.
        let md = "Wants to hire for owning data governance\n\nFind out what he needs for the budget";
        assert_eq!(with_context("Find out what he needs for the budget", md), "Find out what he needs for the budget");
        // Already says who: left alone.
        assert_eq!(with_context("Can the Czech office staff work from home?", md), "Can the Czech office staff work from home?");
    }

    #[test]
    fn every_they_and_he_is_asked_about_with_guesses() {
        let md = "Data Science team\n - They are closer to product\n\nOkta becoming primary IDP\nWhat they sell\n - CoreLMS\n\nBlackBoard has a bad reputation\n\n@Petr is a director\n - I would take over as their director";
        let have = vec![Ask { quote: "What they sell".into(), question: "Who are they?".into(), options: vec!["BlackBoard".into()] }];
        let got = unclear_lines(md, &have);
        assert_eq!(got.len(), 2, "{got:?}");
        assert_eq!(got[0].quote, "They are closer to product");
        assert_eq!(got[0].question, "Who are \"they\"?");
        assert_eq!(got[0].options[0], "Data Science team");
        assert_eq!(got[1].quote, "I would take over as their director");
        assert!(got[1].options.contains(&"@Petr".to_string()), "{got:?}");
        // Without the model's question, "What they sell" is asked about too, with names nearby.
        let all = unclear_lines(md, &[]);
        let sell = all.iter().find(|a| a.quote == "What they sell").unwrap();
        assert!(sell.options.contains(&"CoreLMS".to_string()) && sell.options.contains(&"IDP".to_string()), "{sell:?}");
        // Answered once, not asked again.
        let answers = [Answer { quote: "What they sell".into(), question: String::new(), answer: "Blackboard".into() }];
        assert!(answered(&answers, "what they sell"));
    }

    #[test]
    fn names_the_people_and_numbers_it_dropped() {
        let original = "@Simpson waiting on @Matts advice\nPlatform cost $60k\n@Darius is done\nJanuary 7th is the 2027 plan";
        let organized = "## Costs\n- Platform cost $60K\n- @Simpson is waiting on @Matt's advice\n\n## Plans\n- 2027 plan due January 7";
        assert_eq!(lost(original, organized), vec!["@Darius"]);
        assert!(lost(original, &organized.replace("$60K", "")).contains(&"$60".to_string()));
    }
}
