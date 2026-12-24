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
    body: `Notes behave like plants: they start small, grow when you tidy them, need attention or they wilt, bear fruit when the work is done, and eventually rest or go to the archive. The names say how each thing behaves, not just what it is.

- **Note**: one note.
- **Unsorted**: where new notes wait to be sorted.
- **Topic**: a collection of related notes, like a folder. See [Topics and fields](#beds).
- **Field** (or plot): a group of topics.
- **To-do**: a to-do. A finished one has **done**. See [To-dos and blooms](#sprouts).
- **Link**: a connection you choose between two notes: added in the side panel, a [[link]] in either note, or a suggestion you accepted. You can name it (\"depends on\") or remove it. Below your links, **Might be related** lists the Gardener's guesses with what the notes share; they're never saved into a note until you make one a link, and 1:1s and meetings get only a few close ones, so a person who works on everything doesn't tie every note together.
- **Marker**: a tag.
- **Soil**: the context a note was planted in: the meeting, the people, the tickets. See [Roots and soil](#roots).
- **Roots**: your connections to Google Calendar, Jira, Confluence and GitHub.
- **Gardener**: the AI that looks after your notes. See [The Gardener](#gardener).
- **Kept**: things to keep and practice rather than finish. See [Kept](#kept notes).
- **Friction**: friction in your work. See [Review and Friction](#review).
- **Mulch, archive, report**: resting, archiving and reports. See [Mulch, archive and reports](#rest).
- **People**: the people in your notes. **Tags**: tags across topics.
- **Search**: search, and asking questions of your notes.
- **Settings**: settings.`,
  },
  {
    id: "lifecycle",
    icon: "🔄",
    title: "How a note grows",
    question: "How do notes move through the garden?",
    keywords: "lifecycle transition stages flow sorted unsorted move journey",
    body: `A note moves through the garden on its own, and you can move it at any step.

- **1. Written.** You write a note (⌘N): tidy, or a brain dump in any order. It waits in [Unsorted](#seedbed) until it's sorted. If a meeting is on your calendar, the note is filed with that meeting.
- **2. Unsorted.** New notes wait in Unsorted in the sidebar until the Gardener reads them, a couple of minutes after you stop typing.
- **3. Sorted into a topic.** The Gardener names the note, tags it and files it in a [topic](#beds) inside a field, if one fits. If none does, it waits in Unsorted; once a few are waiting, Today offers to suggest new topics, which you approve. Meeting notes go straight to that meeting's or person's topic.
- **4. Growing.** As you add to it and tick off its [to-dos](#sprouts), the plant grows in the [Garden view](#garden): it buds when half its to-dos are done and blooms when all are.
- **5. Needs attention.** Leave it with open to-dos and it turns thirsty, then wilting, then rotting. A nudge asks you to look at it, finish it, or let it go.
- **6. Resting or done.** A quiet note can **rest** (out of the way, wakes when you write in it). A finished or unwanted one goes to the **archive**, where you can restore it. What you learned can go in a **report**, or be **kept** to practice.

Your words are never changed. The Gardener only sets the topic, tags, links and suggestions, and you can override any of them.`,
  },
  {
    id: "seed",
    icon: "🌰",
    title: "Notes",
    question: "What is a note?",
    keywords: "seed note page document file markdown new seed",
    body: `A **note** is a Markdown file in your garden folder, with a little information at the top (its title, topic, tags, the meeting it came from).

- **New note**: ⌘N, or the menu-bar icon. ⌘⇧Space opens one from any app.
- **Title**: the Gardener names it from what you wrote, unless you type a title yourself; yours always wins.
- **Chips**: @people, #tags, dates (type "tomorrow"), Jira keys and links become live chips.
- **Links**: type \`[[\` to link another note. Backlinks show under each note.
- **Priority, reminders and tools**: in the 🧰 tray at the side of a note.

A note with no topic is in [Unsorted](#seedbed). Once sorted, it lives in a [topic](#beds).`,
  },
  {
    id: "seedbed",
    icon: "📝",
    title: "Unsorted and sorting a note",
    question: "What is Unsorted? How do I sort a note into the garden?",
    keywords: "seedbed unsorted inbox scratch scratchpad dump capture brain sort split plant",
    body: `**Unsorted** holds notes the Gardener hasn't filed yet. It's in the sidebar, and it empties itself as the Gardener works.

A **new note** (⌘N) starts in Unsorted, and you can write anything in any order: a brain dump, a call, a list. When you're done, press **🌱 Sort into the garden** at the top of the note. The Gardener splits it into pieces, tidies each one, and suggests where it belongs: an existing note, a new note in a topic, or a new topic. You review the plan and accept it. Planted pieces leave the note; a note that all goes to one place just moves there. **✨ Tidy** first if it's messy: it asks about anything unclear, then organizes it.

A new note you leave without writing anything isn't kept. Starting from a **template** opens a short form first: each blank is a field, with the Gardener's suggestions (✨) taken from the meeting and your last notes in that topic. Change what you like and add it to the note. You can keep typing in the note the whole time. A template added without filling anything in is a **draft** (listed under Drafts) until you choose **Save note**: it's kept safe on disk, but the Gardener won't sort or tidy it before then.`,
  },
  {
    id: "beds",
    icon: "🛏️",
    title: "Topics and fields",
    question: "What is a topic? What is a field or plot?",
    keywords: "bed folder collection project category plot field group organize 1:1s one-on-ones new topic make create add plant",
    body: `A **topic** is a collection of related notes, like a folder: "Q1 planning", "Platform migration". Each topic has a short description the Gardener writes and keeps current.

A **field** (also called a plot) groups topics. How fields are named depends on the [strategy](#strategies) you organize by: for example **Shipping**, **Next Up**, **Blocked** and **Parked**, or **Projects**, **Areas**, **Resources** and **Archive**.

**To make one yourself**, open a note and, on the right under **Planted in**, choose **＋ New topic…** and name it. Otherwise new notes wait in **Unsorted**, and the Gardener suggests a topic for them; on a new garden that starts once there are a few notes.

The Gardener reuses a topic that fits before it starts a new one, and keeps the number of topics small. You can rename, merge or move topics and fields at any time, and meeting notes go straight into their meeting's topic.

**🤝 1:1s** have one topic of their own, listed apart from your fields in the sidebar. Every 1:1, with anyone, goes there, so conversations never crowd your projects and the Gardener never files a project note among them.`,
  },
  {
    id: "strategies",
    icon: "🧭",
    title: "Organizing strategies",
    question: "How are my topics organized? What are Shipping, Next Up and Parked?",
    keywords: "strategy gfd para zettelkasten shipping next up blocked parked projects areas resources archive organize",
    body: `A strategy is the way your garden is arranged. Pick one in **Settings → Organizing**, where each comes with a short tutorial, and the Gardener sorts by it.

- **Shipping / Next Up / Blocked / Parked**: by what you're delivering. Keep Shipping to about three things; everything there needs a next step.
- **Projects / Areas / Resources / Archive**: by how long something lasts.
- **Slip-box / Sources**: one idea per note, linked together.
- **Topics**: one field, a topic per subject.

Switching strategy lets the Gardener propose a re-organization plan, which you review before anything moves.`,
  },
  {
    id: "sprouts",
    icon: "🌱",
    title: "To-dos",
    question: "How do to-dos work?",
    keywords: "sprout bloomed todo to-do task checkbox done finished complete bloom due date",
    body: `A **to-do** is a checkbox line in any note (type \`[] \`). Add a date ("by friday") and it becomes due.

When you tick one, Bloom remembers when. **To-dos** shows what you finished in the last two weeks, and **Everything you finished** keeps the full history.

The list puts what can't wait first, then what's [in focus](#focus). **Waiting on others** and **By person** show who owes whom. Notes you haven't touched in a while, and things you set aside, are folded at the bottom.

The Gardener also spots to-dos you mentioned but didn't write as checkboxes, and suggests them. To-dos from all your notes come together on **To-dos**, **Today** and in the [morning brief](#day).`,
  },
  {
    id: "focus",
    icon: "🎯",
    title: "In focus, not now, went quiet",
    question: "How does Bloom decide what to show first?",
    keywords: "focus attention priority important revive idle later someday no time resources next thing what next heads down parked",
    body: `**What you come back to rises.** Notes and topics you open and work in often, and the notes linked to them, move up in Today, the sidebar, search and To-dos. It fades over a few weeks.

**You decide what's in focus.** On any topic or note:

- **🎯 In focus**: you're on it now. It leads everywhere.
- **⏸ Not now**: you want to do it but don't have the time or people. Say why, and when to ask again if you like. It's folded away, and its to-dos stay out of your lists and reports.
- **Went quiet**: nobody touched it for three weeks. Bloom notices this on its own, folds it away and changes nothing else.

**Today has two sides.** **Heads down** is for when you have no time: only what can't wait and what you're working on. **What's next?** is for when you have room: what's nearly finished, what to pick back up, and what you set aside.

**Pick it back up** brings something idle into focus and shows where you were: the last note, and what's still open.`,
  },
  {
    id: "gardener",
    icon: "🧑‍🌾",
    title: "The Gardener",
    question: "What does the Gardener do?",
    keywords: "gardener almanac ai llm model ollama claude chatgpt tend tending organize assistant",
    body: `The **Gardener** is the AI inside Bloom. It reads your notes to:

- **tidy** them: name, tag and file new notes, link related ones, and suggest to-dos;
- write **summaries** of each field and topic;
- answer questions in **Search**, with links to the notes it used;
- run the **tools** on a note: fill in what's missing, explain, draw a flowchart, draft a recap;
- write [reports](#rest) and the [wrap-up](#day);
- learn **your rhythm** from when you write, to time your daily prompts.

It runs on your Mac with Ollama by default. You can switch it to Claude, ChatGPT or another service in **Settings → Gardener**; your notes are then sent to that provider. It only changes its own fields, never your words. Everything it does on a schedule is listed in [Automations](#automations).`,
  },
  {
    id: "garden",
    icon: "🌻",
    title: "The Garden view and plant health",
    question: "What do the plants in the Garden mean? Why is a plant wilting?",
    keywords: "farm valley plants health thirsty wilting rotting overgrown condition attention",
    body: `**Garden** shows your notes as a farm: each field is fenced, each topic is a row, each note is a plant.

- **Size** grows with how much you've written; new notes start underground.
- **Color** fades from green to brown the longer a note goes without a visit or an edit. Opening it gives it sun; editing it waters it.
- **Flowers and fruit**: a plant buds when half its to-dos are done and blooms when all are.
- **Health**: **thirsty** (open to-dos, no edits for a week), **wilting** (three weeks, or overdue to-dos), **rotting** (two months, or long overdue), **overgrown** (very long or cluttered, or a likely duplicate), **gone to seed** (all done).

Click a plant for its card and what to do. Plants that need you carry a ❗, and the quest log beside the farm lists them.

**Where things sit.** The farm is laid out like a compass, seen from the front: what matters most now is forward and to the right. With Get Manure Done, **Shipping** is front-right, **Next Up** behind it, **Blocked** on the right edge, **Parked** front-left and the **Nursery** (not sorted yet) at the back left. Other strategies follow the same rule (Projects front-right, Areas behind, Resources and Archive to the left). Inside a field, the most relevant topic is the front row; in the sidebar, the most relevant field and topic come first.

**Summaries.** A topic or field opens with what's worth knowing, not a list of its notes: highlights, the value it brings, how people see it, hidden value (the Gardener's own read, so check it), who's part of it, and what to watch or decide. **For** switches to a version for an executive, a manager, an engineer, or sales and customers. Figures that aren't in your notes are left out. 1:1s stay private: no versions for other readers.

**Crowding** depends on the field. Shipping, Next Up and Blocked each hold about three projects; past that, the sign turns orange ("Next Up · 5/3") and Bloom suggests moving the least valuable to Parked. Parked and Archive can hold as much as you like, and notes there don't count toward an overcrowded farm. The Nursery feels crowded past about ten unsorted notes.`,
  },
  {
    id: "rest",
    icon: "🍂",
    title: "Resting, the archive and reports",
    question: "What do resting and archiving do? What is a report?",
    keywords: "mulch compost harvest archive delete rest hide report summary harvest compost mulch restore",
    body: `- **Resting** takes a quiet note off the farm without archiving it. Writing in it wakes it. Good for notes you're not using but might.
- **Archive** puts a note away. You can restore it from **Archive** in the sidebar.
- A **report** is something the Gardener writes from your notes while you carry on: a daily or weekly summary, a status report, a decision log, value and savings, or a one-page brief. Reports are about everything, or about one topic, tag or person, and can run on a schedule in [Automations](#automations). Beside a report, Bloom shows each point next to the line it came from, and which ones it couldn’t match. It compares words, so read the line yourself before you pass a point on.`,
  },
  {
    id: "cuttings",
    icon: "✂️",
    title: "Kept notes and practice",
    question: "What are kept notes?",
    keywords: "cutting keep board cards practice remember spaced repetition flashcards",
    body: `A **kept note** is something to hold on to rather than finish: a saying, a product your company sells, a link, a personal fact. Kept notes are coloured, pinnable cards with labels, reminders and to-dos.

Any kept note, or any point in a note, can be **practiced**: it comes back on its own schedule. Say you've got it and it waits longer next time; say you need more and it's back tomorrow. What's due shows at the top of **Kept** and on Today.`,
  },
  {
    id: "review",
    icon: "🔦",
    title: "Review and Friction",
    question: "What are Review and Friction? What is a loose thread?",
    keywords: "thorn thorns follow up loose threads friction blockers scope creep interruptions",
    body: `**Review** finds what was discussed, decided or promised in your notes but never went anywhere: follow-ups, open to-dos, decisions without an owner. These are **loose threads**.

**Friction** is what gets in the way: scope creep, blockers, interruptions, rework.

Each card lets you turn the item into a to-do, note the ticket it became, snooze it, or let it go.`,
  },
  {
    id: "people",
    icon: "🧑‍🤝‍🧑",
    title: "People and tags",
    question: "How do people and tags work?",
    keywords: "farmer farmers people person contacts themes tags labels topics 1:1 one-on-one talking points follow up prep agenda",
    body: `**People** lists everyone in your notes. Someone joins when you mention them (@name) or take notes in a meeting with them. Each person's page gathers every note, to-do and meeting about them, and one person can go by several names (@Sam, @slee, Sam.Lee).

**Tags** (#hiring) cut across topics: a tag page collects every note with it, wherever it's filed.

**1:1s are conversations**. Open a 1:1 note and choose **🗣 Talking points**: the Gardener drafts them from what you've finished, your work that involves the person, tickets between you and questions left open last time. **🔁 Follow-ups** lists what to check on: open asks either way, quiet threads and overdue items, each linked to the note it came from.

To prepare ahead, open the person on **People** and choose **🗣 Prepare a 1:1**. Bloom starts a new 1:1 note, filed with your earlier ones, already filled in with how things are going for them, what they've been working on, issues that came up, talking points and follow-ups, with room left for their topics and yours.

**Who to ask.** Each person can have a job title, department, manager, duties, what they work on and what to ask them about. Type a subject ("Kafka", "billing") in the search box on People to see who to go to and why, or ask the Gardener in [Ask](#forage). Group people by department, manager or what they work on.

**🏢 Import who's who** fills these in from Slack, a Google Workspace directory, or anything you paste: a spreadsheet, an HR export, an email signature. You see every change first, and blanks never replace what you wrote.

**Find people in my notes** (on the People page, and after every import) reads your notes for people, adds them, and links their names where you wrote them. Names that could be two people are left alone. **Undo all of this** puts everything back, and **Not a person** takes one out for good.`,
  },
  {
    id: "roots",
    icon: "🌳",
    title: "Connections",
    question: "How do I connect my calendar, Jira or GitHub?",
    keywords: "roots soil connections integrations google calendar jira confluence github backup soil context meeting",
    body: `Bloom connects to **Google Calendar** (meetings), **Jira** and **Confluence** (tickets and pages become live chips) and **GitHub** (backup). Set them up in **Settings → Connections**.

The panel beside a note shows its context: the meeting it came from, who was there, the tickets and pages it mentions. That's how meeting notes find the right topic.`,
  },
  {
    id: "day",
    icon: "☀️",
    title: "Your day: morning brief and wrap-up",
    question: "What are the morning brief and the wrap-up?",
    keywords: "morning brief wrap up end of day daily rhythm focus tomorrow standup",
    body: `The Gardener learns when you usually start and finish from when you write, and times two prompts around your day.

- **Morning brief**: the focus you set yesterday, today's meetings, what's due, the notes from your last workday and this week, and what's coming up.
- **End-of-day wrap-up**: what you worked on, filled in for you, with room for context, anything it missed, and tomorrow's focus. It's saved with your reports, and tomorrow's focus returns in the next morning brief.
- **Meeting prep and nudges**: before a meeting, your last notes with those people; after one with no notes, a nudge to jot it down.

Open either from **Today** or the menu-bar icon at any time. Timing and on/off are in [Automations](#automations).`,
  },
  {
    id: "automations",
    icon: "⏱",
    title: "Automations",
    question: "What does Bloom do on its own?",
    keywords: "schedule automatic background tend sync backup reports nudges notifications settings",
    body: `**Settings → ⏱ Automations** lists everything Bloom does on its own, one per line, each with its own switch, schedule, last run and **Run now**:

- **The garden**: tidying, summaries, GitHub backup, resting quiet notes, archiving empty ones.
- **Your day**: the [morning brief and wrap-up](#day), meeting prep, after-meeting nudges, reminders.
- **Nudges**: what needs tidying, practice, loose threads, overdue to-dos, the week ahead, and a **weekly tidy** (off until you turn it on) that finds duplicates, notes that could rest and unlinked mentions.
- **Reports**: daily, weekly and monthly reports about everything, plus any you add for one topic, tag or person (for example a status report for a project every Friday).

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
  - **Likely duplicates**: **Merge** moves everything into the newer note; the older goes to the archive, where you can restore it.
  - **Mentioned but not linked**: **Link** turns the plain name into a link.
  - **Empty** and **thin** notes: **Archive**, or **Keep**.
  - **Could rest**: untouched for two months with nothing left to do. **Rest** takes it off the farm but still searchable.

**Apply all** at the top, or the button on a group, says yes to everything at once; it tells you what will happen and asks first.

Suggestions are kept strict: section names and everyday phrases are never links, a recurring meeting's notes are never duplicates of each other, and a to-do must be something the note says someone will do, not already a checkbox. 1:1s, kept notes, pinned notes and drafts are never weeds.`,
  },
  {
    id: "vines",
    icon: "🪢",
    title: "Links: how notes connect",
    question: "What are links? How do I connect notes?",
    keywords: "vine vines connection connect relationship link bulk edit many reason downstream effects depends on blocks recommended missing",
    body: `A **link** joins two notes. You can say **how** they connect ("depends on", "blocks", "same decision"), **why**, and the **downstream effects**: what happens to one if the other changes or slips.

**🪢 Links** in the sidebar lists them all.

- **Connected**: every link, including [[links]] in your notes. Find them by note, topic or reason, or show only those with no reason yet.
- **Should these connect?**: notes that share a ticket or an uncommon tag, or read very alike, but aren't connected. Say **Connect** or **No**; a no is remembered.

**To change many at once**, tick them, then fill in a kind, reason or effects for all of them. **Draft the blanks** asks the Gardener to read each pair and suggest the words. Nothing changes until you press **Save**.

A [[link]] lives in the note's text, so removing one means editing that note.`,
  },
  {
    id: "ideas",
    icon: "💡",
    title: "Ideas",
    question: "Can the Gardener suggest ideas?",
    keywords: "ideas brainstorm change product best practice future forward looking innovation improve suggestion opportunity risk",
    body: `**💡 Ideas** in the sidebar asks the Gardener to look ahead from what your notes say. Pick a kind: **ideas**, **changes** to how you work, **products** worth building or buying, **best practices** that fit a problem you have, or what's **ahead** to get ready for. Narrow it to a topic, tag or person, or say what it should be about. Your 1:1s are read only if you pick a person.

Each idea says why, gives a first step, and names the notes it came from. **Plant it** makes it a note with the first step as a to-do. **Keep** holds on to it. **No** is remembered, so it won't come back.`,
  },
  {
    id: "agile",
    icon: "🗣",
    title: "Talking points for team meetings",
    question: "How do I get ready for standup, retro or planning?",
    keywords: "agile scrum standup stand-up daily sprint planning review demo retrospective retro refinement grooming backlog talking points meeting",
    body: `**🗣 Talking points** in the sidebar writes what to bring to a **standup**, **sprint planning**, **sprint review**, **retrospective** or **refinement**, for everything or for one topic, tag or person. Keep it as a note, or copy it.

What's done, due and in the way comes straight from your to-dos and [friction](#review). The Gardener adds points from recent notes, each with the note it came from.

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

**On its own**: when another app starts using the microphone, Bloom asks if you want to transcribe. You can have it always start, or never ask, in Settings. It stops when the call does.

**While it runs**, suggestions appear above your note. **Add** puts one in the note; **No** drops it. At the end you look over everything and choose what to keep.

**What's kept**: only outcomes. Audio is never saved. The words are held in memory until the Gardener has read them, then thrown away.

**Where it happens**: speech becomes text on this Mac (macOS 26 or later). In Settings you can choose an outside service instead; audio then goes to them.

**Who said it**: on a call, your microphone is you and the call is everyone else. In a room, Bloom hears one microphone, so it goes by names and says when it isn't clear.

**Telling people is up to you.** Bloom doesn't announce itself, and many places require that everyone on a call knows or agrees.`,
  },
  {
    id: "forage",
    icon: "🔍",
    title: "Search and ask",
    question: "How do I search my notes or ask a question?",
    keywords: "forage search find ask question forage filter conversation chat analysis predict ideas history",
    body: `**Search** (⌘⇧F) searches every note, best match first. Use your own words: you don't need the exact ones. Mix filters into your words: @sam (mentions a person), #hiring (a tag), in:migration (a topic), is:open (has open to-dos).

Ask a question instead, such as "what did we decide about the cutover?", and the Gardener answers from your notes with numbered links to its sources. Your recent searches are kept at the top.

With nothing typed, Search lists the notes you keep coming back to, your recent searches, then **every note, newest first**, to browse. ⌘O opens it too. Type a question like "what is unsorted?" and Bloom's own help shows as well.

**🌿 Ask** (in the sidebar) is for longer conversations: about all your notes, one topic, one person or one tag. Type any question, or start from one grouped by what you need: plan ahead (friction next year, risks, recurring problems), show value (wins, savings), people, and ideas. Answers cite the notes they read and say what's the Gardener's own guess. Below each answer, Bloom shows each point next to the line it came from. You can follow up, pin, rename or delete a conversation, or save an answer as a note.

**Beyond your notes.** When your notes don't have the answer to a general question (what things usually cost, how something is usually done), the Gardener fills in from what it knows, marked **Not from your notes**. Turn that off in Settings → Gardener to keep answers to your notes and connections.

**Charts.** Ask for a chart or graph, or just ask for numbers: when an answer gives three or more amounts to compare (by month, person, quarter), Bloom draws them, with the numbers as a table underneath. Totals and sums like 5 × $30 are worked out by Bloom, not the AI. Over time it's a line; otherwise bars. Every conversation is kept (in \`_conversations\` beside your notes) so you can come back to it; questions asked in Search are kept there too.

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
- \`@\` a person, \`#\` a tag or topic, \`[[\` another note, a Jira key, or a date word like "next fri".
- \`/\` opens commands: /1on1, /meeting, /to-do, /report…
- **⌘N** new note, **⌘O** find a note, **⌘P** commands, **⌘⇧F** Search, **⌘,** Settings, **⌘[ ⌘]** back and forward.
- **⌘⇧Space** anywhere on your Mac: quick capture.

**Hover** a person to see their role, when you last met and what's open between you; hover a [[link]] to read the start of that note without leaving yours.

**✨ Tidy** (/tidy, or the button at the top of the note) reads the whole note as one meeting and writes it again: grouped by subject, repeats merged, the final version kept where something changed, and to-dos, decisions and open questions pulled to the top. First it shows your note with anything unclear underlined in red (\"what he needs\": who?); click one to answer, from likely answers or in your own words. You see it beside what you wrote, with what it did and anything it left out, and nothing changes until you choose **Use this**. ⌘Z puts yours back.

**🧠 Recall**: while you write, the Gardener may show one line from an older note about the same person, ticket or topic, such as a decision you made last month. **Link it** links it; **Dismiss** and it won't show that one again.`,
  },
  {
    id: "privacy",
    icon: "🔒",
    title: "Where your notes live",
    question: "Where are my notes stored? Are they private?",
    keywords: "privacy files folder storage backup github keychain local",
    body: `Your notes are Markdown files in your garden folder (~/BloomGarden by default): open them in any editor. Passwords and tokens are in the macOS Keychain, never in files.

**Private notes.** Notes aren't private unless you say so with **🔒 Make private**; 1:1s count as private by themselves. Private notes stay out of reports, ideas and any online AI. On your Mac they're ordinary files; in the GitHub backup they're locked. When a note looks sensitive (pay, health, a password, something told in confidence) Bloom says so and offers to make it private. An online AI is never asked: then only plain signs are noticed.

**Sharing.** Settings → Backup & privacy → **Share a copy of your notes** makes a folder to send. Private notes are left out, or locked with a key made for that copy, which you send separately. Whoever gets it uses **Open notes someone shared**, which also takes a repository's address. Don't hand out the key to your backup: it opens everything.

With Ollama the Gardener runs on your Mac and nothing leaves it. If it can't be reached, the bottom bar says **Gardener offline** and why; what needs it waits and picks up when it's back. If you choose Claude, ChatGPT or another online service, the notes the Gardener works on are sent to that provider. GitHub backup sends your garden to your own repository, and Git keeps every version for good. So everything goes up **locked** until it's cleared: the Gardener on your Mac reads each note, and only one with nothing sensitive in it becomes readable there. A change is checked again before it goes. What looks sensitive waits for you, in Settings → Backup & privacy. The key that locks it is yours: paste one from your password manager, or let Bloom make one, shown once. Bloom keeps it in your Mac's Keychain and never shows it again; without it and this Mac, nobody can open the locked notes.

You can let others see the repository: they read the cleared notes and nothing of the rest. On a personal GitHub account anyone you add can also change it; for read-only, keep it in a GitHub organization and give them the Read role. On a new Mac, choose **Restore it here** on the first page of setup. If the same note changes on two Macs, Bloom keeps both versions and asks you on Today.`,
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
