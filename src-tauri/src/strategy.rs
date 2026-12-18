//! Note-taking strategies. You pick one in the Almanac; it decides how the
//! garden is laid out (its plots), how the Gardener sorts and tidies notes,
//! and what the review looks for. Each comes with a short tutorial.

use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Copy, Serialize, Deserialize, PartialEq, Eq, Default)]
#[serde(rename_all = "lowercase")]
pub enum Strategy {
    /// One level: a handful of subjects.
    #[default]
    Topics,
    /// Projects, Areas, Resources, Archive (Tiago Forte).
    Para,
    /// Get Manure Done: value first, finish before you start.
    #[serde(alias = "gtd")]
    Gfd,
    /// A slip-box of linked, atomic notes (Niklas Luhmann).
    Zettelkasten,
}

/// One top-level part of the garden a strategy uses.
#[derive(Debug, Clone, Serialize)]
pub struct Bucket {
    pub slug: &'static str,
    pub title: &'static str,
    /// Used both in the UI and to tell the Gardener what goes here.
    pub description: &'static str,
    /// Where the field sits on the farm, as a compass point seen from the
    /// front: what matters most now is forward and to the right (se), what
    /// rests is behind and to the left. The Nursery is always nw.
    pub place: &'static str,
    /// How many beds (projects) it holds comfortably. None: no limit.
    pub limit: Option<usize>,
    /// Resting fields (parked, archive) don't count toward an overcrowded farm.
    pub rests: bool,
}

#[derive(Debug, Clone, Serialize)]
pub struct StrategyGuide {
    pub key: Strategy,
    pub name: &'static str,
    pub emoji: &'static str,
    /// One line: what it is.
    pub tagline: &'static str,
    /// Who it suits.
    pub best_for: &'static str,
    /// The tutorial, in Markdown.
    pub tutorial: &'static str,
    pub buckets: Vec<Bucket>,
    /// How the Gardener tidies a piece of the scratchpad under this strategy.
    #[serde(skip)]
    pub format_rules: &'static str,
    /// What the review looks for, in a phrase.
    pub review_focus: &'static str,
    /// Short tips shown while you write a note.
    pub tips: Vec<&'static str>,
    /// Starting points for a new note.
    pub templates: Vec<Template>,
}

#[derive(Debug, Clone, Serialize)]
pub struct Template {
    pub name: &'static str,
    pub icon: &'static str,
    /// Markdown.
    pub body: &'static str,
}

/// Templates every strategy offers.
fn common_templates() -> Vec<Template> {
    vec![
        Template {
            name: "Meeting",
            icon: "🗓️",
            body: "**Why we met:** \n\n**Notes**\n- \n\n**Decisions**\n- \n\n**Action items**\n- [ ] ",
        },
        Template { name: "1:1", icon: "🤝", body: "**Their topics**\n- \n\n**My topics**\n- \n\n**Feedback / growth**\n- \n\n**Follow-ups**\n- [ ] " },
        Template {
            name: "Decision",
            icon: "⚖️",
            body: "**Decision:** \n\n**Context**\n- \n\n**Options considered**\n- \n\n**Why this one**\n- \n\n**Owner / date:** ",
        },
    ]
}

impl Strategy {
    pub const ALL: [Strategy; 4] = [Strategy::Topics, Strategy::Para, Strategy::Gfd, Strategy::Zettelkasten];

    pub fn guide(self) -> StrategyGuide {
        match self {
            Strategy::Topics => StrategyGuide {
                key: self,
                name: "Topics",
                emoji: "🗂️",
                tagline: "A handful of subjects. Every note sits under what it's about.",
                best_for: "Getting started, or if you want the least structure possible.",
                buckets: vec![Bucket { slug: "topics", title: "Topics", description: "Every subject you write about.", place: "se", limit: None, rests: false }],
                format_rules: "Short bullets and fragments. Group related lines under a bold label if there are several threads.",
                review_focus: "ideas, questions and follow-ups that went quiet",
                tips: vec![
                    "Don't sort while you write: the Gardener files it under its subject.",
                    "Use #themes for what cuts across subjects (#hiring, #cost-savings).",
                    "@mention people so their page collects everything about them.",
                    "Put to-dos on their own `- [ ]` line so they show up in Sprouts.",
                ],
                templates: [vec![Template { name: "Quick note", icon: "📝", body: "**Context:** \n\n- \n\n**Next:**\n- [ ] " }], common_templates()].concat(),
                tutorial: r#"### The idea
Keep **one level** of organization: a few broad subjects (a project, a team, a person, a goal). No folders inside folders, no categories by *type* ("Meetings", "Ideas"); a meeting about the migration goes under **Migration**.

### How it works in Bloom
1. **Capture** anything on the Scratchpad or as a new seed. Don't decide where it goes.
2. The Gardener files each note under the subject it's mostly about. Notes that fit no subject wait in the **Seedbed**.
3. When the Seedbed fills up with related notes, the Gardener **suggests a new subject**. You approve it.
4. Aim for **4 to 8 subjects**. If a subject passes ~10 notes, split it; if two overlap, merge them.

### The habit
- **Daily:** dump into the Scratchpad, sort it once.
- **Weekly:** open **Review**, close or action the loose threads, and let quiet subjects rest."#,
            },
            Strategy::Para => StrategyGuide {
                key: self,
                name: "PARA",
                emoji: "📦",
                tagline: "Sort by how actionable it is: Projects, Areas, Resources, Archive.",
                best_for: "Work with clear projects and deadlines, alongside ongoing responsibilities.",
                buckets: vec![
                    Bucket { slug: "projects", title: "Projects", description: "Short-term efforts with a goal and an end: a launch, a migration, a hire.", place: "se", limit: Some(5), rests: false },
                    Bucket { slug: "areas", title: "Areas", description: "Ongoing responsibilities with no end date: your team, on-call, hiring, health.", place: "ne", limit: None, rests: false },
                    Bucket { slug: "resources", title: "Resources", description: "Reference and interests: how-tos, research, ideas to keep for later.", place: "sw", limit: None, rests: true },
                    Bucket { slug: "archive", title: "Archive", description: "Finished or paused projects and anything inactive.", place: "w", limit: None, rests: true },
                ],
                format_rules: "Short bullets. If the piece belongs to a project, lead with the outcome or status in one bold line, then the details.",
                review_focus: "stalled projects, threads with no epic, and projects ready to archive",
                tips: vec![
                    "Ask “which project is this for?”, not “what is this about?”.",
                    "Projects have a deadline. No end date? It's an Area.",
                    "Keep reference material light: link out, summarize the gist.",
                    "Finished a project? Archive it so Projects only shows what's live.",
                ],
                templates: [vec![Template { name: "Project", icon: "🛠️", body: "**Outcome:** \n**Deadline:** \n\n**Status**\n- \n\n**Next actions**\n- [ ] \n\n**Risks**\n- " }], common_templates()].concat(),
                tutorial: r#"### The idea
Tiago Forte's **PARA** sorts notes by **how actionable** they are, not by topic:

| | What goes here | Example |
|---|---|---|
| **Projects** | a goal with a deadline | *Q1 migration*, *Hire a backend engineer* |
| **Areas** | a responsibility with no end | *My team*, *On-call*, *Health* |
| **Resources** | reference and interests | *System design notes*, *Vendor contracts* |
| **Archive** | anything inactive | finished projects |

### How it works in Bloom
1. Capture first: Scratchpad or Seedbed.
2. The Gardener puts each subject in one of the four parts and files notes under it.
3. A project with no activity for a month is **suggested for the Archive**. Archived notes still show in search.
4. Ask *"what project is this for?"*, not *"what is this about?"*.

### The habit
- **Weekly review:** every project should be moving. Review flags the stalled ones and ideas that never got an epic.
- **When a project ends:** archive it. Your Projects list should only hold what's live."#,
            },
            Strategy::Gfd => StrategyGuide {
                key: self,
                name: "GMD",
                emoji: "🚜",
                tagline: "Get Manure Done: deliver value first, finish before you start, cut the rest.",
                best_for: "A firehose of work where shipping what matters beats tracking everything.",
                buckets: vec![
                    Bucket { slug: "shipping", title: "Shipping", description: "The few things delivering value right now. Keep it to about three.", place: "se", limit: Some(3), rests: false },
                    Bucket { slug: "next-up", title: "Next Up", description: "Valuable work queued to ship next, most valuable first.", place: "ne", limit: Some(3), rests: false },
                    Bucket { slug: "blocked", title: "Blocked", description: "Stuck on someone or something else: chase it or drop it.", place: "e", limit: Some(3), rests: false },
                    Bucket { slug: "parked", title: "Parked", description: "Not worth doing now: ideas, nice-to-haves and reference.", place: "sw", limit: None, rests: true },
                ],
                format_rules: "Lead with one bold line `**Value:**` saying who benefits and how (only if the piece says so; otherwise `**Value:** ?`). \
                    Then the next action as a `- [ ]` line starting with a verb. Move nice-to-haves to a final `Later:` line. Cut filler.",
                review_focus: "shipping work with no next action or no stated value, too much in flight, and promises that went quiet",
                tips: vec![
                    "Start with the value: who benefits, and how? No answer means Parked.",
                    "Every Shipping item needs one next action that starts with a verb.",
                    "Something new only starts when something ships. Shipping holds ~3.",
                    "Nice-to-haves go on a `Later:` line. Cutting them is a win.",
                    "Mark friction with 🌵 so it shows up in Thorns.",
                ],
                templates: [
                    vec![
                        Template { name: "Deliverable", icon: "🚜", body: "**Value:** who benefits, and how\n**Done when:** \n\n**Next action**\n- [ ] \n\n**Blocked by:** \n\nLater: " },
                        Template { name: "Value / savings", icon: "💰", body: "**Value:** \n**Saves:** hours/week, $, or risk avoided\n**Who benefits:** \n**How we'll know:** \n\n- [ ] " },
                    ],
                    common_templates(),
                ]
                .concat(),
                tutorial: r#"### The idea
**Get Manure Done** is the no-nonsense cousin of *Getting Things Done*. Tracking everything isn't the goal; **delivering value** is. Everything else is compost.

1. **Value first.** Every piece of work answers *who benefits, and how?* If nobody can say, it's **Parked**.
2. **Finish before you start.** Keep **Shipping** to about **three** things. Something new only starts when something ships.
3. **One next action.** Everything in Shipping has a concrete next step that starts with a verb.
4. **Unblock or drop.** **Blocked** work gets chased every few days, or cut.
5. **Cut ruthlessly.** Nice-to-haves go to **Parked**, and that's fine.

| | What goes here |
|---|---|
| **Shipping** | the ~3 things delivering value now |
| **Next Up** | valuable work queued behind them, best first |
| **Blocked** | waiting on someone or something |
| **Parked** | ideas, nice-to-haves, reference |

### How it works in Bloom
- Sorting the Scratchpad leads each piece with its **Value:** and pulls out the next action as a to-do.
- **Review** flags Shipping work with no next action or no stated value, a Shipping list that's grown past three, and promises that went quiet.
- Note tips nudge you to write the value and the next action every time.

### The habit
- **Daily:** work only on Shipping. Do the next action, then write the next one.
- **Weekly:** ship or cut something. Promote the most valuable Next Up item only when Shipping has room."#,
            },
            Strategy::Zettelkasten => StrategyGuide {
                key: self,
                name: "Zettelkasten",
                emoji: "🕸️",
                tagline: "A slip-box of small, linked notes: one idea each, connected to others.",
                best_for: "Thinking, research and writing, where ideas build on each other.",
                buckets: vec![
                    Bucket { slug: "slip-box", title: "Slip-box", description: "Permanent notes: one idea each, in your own words, linked to others.", place: "se", limit: None, rests: false },
                    Bucket { slug: "sources", title: "Sources", description: "Literature notes: what a meeting, doc, talk or article said.", place: "ne", limit: None, rests: false },
                ],
                format_rules: "One idea per note. State the idea as a short claim in bold on the first line, then 2 to 4 bullets of reasoning in the author's words. Name related notes as `[[Title]]` only if they are given.",
                review_focus: "orphan notes with no links, and notes holding several ideas that should be split",
                tips: vec![
                    "One idea per note. If you write “also”, it's probably two notes.",
                    "Write the idea as a claim in your own words, not a quote.",
                    "Before saving, ask: what does this connect to?",
                    "Keep it short: under ~300 words.",
                ],
                templates: [
                    vec![
                        Template { name: "Permanent note", icon: "🧠", body: "**Claim:** \n\n- why I think so\n- \n\n**Connects to:** " },
                        Template { name: "Source note", icon: "📚", body: "**Source:** \n\n**What it says**\n- \n\n**What I think**\n- " },
                    ],
                    common_templates(),
                ]
                .concat(),
                tutorial: r#"### The idea
Niklas Luhmann's **Zettelkasten** ("slip-box") is a web of **small notes**, each holding **one idea**, linked to related notes. Value comes from the connections, not the folders.

- **Fleeting notes**: quick captures (the **Scratchpad**). Temporary.
- **Source notes**: what a meeting, doc or article said, briefly (**Sources**).
- **Permanent notes**: one idea, in your own words, linked to others (**Slip-box**).
- **Hubs**: a few beds that act as entry points into a cluster of related notes.

### How it works in Bloom
1. Capture freely in the Scratchpad.
2. Sorting tidies each piece into a single claim plus a few bullets.
3. The Gardener draws **roots** between related notes (see the Garden view).
4. **Review** flags orphans (no connections) and notes covering several ideas, which you can split.

### The habit
- After a meeting or article, write 1 to 3 permanent notes on what *you* think about it.
- Before adding a note, ask: *what does this connect to?*"#,
            },
        }
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn every_strategy_explains_itself() {
        for s in Strategy::ALL {
            let g = s.guide();
            assert!(!g.buckets.is_empty() && g.tutorial.contains("### The habit"), "{}", g.name);
            assert!(g.buckets.iter().all(|b| crate::text::slugify(b.title) == b.slug || b.slug.contains('-')), "{}", g.name);
        }
        assert_eq!(toml::from_str::<std::collections::HashMap<String, Strategy>>("s = \"gfd\"").unwrap()["s"], Strategy::Gfd);
        assert_eq!(toml::from_str::<std::collections::HashMap<String, Strategy>>("s = \"gtd\"").unwrap()["s"], Strategy::Gfd, "older settings still load");
    }
}
