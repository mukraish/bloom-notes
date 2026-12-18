// The Field Guide: what Bloom is for, what each garden word means, and how a
// note moves through the garden. Shown on first launch, in the Help menu
// (each topic is a menu item, so macOS Help search finds it) and in ⌘O.
//
// Bodies use a small Markdown subset: paragraphs, "- " bullets, **bold**, and
// [links](#topic-id) to other topics.

export interface GuideTopic {
  id: string;
  icon: string;
  title: string;
  /** The question it answers, as you'd search for it. */
  question: string;
  /** Words people might search with. */
  keywords: string;
  body: string;
}

export const GUIDE: GuideTopic[] = [
  {
    id: "welcome",
    icon: "🌼",
    title: "What Bloom is for",
    question: "What is Bloom Notes?",
    keywords: "purpose about intro start overview why",
    body: `Bloom is a scratch pad for your workday that organizes itself. Open it, type, close it. You don't file anything: the **Gardener** (an AI) sorts what you wrote, names it, tags it, links it to related notes and pulls out the to-dos you mentioned.

Your notes are plain Markdown files on your Mac, so they're yours: readable in any editor, and backed up to your own GitHub repository if you like.

Bloom then helps you use them: a [morning brief and wrap-up](#day) around your day, reminders, reports it writes for you, and nudges when something needs attention.

New here? Read [How a note grows](#lifecycle) and [Why garden names?](#names) first.`,
  },
  {
    id: "names",
    icon: "🪴",
    title: "Why garden names?",
    question: "Why is everything named after a garden?",
    keywords: "vocabulary words terms glossary metaphor naming",
    body: `Notes behave like plants: they start small, grow when you tend them, need attention or they wilt, bear fruit when the work is done, and eventually rest or go to compost. The names say how each thing behaves, not just what it is.

- **Seed**: one note.
- **Seedbed**: where new seeds wait to be sorted.
- **Bed**: a collection of related seeds, like a folder. See [Beds and fields](#beds).
- **Field** (or plot): a group of beds.
- **Sprout**: a to-do. A finished one has **bloomed**. See [Sprouts and blooms](#sprouts).
- **Vine**: a connection you choose between two seeds: added in the side panel, a [[link]] in either note, or a suggestion you accepted. You can name it (\"depends on\") or remove it. Below your vines, **Might be related** lists the Gardener's guesses with what the notes share; they're never saved into a note until you make one a vine, and 1:1s and meetings get only a few close ones, so a person who works on everything doesn't tie every note together.
- **Marker**: a tag.
- **Soil**: the context a seed was planted in: the meeting, the people, the tickets. See [Roots and soil](#roots).
- **Roots**: your connections to Google Calendar, Jira, Confluence and GitHub.
- **Gardener**: the AI that tends your notes. See [The Gardener](#gardener).
- **Cuttings**: things to keep and practice rather than finish. See [Cuttings](#cuttings).
- **Thorns**: friction in your work. See [Review and Thorns](#review).
- **Mulch, compost, harvest**: resting, archiving and reports. See [Mulch, compost and harvests](#rest).
- **Farmers**: the people in your notes. **Themes**: tags across beds.
- **Forage**: search, and asking questions of your notes.
- **Almanac**: settings.`,
  },
  {
    id: "lifecycle",
    icon: "🔄",
    title: "How a note grows",
    question: "How do notes move through the garden?",
    keywords: "lifecycle transition stages flow sorted unsorted move journey",
    body: `A note moves through the garden on its own, and you can move it at any step.

- **1. Planted.** You write a seed (⌘N), or dump thoughts in the [Scratchpad](#seedbed). If a meeting is on your calendar, the seed is planted in that meeting's soil.
- **2. Seedbed.** New seeds wait in the Seedbed list in the sidebar until the Gardener tends them, a couple of minutes after you stop typing.
- **3. Sorted into a bed.** The Gardener names the seed, tags it and files it in a [bed](#beds) inside a field, reusing one that fits or starting a new one. Meeting notes go straight to that meeting's or person's bed.
- **4. Growing.** As you add to it and tick off its [sprouts](#sprouts), the plant grows in the [Garden view](#garden): it buds when half its to-dos are done and blooms when all are.
- **5. Needs attention.** Leave it with open to-dos and it turns thirsty, then wilting, then rotting. A nudge asks you to look at it, finish it, or let it go.
- **6. Resting or done.** A quiet note can go under **mulch** (out of the way, wakes when you write in it). A finished or unwanted one goes to **compost** (archived, restorable). What you learned can become a **harvest** (a report) or a **cutting** (to keep and practice).

Your words are never changed. The Gardener only sets the bed, tags, links and suggestions, and you can override any of them.`,
  },
  {
    id: "seed",
    icon: "🌰",
    title: "Seeds",
    question: "What is a seed?",
    keywords: "note page document file markdown new seed",
    body: `A **seed** is one note: a Markdown file in your garden folder, with a little information at the top (its title, bed, tags, the meeting it came from).

- **New seed**: ⌘N, or the menu-bar icon. ⌘⇧Space opens one from any app.
- **Title**: the Gardener names it from what you wrote, unless you type a title yourself; yours always wins.
- **Chips**: @people, #themes, dates (type "tomorrow"), Jira keys and links become live chips.
- **Links**: type \`[[\` to link another seed. Backlinks show under each note.
- **Priority, reminders and tools**: in the 🧰 tray at the side of a note.

A seed with no bed is in the [Seedbed](#seedbed). Once sorted, it lives in a [bed](#beds).`,
  },
  {
    id: "seedbed",
    icon: "📝",
    title: "The Seedbed and Scratchpad",
    question: "What is the seedbed? What is the scratchpad?",
    keywords: "unsorted inbox scratch dump capture brain",
    body: `The **Seedbed** is your inbox: seeds the Gardener hasn't sorted yet. It's listed in the sidebar, and it empties itself as the Gardener tends.

The **Scratchpad** is for writing anything in any order: a brain dump, a call, a list. When you're done, the Gardener splits it into pieces, tidies each one, and suggests where it belongs: an existing seed, a new seed in a bed, or a new bed. You review the plan and plant it.

A new seed you leave without writing anything isn't kept. Starting from a **template** opens a short form first: each blank is a field, with the Gardener's suggestions (✨) taken from the meeting and your last notes in that bed. Change what you like and insert it. You can keep typing in the note the whole time. A seed started from a template is a **draft** (listed under Drafts) until you choose **Save seed**: it's kept safe on disk, but the Gardener won't sort or tend it before then.`,
  },
  {
    id: "beds",
    icon: "🛏️",
    title: "Beds and fields",
    question: "What is a bed? What is a field or plot?",
    keywords: "folder collection project category plot field group organize 1:1s one-on-ones",
    body: `A **bed** is a collection of related seeds, like a folder: "Q1 planning", "Platform migration". Each bed has a short description the Gardener writes and keeps current.

A **field** (also called a plot) groups beds. How fields are named depends on the [strategy](#strategies) you organize by: for example **Shipping**, **Next Up**, **Blocked** and **Parked**, or **Projects**, **Areas**, **Resources** and **Archive**.

The Gardener reuses a bed that fits before it starts a new one, and keeps the number of beds small. You can rename, merge or move beds and fields at any time, and meeting notes go straight into their meeting's bed.

**🤝 1:1s** have one bed of their own, listed apart from your fields in the sidebar. Every 1:1, with anyone, goes there, so conversations never crowd your projects and the Gardener never files a project note among them.`,
  },
  {
    id: "strategies",
    icon: "🧭",
    title: "Organizing strategies",
    question: "How are my beds organized? What are Shipping, Next Up and Parked?",
    keywords: "strategy gfd para zettelkasten shipping next up blocked parked projects areas resources archive organize",
    body: `A strategy is the way your garden is arranged. Pick one in **Almanac → Organize**, where each comes with a short tutorial, and the Gardener sorts by it.

- **Shipping / Next Up / Blocked / Parked**: by what you're delivering. Keep Shipping to about three things; everything there needs a next step.
- **Projects / Areas / Resources / Archive**: by how long something lasts.
- **Slip-box / Sources**: one idea per note, linked together.
- **Topics**: one field, a bed per subject.

Switching strategy lets the Gardener propose a re-organization plan, which you review before anything moves.`,
  },
  {
    id: "sprouts",
    icon: "🌱",
    title: "Sprouts and blooms",
    question: "What is a sprout? What does bloomed mean?",
    keywords: "todo to-do task checkbox done finished complete bloom due date",
    body: `A **sprout** is a to-do: a checkbox line in any note (type \`[] \`). Add a date ("by friday") and it becomes due.

When you tick it, it has **bloomed**. Bloom remembers when, so you can see what you finished: **Sprouts** shows what bloomed in the last two weeks, and **Everything that bloomed** keeps the full history.

The Gardener also spots to-dos you mentioned but didn't write as checkboxes, and suggests them. Sprouts from all your notes come together on **Sprouts**, **Today** and in the [morning brief](#day).`,
  },
  {
    id: "gardener",
    icon: "🧑‍🌾",
    title: "The Gardener",
    question: "What does the Gardener do?",
    keywords: "ai llm model ollama claude chatgpt tend tending organize assistant",
    body: `The **Gardener** is the AI inside Bloom. It reads your notes to:

- **tend** them: name, tag and file new seeds, link related ones, and suggest to-dos;
- write **summaries** of each field and bed;
- answer questions in **Forage**, with links to the notes it used;
- run the **tools** on a note: fill in what's missing, explain, draw a flowchart, draft a recap;
- write **reports** ([harvests](#rest)) and the [wrap-up](#day);
- learn **your rhythm** from when you write, to time your daily prompts.

It runs on your Mac with Ollama by default. You can switch it to Claude, ChatGPT or another service in **Almanac → Settings**; your notes are then sent to that provider. It only changes its own fields, never your words. Everything it does on a schedule is listed in [Automations](#automations).`,
  },
  {
    id: "garden",
    icon: "🌻",
    title: "The Garden view and plant health",
    question: "What do the plants in the Garden mean? Why is a plant wilting?",
    keywords: "farm valley plants health thirsty wilting rotting overgrown condition attention",
    body: `**Garden** shows your notes as a farm: each field is fenced, each bed is a row, each seed is a plant.

- **Size** grows with how much you've written; new seeds start underground.
- **Color** fades from green to brown the longer a note goes without a visit or an edit. Opening it gives it sun; editing it waters it.
- **Flowers and fruit**: a plant buds when half its sprouts are done and blooms when all are.
- **Health**: **thirsty** (open to-dos, no edits for a week), **wilting** (three weeks, or overdue to-dos), **rotting** (two months, or long overdue), **overgrown** (very long or cluttered, or a likely duplicate), **gone to seed** (all done).

Click a plant for its card and what to do. Plants that need you carry a ❗, and the quest log beside the farm lists them.

**Where things sit.** The farm is laid out like a compass, seen from the front: what matters most now is forward and to the right. With Get Manure Done, **Shipping** is front-right, **Next Up** behind it, **Blocked** on the right edge, **Parked** front-left and the **Nursery** (not sorted yet) at the back left. Other strategies follow the same rule (Projects front-right, Areas behind, Resources and Archive to the left). Inside a field, the most relevant bed is the front row; in the sidebar, the most relevant field and bed come first.

**Summaries.** A bed or field opens with what's worth knowing, not a list of its notes: highlights, the value it brings, how people see it, hidden value (the Gardener's own read, so check it), who's part of it, and what to watch or decide. **For** switches to a version for an executive, a manager, an engineer, or sales and customers. Figures that aren't in your notes are left out. 1:1s stay private: no versions for other readers.

**Crowding** depends on the field. Shipping, Next Up and Blocked each hold about three projects; past that, the sign turns orange ("Next Up · 5/3") and Bloom suggests moving the least valuable to Parked. Parked and Archive can hold as much as you like, and notes there don't count toward an overcrowded farm. The Nursery feels crowded past about ten unsorted notes.`,
  },
  {
    id: "rest",
    icon: "🍂",
    title: "Mulch, compost and harvests",
    question: "What is mulch? What is compost (the archive)? What is a harvest?",
    keywords: "archive delete rest hide report summary harvest compost mulch restore",
    body: `- **Mulch** puts a quiet note to rest: it leaves your active garden but isn't archived. Writing in it wakes it. Good for notes you're not using but might.
- **Compost** archives a note. It leaves the garden and can be restored from **Compost** in the sidebar.
- A **harvest** is a report the Gardener writes from your notes: a daily or weekly summary, a status report, a decision log, value and savings, or a one-page brief. Harvests are about everything, or about one bed, theme or person, and can run on a schedule in [Automations](#automations).`,
  },
  {
    id: "cuttings",
    icon: "✂️",
    title: "Cuttings and practice",
    question: "What is a cutting?",
    keywords: "keep board cards practice remember spaced repetition flashcards",
    body: `A **cutting** is something to hold on to rather than finish: a saying, a product your company sells, a link, a personal fact. Cuttings are coloured, pinnable cards with labels, reminders and to-dos.

Any cutting, or any point in a note, can be **practiced**: it comes back on its own schedule. Say you've got it and it waits longer next time; say you need more and it's back tomorrow. What's due shows at the top of **Cuttings** and on Today.`,
  },
  {
    id: "review",
    icon: "🔦",
    title: "Review and Thorns",
    question: "What are Review and Thorns? What is a loose thread?",
    keywords: "follow up loose threads friction blockers scope creep interruptions",
    body: `**Review** finds what was discussed, decided or promised in your notes but never went anywhere: follow-ups, open to-dos, decisions without an owner. These are **loose threads**.

**Thorns** are friction: scope creep, blockers, interruptions, rework.

Each card lets you turn the item into a to-do, note the ticket it became, snooze it, or let it go.`,
  },
  {
    id: "people",
    icon: "🧑‍🤝‍🧑",
    title: "Farmers and themes",
    question: "Who are Farmers? What are themes?",
    keywords: "people person contacts themes tags labels topics 1:1 one-on-one talking points follow up prep agenda",
    body: `**Farmers** are the people in your garden. Someone joins when you mention them (@name) or take notes in a meeting with them. Each person's page gathers every note, to-do and meeting about them, and one person can go by several names (@Sam, @slee, Sam.Lee).

**Themes** (#hiring) cut across beds: a theme page collects every note with it, wherever it's filed.

**1:1s are conversations, not projects**, so Bloom doesn't ask them for a value or a next action. Open a 1:1 note and choose **🗣 Talking points**: the Gardener drafts them from what you've finished, your work that involves the person, tickets between you and questions left open last time. **🔁 Follow-ups** lists what to check on: open asks either way, quiet threads and overdue items, each linked to the note it came from.

To prepare ahead, open the person on **Farmers** and choose **🗣 Prepare a 1:1**. Bloom starts a new 1:1 note, filed with your earlier ones, already filled in with how things are going for them, what they've been working on, issues that came up, talking points and follow-ups, with room left for their topics and yours.

**Who to ask.** Each person can have a job title, department, manager, duties, what they work on and what to ask them about. Type a subject ("Kafka", "billing") in the search box on Farmers to see who to go to and why, or ask the Gardener in [Ask](#forage). Group people by department, manager or what they work on.

**🏢 Import who's who** fills these in from Slack, a Google Workspace directory, or anything you paste: a spreadsheet, an HR export, an email signature. You see every change first, and blanks never replace what you wrote.`,
  },
  {
    id: "roots",
    icon: "🌳",
    title: "Roots and soil",
    question: "What are roots? What is soil?",
    keywords: "connections integrations google calendar jira confluence github backup soil context meeting",
    body: `**Roots** are Bloom's connections: **Google Calendar** (meetings), **Jira** and **Confluence** (tickets and pages become live chips) and **GitHub** (backup). Set them up in **Almanac → Settings**.

**Soil** is the context a seed was planted in: the meeting it came from, who was there, the tickets and pages it mentions. Soil is how meeting notes find the right bed, and it shows in the panel beside each note.`,
  },
  {
    id: "day",
    icon: "☀️",
    title: "Your day: morning brief and wrap-up",
    question: "What are the morning brief and the wrap-up?",
    keywords: "morning brief wrap up end of day daily rhythm focus tomorrow standup",
    body: `The Gardener learns when you usually start and finish from when you write, and times two prompts around your day.

- **Morning brief**: the focus you set yesterday, today's meetings, what's due, the notes from your last workday and this week, and what's coming up.
- **End-of-day wrap-up**: what you worked on, filled in for you, with room for context, anything it missed, and tomorrow's focus. It's saved with your harvests, and tomorrow's focus returns in the next morning brief.
- **Meeting prep and nudges**: before a meeting, your last notes with those people; after one with no notes, a nudge to jot it down.

Open either from **Today** or the menu-bar icon at any time. Timing and on/off are in [Automations](#automations).`,
  },
  {
    id: "automations",
    icon: "⏱",
    title: "Automations",
    question: "What does Bloom do on its own?",
    keywords: "schedule automatic background tend sync backup reports nudges notifications settings",
    body: `**Almanac → ⏱ Automations** lists everything Bloom does on its own, one per line, each with its own switch, schedule, last run and **Run now**:

- **The garden**: tending, summaries, GitHub backup, resting quiet notes, composting empty ones.
- **Your day**: the [morning brief and wrap-up](#day), meeting prep, after-meeting nudges, reminders.
- **Nudges**: what needs tending, practice, loose threads, overdue to-dos, the week ahead, and a **weekly tidy** (off until you turn it on) that finds duplicates, notes that could rest and unlinked mentions.
- **Reports**: daily, weekly and monthly reports about everything, plus any you add for one bed, theme or person (for example a status report for a project every Friday).

**Where results go.** A notification tells you when something ran, and what it found waits in [📬 From the Gardener](#from-gardener) until you deal with it, so a missed notification doesn't matter.`,
  },
  {
    id: "from-gardener",
    icon: "📬",
    title: "From the Gardener",
    question: "Where do suggestions and automation results go?",
    keywords: "inbox suggestions weeds pull weeds cleanup duplicates empty thin merge rest mulch unlinked link weekly tidy results approve reject accept dismiss",
    body: `**📬 From the Gardener** (in the sidebar, with a count) is the one place for everything the Gardener proposes. Nothing changes until you say yes, and a no is remembered, so the same suggestion doesn't come back.

- **Ran for you**: what automations found, like the Weekly tidy or a report. **Open** goes to it; **Done** clears it.
- **To-dos the Gardener noticed**: things your notes say you'll do. **Add** puts a checkbox in the note.
- **🌾 Pull weeds**, the health check for all your notes:
  - **Likely duplicates**: **Merge** moves everything into the newer note; the older goes to compost, where you can restore it.
  - **Mentioned but not linked**: **Link** turns the plain name into a link (a vine).
  - **Empty** and **thin** notes: **Compost**, or **Keep**.
  - **Could rest**: untouched for two months with nothing left to do. **Rest** puts it under mulch, off the farm but still searchable.

**Apply all** at the top, or the button on a group, says yes to everything at once; it tells you what will happen and asks first.

Suggestions are kept strict: section names and everyday phrases are never links, a recurring meeting's notes are never duplicates of each other, and a to-do must be something the note says someone will do, not already a checkbox. 1:1s, cuttings, pinned notes and drafts are never weeds.`,
  },
  {
    id: "vines",
    icon: "🪢",
    title: "Vines: how notes connect",
    question: "What are vines? How do I connect notes?",
    keywords: "connection connect relationship link bulk edit many reason downstream effects depends on blocks recommended missing",
    body: `A **vine** joins two notes. You can say **how** they connect ("depends on", "blocks", "same decision"), **why**, and the **downstream effects**: what happens to one if the other changes or slips.

**🪢 Vines** in the sidebar lists them all.

- **Connected**: every vine, including [[links]] in your notes. Find them by note, bed or reason, or show only those with no reason yet.
- **Should these connect?**: notes that share a ticket or an uncommon theme, or read very alike, but aren't connected. Say **Connect** or **No**; a no is remembered.

**To change many at once**, tick them, then fill in a kind, reason or effects for all of them. **Draft the blanks** asks the Gardener to read each pair and suggest the words. Nothing changes until you press **Save**.

A [[link]] lives in the note's text, so removing one means editing that note.`,
  },
  {
    id: "ideas",
    icon: "💡",
    title: "Ideas",
    question: "Can the Gardener suggest ideas?",
    keywords: "ideas brainstorm change product best practice future forward looking innovation improve suggestion opportunity risk",
    body: `**💡 Ideas** in the sidebar asks the Gardener to look ahead from what your notes say. Pick a kind: **ideas**, **changes** to how you work, **products** worth building or buying, **best practices** that fit a problem you have, or what's **ahead** to get ready for. Narrow it to a bed, theme or person, or say what it should be about. Your 1:1s are read only if you pick a person.

Each idea says why, gives a first step, and names the notes it came from. **Plant it** makes it a note with the first step as a to-do. **Keep** holds on to it. **No** is remembered, so it won't come back.`,
  },
  {
    id: "agile",
    icon: "🗣",
    title: "Talking points for team meetings",
    question: "How do I get ready for standup, retro or planning?",
    keywords: "agile scrum standup stand-up daily sprint planning review demo retrospective retro refinement grooming backlog talking points meeting",
    body: `**🗣 Talking points** in the sidebar writes what to bring to a **standup**, **sprint planning**, **sprint review**, **retrospective** or **refinement**, for everything or for one bed, theme or person. Keep it as a note, or copy it.

What's done, due and in the way comes straight from your to-dos and [thorns](#review). The Gardener adds points from recent notes, each with the note it came from.

Inside a note, **🧰 Tools → Ask the Gardener** has the same ones, ready to insert.

Your 1:1s are never used for these: what's said there isn't for the team.`,
  },
  {
    id: "transcribe",
    icon: "🎙",
    title: "Transcribing meetings",
    question: "Can Bloom transcribe a meeting?",
    keywords: "transcribe transcription speech to text microphone mic record recording call zoom teams meet listen voice audio minutes outcomes privacy consent",
    body: `Bloom can listen to a meeting and note what came out of it: **what you agreed to, what others agreed to, what was decided and what's still open**. It's off until you turn it on.

**To start it yourself**: press **🎙 Transcribe** in a meeting note (or in any note's 🧰 Tools), choose **Transcribe** in the menu-bar icon, or type it in ⌘O → commands. **Stop** is in the strip at the top.

**On its own**: when another app starts using the microphone, Bloom asks if you want to transcribe. You can have it always start, or never ask, in the Almanac. It stops when the call does.

**While it runs**, suggestions appear above your note. **Add** puts one in the note; **No** drops it. At the end you look over everything and choose what to keep.

**What's kept**: only outcomes. Audio is never saved. The words are held in memory until the Gardener has read them, then thrown away.

**Where it happens**: speech becomes text on this Mac (macOS 26 or later). In the Almanac you can choose an outside service instead; audio then goes to them.

**Who said it**: on a call, your microphone is you and the call is everyone else. In a room, Bloom hears one microphone, so it goes by names and says when it isn't clear.

**Telling people is up to you.** Bloom doesn't announce itself, and many places require that everyone on a call knows or agrees.`,
  },
  {
    id: "forage",
    icon: "🔍",
    title: "Forage: search and ask",
    question: "How do I search my notes or ask a question?",
    keywords: "search find ask question forage filter conversation chat analysis predict ideas history",
    body: `**Forage** (⌘⇧F) searches every note. Mix filters into your words: @sam (mentions a person), #hiring (a theme), in:migration (a bed), is:open (has open to-dos).

Ask a question instead, such as "what did we decide about the cutover?", and the Gardener answers from your notes with numbered links to its sources. Your recent searches are kept at the top.

To jump to a note by name, use **Open a note** (⌘O).

**🌿 Ask** (in the sidebar) is for longer conversations: about the whole farm, one bed, one person or one theme. Type any question, or start from one grouped by what you need: plan ahead (friction next year, risks, recurring problems), show value (wins, savings), people, and ideas. Answers cite the notes they read and say what's the Gardener's own guess. You can follow up, pin, rename or delete a conversation, or save an answer as a note. Every conversation is kept (in \`_conversations\` beside your notes) so you can come back to it; questions asked in Forage are kept there too.

In a note, **Ask the Gardener** has a box for any question about that note, a few common ones to pick from, and your earlier conversations about it.`,
  },
  {
    id: "writing",
    icon: "⌨️",
    title: "Writing and shortcuts",
    question: "How do I format notes? What are the shortcuts?",
    keywords: "markdown formatting bold keyboard shortcuts slash commands chips dates",
    body: `Notes format as you type, like Slack, and save as Markdown.

- \`*bold*\` or \`**bold**\`, \`_italic_\`, \`# \` for a heading, \`- \` for a list, \`[] \` for a to-do.
- \`@\` a person, \`#\` a theme or bed, \`[[\` another note, a Jira key, or a date word like "next fri".
- \`/\` opens commands: /1on1, /meeting, /sprout, /harvest…
- **⌘N** new seed, **⌘O** open a note, **⌘P** commands, **⌘⇧F** Forage, **⌘,** Almanac, **⌘[ ⌘]** back and forward.
- **⌘⇧Space** anywhere on your Mac: quick capture.

**Hover** a person to see their role, when you last met and what's open between you; hover a [[link]] to read the start of that note without leaving yours.

**✨ Tidy** (/tidy, or the button on the Scratchpad) fixes spelling, grammar and punctuation. You see every change, word by word, and nothing changes until you choose **Accept fixes**. Your words, links, people and code stay as they are.

**🧠 Recall**: while you write, the Gardener may show one line from an older note about the same person, ticket or topic, such as a decision you made last month. **Link it** makes it a vine; **Dismiss** and it won't show that one again.`,
  },
  {
    id: "privacy",
    icon: "🔒",
    title: "Where your notes live",
    question: "Where are my notes stored? Are they private?",
    keywords: "privacy files folder storage backup github keychain local",
    body: `Your notes are Markdown files in your garden folder (~/BloomGarden by default): open them in any editor. Passwords and tokens are in the macOS Keychain, never in files.

With Ollama the Gardener runs on your Mac and nothing leaves it. If it can't be reached, the bottom bar says **Gardener offline** and why; what needs it waits and picks up when it's back. If you choose Claude, ChatGPT or another online service, the notes the Gardener works on are sent to that provider. GitHub backup sends your garden to your own repository.`,
  },
];

export function guideTopic(id: string): GuideTopic | undefined {
  return GUIDE.find((t) => t.id === id);
}

/** Topics matching a search, best first. */
const FILLER = new Set(["what", "is", "a", "an", "the", "are", "do", "does", "how", "i", "my", "of", "to", "why", "who"]);

export function searchGuide(q: string): GuideTopic[] {
  const all = q.toLowerCase().split(/[^a-z0-9-]+/).filter(Boolean);
  const words = all.filter((w) => !FILLER.has(w));
  if (!words.length) return all.length ? GUIDE.filter((t) => t.question.toLowerCase().includes(q.toLowerCase().trim())) : GUIDE;
  const whole = (text: string, w: string) => new RegExp(`\\b${w.replace(/[-]/g, "\\-")}s?\\b`).test(text);
  const scored = GUIDE.map((t) => {
    const title = `${t.title} ${t.question}`.toLowerCase();
    const rest = `${t.keywords} ${t.body}`.toLowerCase();
    let score = 0;
    for (const w of words) {
      if (whole(title, w)) score += 6;
      else if (title.includes(w)) score += 3;
      else if (whole(t.keywords, w)) score += 2;
      else if (rest.includes(w)) score += 1;
      else return { t, score: -1 };
    }
    return { t, score };
  });
  return scored.filter((x) => x.score > 0).sort((a, b) => b.score - a.score).map((x) => x.t);
}

/** Seen once: first launch opens the guide, then it's only on request. */
export const GUIDE_SEEN_KEY = "bloom-guide-seen";
