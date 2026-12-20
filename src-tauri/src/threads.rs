//! Loose threads: things you discussed or decided in your notes that never
//! went anywhere. An idea with no epic, a question nobody answered, a
//! "we should…" or "follow up with…" in a note nobody has touched since.

use crate::model::Seed;
use crate::text;
use regex::Regex;
use serde::{Deserialize, Serialize};
use std::sync::LazyLock as Lazy;

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Hash)]
#[serde(rename_all = "kebab-case")]
pub enum ThreadKind {
    Idea,
    Question,
    Decision,
    FollowUp,
    Todo,
    /// About the garden's shape under your strategy: a project with no next
    /// action, an orphan note, a project ready to archive.
    Structure,
    /// Friction: scope creep, blockers, interruptions, rework, or something
    /// working against how you organize. See `category`.
    Thorn,
}

impl ThreadKind {
    /// How much a quiet one of these should nag.
    fn weight(self) -> f32 {
        match self {
            ThreadKind::FollowUp | ThreadKind::Todo => 1.4,
            ThreadKind::Decision => 1.2,
            ThreadKind::Idea => 1.0,
            ThreadKind::Question => 0.9,
            ThreadKind::Structure => 0.8,
            ThreadKind::Thorn => 1.3,
        }
    }
}

/// One loose thread, as the review lists it.
#[derive(Debug, Clone, Serialize, Deserialize, PartialEq)]
pub struct Thread {
    /// Stable across edits elsewhere in the note: seed id + the line's words.
    pub key: String,
    pub seed_id: String,
    pub seed_title: String,
    pub plot: Option<String>,
    pub bed: Option<String>,
    pub kind: ThreadKind,
    pub text: String,
    /// The body line it's on, when it's a line (not a structure thread).
    pub line: Option<usize>,
    pub quiet_days: i64,
    /// Why it's here, in plain words.
    pub reason: String,
    pub score: f32,
    /// For thorns: scope-creep, blocker, interruption, rework, friction, or against-strategy.
    #[serde(default, skip_serializing_if = "Option::is_none")]
    pub category: Option<String>,
}

static TICKET: Lazy<Regex> = Lazy::new(|| Regex::new(r"\b[A-Z][A-Z0-9]+-\d+\b|atlassian\.net|/wiki/|github\.com/.+/(issues|pull)/").unwrap());
static OPEN_TODO: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*[-*+]\s+\[ \]\s+").unwrap());
static DONE_TODO: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*[-*+]\s+\[[xX]\]").unwrap());
static FOLLOW_UP: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)\b(follow[- ]?up|f/u|fu w/|circle back|ping|chase|need(s)? to|we should|should we|let'?s|lets|action( item)?s?:|ai:|next steps?:?|owe|owes|will send|to send|to share|waiting on|blocked on|tbd)\b").unwrap()
});
static IDEA: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(\bidea\b|\bwhat if\b|\bcould we\b|\bmaybe we\b|\bpropos(e|al)\b|\bpitch\b|\bconsider\b|\bexplore\b|\bwould be (nice|great|cool)\b|\bnice to have\b|\bspike\b|\bpoc\b)").unwrap());
static DECISION: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(\bdecided\b|\bdecision\b|\bagreed\b|\bgoing with\b|\bwe'?ll go\b|\bconsensus\b|\bapproved\b)").unwrap());

/// "Not decided: Kafka", "no decision yet", "need to decide": still open.
static UNDECIDED: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(\b(not|never|un|hasn['’]t|haven['’]t|isn['’]t|wasn['’]t|didn['’]t|nothing|no)\b[\w\s]{0,20}\b(decided|decision|agreed|approved|consensus)\b|\bundecided\b|\b(need|needs|have|has|waiting) (to|for|on) (be |get |a |the )?(decided?|decision|agreed?|approv(ed|al))\b|\bdecision\b[^.]{0,30}\b(pending|needed|by|due)\b)").unwrap()
});
static SECTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"^\s*(#{1,6}\s+\S|\*\*[^*]+\*\*:?\s*$)").unwrap());

/// What was decided in a note, in its own words: lines that say so, and
/// whatever is listed under a "Decisions" heading. Open questions don't count.
pub fn decisions(body: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    let (mut under, mut in_code) = (false, false);
    for line in body.lines() {
        let t = line.trim();
        if t.starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code || t.is_empty() {
            continue;
        }
        if SECTION.is_match(line) {
            let h = text::plain_inline(t).to_lowercase();
            under = h.contains("decision") && !h.contains("open") && !h.contains("needed");
            continue;
        }
        if OPEN_TODO.is_match(t) {
            continue;
        }
        // Under the heading, a whole line is the decision; in prose, the sentence that says so.
        for part in if under { vec![t] } else { text::sentences(t) } {
            let plain = text::plain_text(part);
            if UNDECIDED.is_match(&plain) || plain.ends_with('?') {
                continue;
            }
            let listed = under && plain.split_whitespace().count() >= 2;
            // A ticket on the line doesn't make it less of a decision.
            let said = !t.starts_with('|') && plain.split_whitespace().count() >= 3 && DECISION.is_match(&plain);
            if (listed || said) && !out.contains(&plain) {
                out.push(plain);
            }
        }
    }
    out
}

/// What a note says is still to be decided, in its own words.
pub fn undecided(body: &str) -> Vec<String> {
    let mut out: Vec<String> = vec![];
    // "Not decided." says nothing alone: it keeps the rest of its line.
    let parts = |l| {
        let s = text::sentences(l);
        if s.iter().any(|p| UNDECIDED.is_match(p) && text::plain_text(p.trim()).split_whitespace().count() < 4) { vec![l] } else { s }
    };
    for part in body.lines().filter(|l| !DONE_TODO.is_match(l) && !SECTION.is_match(l)).flat_map(parts) {
        let plain = text::plain_text(part.trim());
        if (UNDECIDED.is_match(&plain) || (plain.ends_with('?') && plain.split_whitespace().count() >= 4)) && !out.contains(&plain) {
            out.push(plain);
        }
    }
    out
}

/// What a line is, if it's a thread at all.
pub fn classify_line(line: &str) -> Option<ThreadKind> {
    let t = line.trim();
    if t.is_empty() || t.starts_with('#') || t.starts_with('|') || t.starts_with("```") || DONE_TODO.is_match(t) {
        return None;
    }
    if TICKET.is_match(t) {
        return None; // It has a ticket or a doc: something was opened.
    }
    let plain = text::plain_text(t);
    let words = plain.split_whitespace().count();
    if words < 3 {
        return None;
    }
    if OPEN_TODO.is_match(t) {
        return Some(ThreadKind::Todo);
    }
    if UNDECIDED.is_match(&plain) {
        return Some(ThreadKind::Question);
    }
    if DECISION.is_match(&plain) {
        return Some(ThreadKind::Decision);
    }
    if FOLLOW_UP.is_match(&plain) {
        return Some(ThreadKind::FollowUp);
    }
    if IDEA.is_match(&plain) {
        return Some(ThreadKind::Idea);
    }
    if plain.trim_end().ends_with('?') && words >= 4 {
        return Some(ThreadKind::Question);
    }
    None
}

static VALUE: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(\bvalue\b|\bimpact\b|\bsaves?\b|\bsavings\b|\bcustomers?\b|\brevenue\b|\bcost\b|\$\d|\bso that\b|\bbenefits?\b|\bunblocks?\b|\breduces?\b)").unwrap()
});

/// Whether a note says why the work matters (GFD wants every shipping item to).
pub fn states_value(body: &str) -> bool {
    VALUE.is_match(body)
}

pub fn key(seed_id: &str, text: &str) -> String {
    let words: String = text.to_lowercase().split_whitespace().collect::<Vec<_>>().join(" ");
    format!("{seed_id}:{}", &text::content_hash(&words)[..12])
}

/// The loose threads in one seed that has been quiet for `quiet_days`.
/// Decisions without a ticket count only after a while: you may just be writing them down.
pub fn in_seed(seed: &Seed, quiet_days: i64, importance: f32) -> Vec<Thread> {
    let mut out = vec![];
    let mut in_code = false;
    for (i, line) in seed.body.lines().enumerate() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        let Some(kind) = classify_line(line) else { continue };
        let txt = text::plain_text(line.trim().trim_start_matches(['-', '*', '+']).trim().trim_start_matches("[ ]").trim());
        let reason = match kind {
            ThreadKind::Idea => "An idea that never got a ticket or a to-do.",
            ThreadKind::Question => "A question that was never answered here.",
            ThreadKind::Decision => "A decision with no ticket or follow-up attached.",
            ThreadKind::FollowUp => "A follow-up someone mentioned, never made a to-do.",
            ThreadKind::Todo => "An open to-do in a note nobody's touched.",
            ThreadKind::Structure | ThreadKind::Thorn => "",
        };
        out.push(Thread {
            key: key(&seed.id, &txt),
            seed_id: seed.id.clone(),
            seed_title: seed.title.clone(),
            plot: seed.plot.clone(),
            bed: seed.bed.clone(),
            kind,
            text: txt,
            line: Some(i),
            quiet_days,
            reason: format!("{reason} Quiet for {quiet_days} days."),
            score: kind.weight() * (quiet_days as f32).sqrt() + importance * 0.3,
            category: None,
        });
    }
    out
}

static SCOPE_CREEP: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(scope[- ]?creep|while we'?re at it|one more thing|just (a )?(quick|small|tiny)\b|added (to|more) scope|expand(ed|ing)? (the )?scope|now (they|he|she|leadership|sales) wants?|new requirements?|requirements? (changed|keep changing)|also (wants?|needs?) to|can we also|bolt(ed)? on|out of scope|gold[- ]plat)").unwrap()
});
static BLOCKER: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(\bblocked\b|\bblocker\b|waiting (on|for)\b|stuck on|can'?t (proceed|move forward|start)|held up|no response from|still no (answer|reply))").unwrap());
static INTERRUPTION: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(fire ?drill|urgent (ask|request)|escalat|interrupt|context[- ]switch|drop everything|ad[- ]hoc (ask|request)|pulled (in|into)|side ?quest|distract|unplanned)").unwrap()
});
static REWORK: Lazy<Regex> = Lazy::new(|| {
    Regex::new(r"(?i)(\brework\b|\bredo\b|\bre-do\b|start(ing)? over|thrown? away|roll(ed)? ?back|revert(ed)?\b|slipp(ed|ing)|delayed|pushed (out|back)|missed (the )?deadline|again\?!|\bagain\b.*(broke|fail))").unwrap()
});
static FRICTION: Lazy<Regex> = Lazy::new(|| Regex::new(r"(?i)(friction|pain ?point|annoying|frustrat|bottleneck|\btoil\b|manual step|red tape|too many meetings|bureaucra)").unwrap());

/// What kind of thorn a line is, if it's one: a 🌵 you put there, or friction in its words.
pub fn thorn_line(line: &str) -> Option<&'static str> {
    let t = line.trim();
    if t.is_empty() || SECTION.is_match(t) || t.starts_with('|') || DONE_TODO.is_match(t) {
        return None;
    }
    let plain = text::plain_text(t);
    if plain.split_whitespace().count() < 3 && !t.contains('🌵') {
        return None;
    }
    if SCOPE_CREEP.is_match(&plain) {
        Some("scope-creep")
    } else if BLOCKER.is_match(&plain) {
        Some("blocker")
    } else if INTERRUPTION.is_match(&plain) {
        Some("interruption")
    } else if REWORK.is_match(&plain) {
        Some("rework")
    } else if FRICTION.is_match(&plain) || t.contains('🌵') {
        Some("friction")
    } else {
        None
    }
}

pub fn thorn_reason(category: &str) -> &'static str {
    match category {
        "scope-creep" => "Scope creep: the work is growing past what was agreed. Push back, or re-plan on purpose.",
        "blocker" => "A blocker: work is waiting on someone or something. Chase it, escalate, or route around it.",
        "interruption" => "An interruption pulling you off planned work. Decide if it's worth the switch.",
        "rework" => "Rework or a slip: time spent redoing or waiting. Worth knowing why, so it doesn't repeat.",
        "against-strategy" => "This works against how you organize. Fix the shape, or change the rule on purpose.",
        _ => "Friction in how you work. Note it, then fix it or route around it.",
    }
}

/// The thorns in one seed's lines.
pub fn thorns_in(seed: &Seed) -> Vec<Thread> {
    let mut out = vec![];
    let mut in_code = false;
    for (i, line) in seed.body.lines().enumerate() {
        if line.trim_start().starts_with("```") {
            in_code = !in_code;
            continue;
        }
        if in_code {
            continue;
        }
        // In a paragraph, only the sentence that says what's in the way.
        let Some((cat, part)) = text::sentences(line).into_iter().find_map(|p| thorn_line(p).map(|c| (c, p))) else { continue };
        if thorn_line(line).is_none() {
            continue;
        }
        let txt = text::plain_text(part.trim().trim_start_matches(['-', '*', '+']).trim().trim_start_matches("[ ]").trim()).replace('🌵', "").trim().to_string();
        out.push(Thread {
            key: key(&seed.id, &format!("thorn {txt}")),
            seed_id: seed.id.clone(),
            seed_title: seed.title.clone(),
            plot: seed.plot.clone(),
            bed: seed.bed.clone(),
            kind: ThreadKind::Thorn,
            text: txt,
            line: Some(i),
            quiet_days: 0,
            reason: thorn_reason(cat).into(),
            score: match cat {
                "scope-creep" | "blocker" => 2.0,
                "rework" | "interruption" => 1.6,
                _ => 1.2,
            },
            category: Some(cat.into()),
        });
    }
    out
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn open_questions_are_not_decisions() {
        let body = "- Not decided: Kafka upgrade\n- Decided: pause migrations\n- Need a decision on SSO by Friday\n\n**Decisions**\n- SSO goes first\n- Budget approved, see PLAT-12\n\n**Next**\n- Who covers on call this week?\n- Book a room";
        assert_eq!(decisions(body), vec!["Decided: pause migrations", "SSO goes first", "Budget approved, see PLAT-12"]);
        assert_eq!(undecided(body), vec!["Not decided: Kafka upgrade", "Need a decision on SSO by Friday", "Who covers on call this week?"]);
        assert_eq!(undecided("- Not decided. Tom to write up both options"), vec!["Not decided. Tom to write up both options"]);
        assert_eq!(undecided("Call with Brightpay. Not decided yet whether we wait. Hugo sends it"), vec!["Not decided yet whether we wait."]);
        assert_eq!(classify_line("- Not decided: the Kafka upgrade"), Some(ThreadKind::Question));
        assert_eq!(classify_line("- We decided to pause migrations"), Some(ThreadKind::Decision));
    }

    #[test]
    fn spots_thorns() {
        assert_eq!(thorn_line("- now sales wants SSO in v1 too"), Some("scope-creep"));
        assert_eq!(thorn_line("- can we also add CSV export while we're at it"), Some("scope-creep"));
        assert_eq!(thorn_line("- still blocked on security review"), Some("blocker"));
        assert_eq!(thorn_line("- fire drill from exec team ate Tuesday"), Some("interruption"));
        assert_eq!(thorn_line("- cutover slipped 2 wks, had to redo the schema"), Some("rework"));
        assert_eq!(thorn_line("- 🌵 approvals take 3 sign-offs"), Some("friction"));
        assert_eq!(thorn_line("- [x] unblocked: waiting on legal"), None);
        assert_eq!(thorn_line("**Waiting on others**"), None);
        let prose = Seed { body: "We agreed to pilot in Leeds. The migration slipped a week, had to redo the plan. Marta approved $12,000".into(), ..Default::default() };
        assert_eq!(thorns_in(&prose).iter().map(|t| t.text.as_str()).collect::<Vec<_>>(), vec!["The migration slipped a week, had to redo the plan."]);
        assert_eq!(thorn_line("- shipped the beta to 3 customers"), None);
    }

    #[test]
    fn spots_what_was_said_but_never_done() {
        assert_eq!(classify_line("- idea: weekly demo day on fridays"), Some(ThreadKind::Idea));
        assert_eq!(classify_line("- f/u w/ Lena re: contract terms"), Some(ThreadKind::FollowUp));
        assert_eq!(classify_line("- **Decided:** shard by tenant id"), Some(ThreadKind::Decision));
        assert_eq!(classify_line("- do we need a public status page for this?"), Some(ThreadKind::Question));
        assert_eq!(classify_line("- [ ] draft the rotation doc"), Some(ThreadKind::Todo));
        // Something was opened for it, or it's done, or it's just a note.
        assert_eq!(classify_line("- idea: demo day, see PLAT-412"), None);
        assert_eq!(classify_line("- [x] follow up with Dana"), None);
        assert_eq!(classify_line("- 40 services on the old token svc"), None);
        assert_eq!(classify_line("## Next steps"), None);

        let seed = Seed { id: "s".into(), title: "Offsite".into(), body: "- what if we did demo day?\n```\nwe should not count this\n```\n- f/u w/ Sam".into(), ..Default::default() };
        let t = in_seed(&seed, 20, 1.0);
        assert_eq!(t.iter().map(|t| (t.kind, t.line)).collect::<Vec<_>>(), vec![(ThreadKind::Idea, Some(0)), (ThreadKind::FollowUp, Some(4))]);
        assert_eq!(t[0].text, "what if we did demo day?");
        assert_eq!(t[0].key, key("s", "What if  we did demo day?"), "keys ignore case and spacing");
    }
}
