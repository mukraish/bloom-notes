# 🌼 Bloom Notes

A low-friction scratch pad for your workday. Open it, type, close it. A local
LLM, the **Gardener**, organizes what you wrote: it files meeting notes under
the right 1:1 or meeting, links related notes, spots the to-dos you didn't
write down, and backs everything up to your private GitHub repo.

Everything stays on your Mac. The Gardener runs on [Ollama](https://ollama.com),
your notes are plain Markdown files, and your tokens live in the macOS Keychain.

## The vocabulary

| You see | It means |
|---|---|
| **Seed** | A single note |
| **Seedbed** | The page you type into, and the area for seeds not sorted yet |
| **Bed** | A collection of related seeds (a folder): "1:1 · Sarah Chen", "Q1 Planning" |
| **Plot** | A group of beds: 1:1s, Meetings, Projects, Topics |
| **Soil** | The context a seed was planted in: the meeting, attendees, Jira tickets, Confluence pages |
| **Roots** | Connections to Google Calendar, Jira and Confluence |
| **Gardener** | The local LLM that sorts, tags and links your seeds |
| **Tending** | The Gardener's background pass over new and changed seeds |
| **Vines** | Links between related seeds |
| **Sprouts** | To-dos (`- [ ]` lines); a finished one has **bloomed** |
| **Markers** | Tags |
| **Forage** | Search |
| **Harvest** | A weekly summary the Gardener writes |
| **Compost** | Archive |
| **Garden** | All your seeds: the folder and its GitHub backup |
| **Almanac** | Settings |

## Writing: Markdown that formats as you type, like Slack

The editor shows rich text, and saves standard Markdown.

| Type | Get |
|---|---|
| `*bold*` or `**bold**`, `_italic_`, `~strike~`, `` `code` `` | Formatting (Slack-style `*bold*` can be turned off in the Almanac) |
| `# `, `## `, `- `, `1. `, `> `, ` ``` `, `---` | Headings, lists, quotes, code blocks, dividers |
| `[] ` | A sprout (to-do) |
| `@sar…` | A person chip, from your calendar and Jira |
| `#q1…` | A link to a bed; pick "Plant a new bed" to make one |
| `PLAT-1234` and a space, or a pasted Jira link | A live Jira chip with the ticket's status |
| A pasted Confluence link | Unfurls into the page's title |
| `today`, `tomorrow`, `next fri`, `next week` | A date chip (Backspace right after turns it back into text) |
| `:fire:` | 🔥 |
| `/` | Commands: `/1on1`, `/meeting`, `/sprout`, `/link-meeting`, `/tend`, `/harvest`… |
| ⌘B ⌘I ⌘⇧X ⌘K | Bold, italic, strikethrough, link |
| ⌘N, ⌘P, ⌘, | New seed, Forage, Almanac |
| ⌘⇧Space (anywhere) | Quick capture: opens a new seed from any app |

Chips are stored as ordinary Markdown links, so files read fine on GitHub:
`[@Sarah Chen](person:sarah@acme.com)`, `[PLAT-1234](jira:PLAT-1234)`,
`[Dec 19, 2026](date:2026-12-19)`, `[#q1-planning](bed:q1-planning)`.

## How your notes get organized

1. **When you start a seed during a meeting**, Bloom checks your calendar and
   plants it in that meeting's soil. A 1:1 (two people) goes straight into
   that person's bed under **1:1s**. A recurring meeting gets its own bed
   under **Meetings**. The **Today** page lists today's meetings with a
   "Take notes" button for each.
2. **A couple of minutes after you stop typing**, the Gardener tends the
   seed: it picks a bed for unsorted seeds (preferring existing ones), adds
   markers, suggests sprouts for to-dos you mentioned but didn't check off,
   and grows vines to related seeds using embeddings.
3. **Your edits always win.** The Gardener only changes its own fields
   (bed, markers, vines, suggestions), never your words.

## The Garden view

🌻 **Garden** shows every seed as a plant in its bed.

- **Growth:** seed → seedling → sprouting → growing → budding → bloomed, from
  how much is written and how many of its sprouts are done.
- **Sunlight:** opening a seed lights it up; the glow fades over two weeks.
- **Water:** editing a seed waters it; the soil dries over three weeks.
- **Health:** *thirsty* (open sprouts, a week without edits), *wilting* (three
  weeks, or overdue sprouts), *rotting* (two months, or long overdue),
  *overgrown* (very long, cluttered with finished sprouts, or a likely
  duplicate), *gone to seed* (all done), *dormant* (resting, nothing to do).

**Nudges** sit at the top of the Garden view, and once a day as a desktop
notification. Each has one-click actions:

> You haven't watered “Vendor contract renewal” in a month. It's wilting with
> 3 open sprouts. Should it get some sunlight, or be pulled from the garden?
>
> “Architecture notes” is overgrown (about 2,400 words). Should it be pruned?
> I can split it into 3 seeds, one per section.

Actions include opening the seed, composting it, pruning it into one seed per
`##` section, clearing finished sprouts, and snoozing the nudge for a week.

## Garden personas

The Almanac's **What kind of garden is this?** setting tells the Gardener how
to organize. **Business** organizes around people, meetings, projects and
decisions. **Life** (journal, workouts, food, events) is sketched in
`src-tauri/src/persona.rs` and is disabled in the UI until it's built out.

## The garden on disk

```text
~/BloomGarden/
  README.md
  seedbed/                                 seeds not sorted yet
  plots/one-on-ones/sarah-chen/_bed.md     what the bed is about
  plots/one-on-ones/sarah-chen/2026-12-17-hiring-and-migration-x7k2qp.md
  plots/meetings/weekly-platform-sync/…
  harvests/…
  compost/…
```

Each seed is Markdown with YAML frontmatter:

```markdown
---
id: 01JFB3W8M1X7K2QPZ9N4R5T6V8
title: Hiring and migration
created: 2026-12-17T14:30:12-05:00
updated: 2026-12-17T14:52:40-05:00
plot: one-on-ones
bed: sarah-chen
markers: [hiring, migration]
soil:
  event: { title: Sarah / Me 1:1, start: …, attendees: [{ name: Sarah Chen, email: sarah@acme.com }] }
  jira: [PLAT-1234]
vines: [01JF9…]
tended: 2026-12-17T14:55:03-05:00
---

## Hiring
- Two senior candidates in the loop
- [ ] Send [@Sarah Chen](person:sarah@acme.com) the leveling doc by [Dec 19, 2026](date:2026-12-19)
```

The search index (`~/Library/Application Support/bloom-notes/index.sqlite3`)
is a cache rebuilt from these files, so it is never backed up. Settings are in
`~/Library/Application Support/bloom-notes/almanac.toml`.

## Setup

See **[docs/setup.md](docs/setup.md)** for:
1. installing and building the app;
2. installing Ollama and the two models;
3. the GitHub backup repo;
4. connecting Google Calendar, Jira and Confluence.

## Development

```bash
npm install
npm run tauri dev      # the desktop app, with hot reload
npm run dev            # just the UI in a browser, with a sample garden (no backend)
npm test               # editor and Markdown tests
cd src-tauri && cargo test   # backend tests
```

| Where | What |
|---|---|
| `src/editor/` | The Seedbed editor: TipTap extensions, chips, `/` commands, Markdown conversion |
| `src/components/` | Sidebar, Soil panel, Garden view, Sprouts, Forage, Almanac |
| `src/lib/mock.ts` | The in-browser stand-in backend used by `npm run dev` |
| `src-tauri/src/garden.rs` | Seed files on disk |
| `src-tauri/src/index.rs` | SQLite search, sprouts, people, embeddings |
| `src-tauri/src/gardener.rs` | Tending, harvests, the schedule |
| `src-tauri/src/health.rs` | Plant stages, health and nudges |
| `src-tauri/src/persona.rs` | Garden personas |
| `src-tauri/src/roots/` | Google Calendar, Jira, Confluence |
| `src-tauri/src/sync.rs` | Git backup |
