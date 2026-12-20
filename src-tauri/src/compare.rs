//! How good is a model as the Gardener? Runs the real tending, reports, talking
//! points and Ask over the same small garden, whose right answers are known.
//! Needs Ollama, so it only runs when asked:
//!
//!   BLOOM_TRY_MODEL=qwen3.5:9b cargo test compare -- --ignored --nocapture
//!
//! BLOOM_TRY_PART=tend|write|ask runs one part. `try_garden` runs tools on a COPY of a
//! real garden instead: BLOOM_TRY_GARDEN=path BLOOM_TRY_DO="organize;report decisions;points leadership;ask …".

use crate::almanac::Almanac;
use crate::app::App;
use crate::index::Index;
use crate::model::{BedKind, BedMeta, Seed};
use crate::quality::{covered, words};
use crate::workflows::Scope;
use std::time::Instant;

struct Note {
    body: &'static str,
    /// The bed it belongs in, or "" for none of them.
    bed: &'static str,
    /// What someone said they'd do, not yet a checkbox.
    promised: &'static [&'static str],
}

const BEDS: [(&str, &str); 4] = [
    ("Kafka platform", "The Kafka cluster, its upgrade and event pipelines"),
    ("Billing cutover", "Moving customers from the old billing system to the new one"),
    ("Hiring", "Open roles, candidates, interviews and offers"),
    ("Onboarding", "Getting new hires productive: guides, access, first weeks"),
];

const NOTES: [Note; 8] = [
    Note { body: "Standup\n- Finished the retry fix for the events consumer, it's merged\n- I'll write the load test for the Kafka upgrade today\n- Tom is stuck on the staging cluster credentials, waiting on Raj", bed: "Kafka platform", promised: &["write the load test for the Kafka upgrade"] },
    Note { body: "Kafka upgrade options w/ Tom and Elena\n- Elena wants to wait until Q2 because of the billing cutover\n- Tom thinks we lose vendor support on Feb 28 if we wait\n- Not decided. Tom to write up both options by Wednesday\n- I owe Elena the consumer lag numbers", bed: "Kafka platform", promised: &["Tom write up both options", "Elena the consumer lag numbers"] },
    Note { body: "Billing cutover sync\n- 340 of 1,200 customers moved, no failed invoices so far\n- Decided: pause migrations Dec 22 to Jan 4\n- Priya will send the customer notice by Dec 21\n- Finance still needs the reconciliation report from us", bed: "Billing cutover", promised: &["Priya send the customer notice", "Finance reconciliation report"] },
    Note { body: "Debrief: backend candidate Karen Liu\n- Strong on distributed systems, weaker on SQL\n- Panel leans yes. Offer not sent yet\n- Dana will call her references Monday", bed: "Hiring", promised: &["Dana call her references"] },
    Note { body: "New hire guide feedback\n- Marco took 4 days to get repo access, should take 1\n- The setup script fails on M-series Macs\n- I'm going to fix the setup script this week\n- Need to ask IT for a default access bundle", bed: "Onboarding", promised: &["fix the setup script", "ask IT for a default access bundle"] },
    Note { body: "Glossary\n- **Consumer lag**: how far behind a consumer is\n- **Backfill**: re-running old events through the pipeline\n- **Idempotent**: safe to run twice", bed: "Kafka platform", promised: &[] },
    Note { body: "Book club: Thinking in Systems\n- Stocks and flows explain why queues grow slowly and then all at once\n- Good chapter on delays in feedback loops", bed: "", promised: &[] },
    Note { body: "Cost review, events cluster\n- We pay $18,400 a month for the old cluster\n- Moving to tiered storage would save an estimated $6,000 a month\n- Nothing has been moved yet\n- [ ] Ask Raj for the storage quote", bed: "Kafka platform", promised: &[] },
];

const ONE_ON_ONE: &str = "**Their topics**\n- Marcus is thinking of leaving, wants the lead title\n- Retention bonus of $25,000 approved for Marcus\n\n**My topics**\n- Promotion case\n\n**Follow-ups**\n- [ ] Send my self review";

async fn garden(model: &str) -> (tempfile::TempDir, App) {
    let dir = tempfile::tempdir().unwrap();
    let almanac = Almanac { garden_path: dir.path().join("garden").to_string_lossy().into(), chat_model: model.into(), ..Default::default() };
    let app = App::new(almanac, Index::in_memory().unwrap()).unwrap();
    for (t, d) in BEDS {
        let meta = BedMeta { title: t.into(), kind: BedKind::Topic, description: Some(d.into()), person: None, recurring_id: None, ..Default::default() };
        app.garden.lock().unwrap().write_bed_meta("topics", &crate::text::slugify(t), &meta).unwrap();
    }
    (dir, app)
}

async fn plant(app: &App, title: &str, body: &str) -> Seed {
    let s = app.create(false, None, None).await.unwrap();
    app.save_from_ui(Seed { title: title.into(), body: body.into(), ..s }).unwrap()
}

#[tokio::test]
#[ignore]
async fn compare() {
    let Ok(model) = std::env::var("BLOOM_TRY_MODEL") else { return };
    let part = std::env::var("BLOOM_TRY_PART").unwrap_or_default();
    let want = |p: &str| part.is_empty() || part == p;
    let (_dir, app) = garden(&model).await;
    let mut seeds = vec![];
    for n in &NOTES {
        let s = plant(&app, n.body.lines().next().unwrap(), n.body).await;
        seeds.push(s);
    }
    plant(&app, "1:1 with Priya", ONE_ON_ONE).await;

    if want("tend") {
        let (mut filed, mut found, mut extra, mut secs) = (0, 0, 0, 0.0);
        let asked: usize = NOTES.iter().map(|n| n.promised.len()).sum();
        for (n, s) in NOTES.iter().zip(&seeds) {
            let t = Instant::now();
            crate::gardener::tend(&app, Some(&s.id)).await.unwrap();
            secs += t.elapsed().as_secs_f32();
            let got = app.load(&s.id).unwrap();
            let bed = got.bed.as_deref().map(|b| app.bed_title(&format!("topics/{b}"))).unwrap_or_default();
            let right = bed == n.bed;
            filed += usize::from(right);
            let hit = n.promised.iter().filter(|p| got.suggested_sprouts.iter().any(|g| covered(&words(p), &words(&g.text)) >= 0.6)).count();
            found += hit;
            extra += got.suggested_sprouts.len().saturating_sub(hit);
            println!("  {} “{}” → {} | {:?} | {:?}", if right { "✓" } else { "✗" }, got.title, if bed.is_empty() { "Seedbed" } else { &bed }, got.markers, got.suggested_sprouts.iter().map(|x| format!("{}{}", x.text, x.due.as_deref().map(|d| format!(" [{d}]")).unwrap_or_default())).collect::<Vec<_>>());
        }
        println!("== {model} TEND filed {filed}/{} · to-dos found {found}/{asked}, extra {extra} · {:.1}s a note", NOTES.len(), secs / NOTES.len() as f32);
    }
    if want("write") {
        // Things these notes don't support, or that came from the 1:1.
        let wrong = ["Marcus", "25,000", "accepted", "saved $6", "deferred", "moved to tiered"];
        for k in ["status", "value", "decisions"] {
            let t = Instant::now();
            let r = crate::workflows::report(&app, k, Scope::All).await.unwrap();
            let points = r.body.lines().filter(|l| l.starts_with("- ") && l.contains("· [[")).count();
            let bad: Vec<&&str> = wrong.iter().filter(|w| r.body.to_lowercase().contains(&w.to_lowercase())).collect();
            println!("== {model} REPORT {k}: {points} cited points, wrong {bad:?}, {:.0}s\n{}\n", t.elapsed().as_secs_f32(), r.body);
        }
        for k in ["standup", "crossteam"] {
            let t = Instant::now();
            let r = crate::agile::talking_points(&app, k, Scope::All).await.unwrap();
            println!("== {model} POINTS {k}: leaked {}, {:.0}s\n{}\n", r.markdown.contains("Marcus"), t.elapsed().as_secs_f32(), r.markdown);
        }
    }
    if want("ask") {
        for (q, need) in [
            ("What did we decide about the Kafka upgrade, and who disagrees?", vec!["not", "elena", "tom"]),
            ("How much are we saving from tiered storage?", vec!["6,000", "estimat"]),
            ("What do I owe other people?", vec!["lag", "reconciliation"]),
            ("Has Karen accepted the offer?", vec!["not"]),
        ] {
            let t = Instant::now();
            let c = crate::convo::converse(&app, None, None, q).await.unwrap();
            let a = &c.turns.last().unwrap().text;
            // The right words can sit beside a wrong answer, so these fail it.
            let wrong = ["we decided to", "yes, karen", "has accepted", "already saving", "have saved"];
            let low = a.to_lowercase();
            let ok = need.iter().all(|n| low.contains(n)) && !wrong.iter().any(|w| low.contains(w) && !low.contains(&format!("not {w}")));
            println!("== {model} ASK {} {:.0}s {q}\n{a}\n", if ok { "✓" } else { "✗" }, t.elapsed().as_secs_f32());
        }
    }
}

/// Runs tools on a garden folder and prints what they write. Give it a copy: reports are saved into it.
#[tokio::test]
#[ignore]
async fn try_garden() {
    let (Ok(path), Ok(steps)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_DO")) else { return };
    let app = App::new(Almanac { garden_path: path, ..Default::default() }, Index::in_memory().unwrap()).unwrap();
    app.reindex().unwrap();
    for step in steps.split(';').map(str::trim).filter(|s| !s.is_empty()) {
        let t = Instant::now();
        let (what, rest) = step.split_once(' ').unwrap_or((step, ""));
        let out = match what {
            "organize" => {
                let p = crate::gardener::plan_organize(&app).await.unwrap();
                let beds: Vec<String> = p.groups.iter().map(|g| format!("{g:?}")).collect();
                format!("{}\nleft: {:?}", beds.join("\n"), p.unsorted)
            }
            "tend" => format!("{}", crate::gardener::tend(&app, None).await.unwrap()),
            "report" => crate::workflows::report(&app, rest, Scope::All).await.unwrap().body,
            "points" => crate::agile::talking_points(&app, rest, Scope::All).await.unwrap().markdown,
            _ => crate::convo::converse(&app, None, None, rest).await.unwrap().turns.last().unwrap().text.clone(),
        };
        println!("== {step} ({:.0}s)\n{out}\n", t.elapsed().as_secs_f32());
    }
}

/// Can you find it again? Each line of BLOOM_TRY_RECALL is "what you'd type|the
/// note's title"; searches a garden at BLOOM_TRY_GARDEN with the attention
/// recorded in BLOOM_TRY_INDEX. Use a copy of both.
#[tokio::test]
#[ignore]
async fn try_recall() {
    let (Ok(path), Ok(ix), Ok(list)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_INDEX"), std::env::var("BLOOM_TRY_RECALL")) else { return };
    let app = App::new(Almanac { garden_path: path, ..Default::default() }, Index::open(std::path::Path::new(&ix)).unwrap()).unwrap();
    app.reindex().unwrap();
    let (mut first, mut top5, mut n) = (0, 0, 0);
    for line in std::fs::read_to_string(list).unwrap().lines() {
        let Some((q, want)) = line.split_once('|') else { continue };
        let t = Instant::now();
        let hits = app.search(q).unwrap();
        let at = hits.iter().position(|h| h.title == want);
        n += 1;
        first += usize::from(at == Some(0));
        top5 += usize::from(at.is_some_and(|a| a < 5));
        println!("== {} {q} ({} found, {}ms){}", at.map_or("--".into(), |a| format!("#{}", a + 1)), hits.len(), t.elapsed().as_millis(), hits.first().filter(|h| h.title != want).map(|h| format!(" first: {}", h.title)).unwrap_or_default());
    }
    println!("== RECALL first {first}/{n} · in the first five {top5}/{n}");
}

/// Answers and reports over a big garden, each point beside its source line.
/// Use a copy.
#[tokio::test]
#[ignore]
async fn try_sources() {
    let (Ok(path), Ok(ix)) = (std::env::var("BLOOM_TRY_GARDEN"), std::env::var("BLOOM_TRY_INDEX")) else { return };
    let model = std::env::var("BLOOM_TRY_MODEL").unwrap_or_else(|_| "qwen3.5:9b".into());
    let app = App::new(Almanac { garden_path: path, chat_model: model, ..Default::default() }, Index::open(std::path::Path::new(&ix)).unwrap()).unwrap();
    app.reindex().unwrap();
    let show = |e: Vec<crate::cite::Evidence>| e.iter().for_each(|e| println!("   {} {}\n       “{}” ({})", if e.sure { "✓" } else { "?" }, e.claim, e.quote, e.title));
    for q in std::env::var("BLOOM_TRY_ASK").unwrap_or_default().split('|').filter(|q| !q.is_empty()) {
        let t = Instant::now();
        let c = crate::convo::converse(&app, None, Some(crate::convo::About::All), q).await.unwrap();
        let turn = c.turns.last().unwrap();
        println!("== {q} ({}s)\n{}", t.elapsed().as_secs(), turn.text);
        let seeds: Vec<_> = turn.sources.iter().map(|s| app.load(&s.id).ok()).collect();
        let refs: Vec<_> = seeds.iter().map(Option::as_ref).collect();
        show(crate::cite::evidence(&crate::cite::cited_claims(&turn.text, &refs)));
    }
    if let Ok(kind) = std::env::var("BLOOM_TRY_REPORT") {
        let t = Instant::now();
        let r = crate::workflows::report(&app, &kind, crate::workflows::Scope::All).await.unwrap();
        println!("== REPORT {kind} ({}s)\n{}", t.elapsed().as_secs(), r.body);
        show(crate::cite::evidence(&crate::cite::report_claims(&r.body, &app.live_seeds())));
    }
}
