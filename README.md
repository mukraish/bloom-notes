# 🌼 Bloom Notes

A low-friction scratch pad for your workday. Open it, type, close it. An AI,
the **Gardener**, organizes what you wrote: it files meeting notes under
the right 1:1 or meeting, links related notes, spots the to-dos you didn't
write down, and backs everything up to your private GitHub repo.

Your notes are plain Markdown files on your Mac, and your keys live in the
macOS Keychain. By default the Gardener runs on your Mac too, with
[Ollama](https://ollama.com), so nothing you write leaves it. You can choose
Claude, ChatGPT or another service instead.

## Install

**1. Get the app.** Download the `.dmg` from the
[latest release](https://github.com/mukraish/bloom-notes/releases/latest), open
it, and drag **Bloom Notes** to **Applications**. There is nothing else to
install: no npm, Node or Rust.

**2. Open it.** macOS blocks it the first time, because it isn't signed with an
Apple Developer ID. Go to **System Settings → Privacy & Security**, scroll
down, and choose **Open Anyway**. (A release whose notes say it's signed and
notarized opens without this.)

**3. Pick the Gardener's AI.** Bloom asks when it first opens:

| | What you need | Where your notes go |
|---|---|---|
| **On this Mac** (Ollama) | [Install Ollama](https://ollama.com/download), then run the two commands below | Nowhere |
| **Claude, ChatGPT or another service** | An API key from that service, which bills you for use | The notes being worked on are sent to it |

```bash
ollama pull qwen3.5:9b
ollama pull nomic-embed-text
```

Bloom also works with no AI: you can write, search and track to-dos, and add
one later.

Runs on Macs with Apple Silicon (M1 or later) and macOS 12 or later. On an
Intel Mac, use [0.1.2](https://github.com/mukraish/bloom-notes/releases/tag/v0.1.2),
the last version for Intel. Transcribing meetings on your Mac needs macOS 26. The
[setup guide](docs/setup.md) has the details, how to build it yourself, and how
to connect GitHub, Google Calendar, Jira and Confluence.

## What things are called

The app uses plain names: **notes**, **topics**, **to-dos**, **Unsorted**,
**Search**, **People**, **Links**, **Tags**, **Friction**, **Reports**,
**Archive** and **Settings**. Two garden words stay: the **Gardener** is the AI
that names, files and links your notes, and the **Garden** is all your notes,
also drawn as a farm. The code and the files on disk still use the older names:
seed (note), bed (topic), plot (a group of topics), sprout (to-do), vine (link),
harvest (report), compost (archive), farmer (person), thorn (friction),
roots (connections).

## What Bloom shows first

- **What you come back to rises**, along with the notes linked to it.
- **🎯 In focus** and **⏸ Not now** are yours to set on any topic or note. *Not
  now* is for what you want to do but can't yet; it's folded away with your reason.
- **Went quiet** is what nobody touched for three weeks. **Pick it back up**
  shows where you were.
- **Today** has two sides: **Heads down** when you have no time, and **What's
  next?** when you're looking for something to take up.

## Writing: Markdown that formats as you type, like Slack

The editor shows rich text, and saves standard Markdown.

| Type | Get |
|---|---|
| `*bold*` or `**bold**`, `_italic_`, `~strike~`, `` `code` `` | Formatting (Slack-style `*bold*` can be turned off in Settings) |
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
| ⌘N, ⌘O, ⌘P, ⌘⇧F, ⌘⇧D, ⌘, | New note, open a note by name, command palette, Search (& ask), today's daily note, Settings |
| ⌘[ / ⌘] | Back / forward (also the ← → at the top, and your mouse's side buttons) |
| `[[` | Link another note (Obsidian-style); backlinks show under each note |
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
2. **A couple of minutes after you stop typing**, the Gardener reads
   it, names it, adds tags, files it into a topic you already have if one
   fits, and suggests to-dos you mentioned but didn't check off.
3. **New topics come from organizing.** When a few notes are waiting in
   Unsorted, choose **🧭 Organize these**: the Gardener proposes a few topics, and
   nothing moves until you apply it.
4. **Your edits always win.** The Gardener only changes its own fields
   (topic, tags, links, suggestions), never your words.

## The Garden view: a farm of ideas

🌻 **Garden** shows your whole garden as one animated farm. Each plot is a
fenced field with a signpost, and each bed is a row marked by a plaque.

- **Above and below ground:** flourishing seeds stand tall above ground. New
  ones grow underground as a seed, then a bulb with roots, and break the
  surface as you add to them.
- **Colour means attention:** a plant fades from green to brown the longer it
  goes without a visit or an edit. Opening a seed gives it sunlight (a warm
  shimmer) and editing waters it (a little rain cloud), which turns it green
  again.
- **Flowers and fruit:** a seed buds when half its sprouts are done and
  blooms when they all are, and each finished sprout hangs on it as fruit.
- **Health:**
  - *Thirsty*: open sprouts, no edits for a week.
  - *Wilting*: drooping and brown, after three weeks or with overdue sprouts.
  - *Rotting*: grows a toadstool and drops leaves, after two months or with
    long-overdue sprouts.
  - *Overgrown*: tangled vines and weeds, when a seed is very long, cluttered
    with finished sprouts, or a likely duplicate.
  - *Gone to seed*: everything is done and it turns into a dandelion.
- **Things move:** plants sway, butterflies visit flowers, clouds drift, and a
  worm crosses the soil. Motion turns off if your Mac's "Reduce motion"
  setting is on.

Click a plant for its card: stage, health, sunlight and water meters, fruit
count, and what to do. The scroll wheel pans across a large farm. Filter by
**Needs attention** or **Flourishing** to dim the rest.

**Nudges.** Plants that need you carry a bouncing ❗. The **To tend** quest
log beside the farm lists each nudge with one-click actions, and once a day
a desktop notification sums them up:

> You haven't watered “Vendor contract renewal” in a month. It's wilting with
> 3 open sprouts. Should it get some sunlight, or be pulled from the garden?
>
> “Architecture notes” is overgrown (about 2,400 words). Should it be pruned?
> I can split it into 3 seeds, one per section.

The actions are:
- *Give it sunlight*: open the seed.
- *Pull it*: compost it.
- *Prune into sections*: split it into one seed per `##` heading.
- *Pick the fruit*: clear its finished sprouts.
- *Later*: snooze the nudge for a week.

## Garden personas

The **What kind of garden is this?** setting tells the Gardener how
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

## Development

See [CONTRIBUTING.md](CONTRIBUTING.md) for how changes are tested and released.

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
| `src/components/` | Sidebar, Soil panel, the farm (`FarmScene.tsx`, `GardenView.tsx`), Sprouts, Forage, Almanac |
| `src/lib/mock.ts` | The in-browser stand-in backend used by `npm run dev` |
| `src-tauri/src/garden.rs` | Seed files on disk |
| `src-tauri/src/index.rs` | SQLite search, sprouts, people, embeddings |
| `src-tauri/src/gardener.rs` | Tending, harvests, the schedule |
| `src-tauri/src/health.rs` | Plant stages, health and nudges |
| `src-tauri/src/persona.rs` | Garden personas |
| `src-tauri/src/roots/` | Google Calendar, Jira, Confluence |
| `src-tauri/src/sync.rs` | Git backup |
