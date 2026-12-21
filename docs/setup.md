# Setting up Bloom Notes on a Mac

## 1. Install the app

### Download it (recommended)

1. Download the `.dmg` from the
   [latest release](https://github.com/mukraish/bloom-notes/releases/latest).
2. Open it and drag **Bloom Notes** to **Applications**.
3. Open Bloom Notes. macOS blocks it the first time, because it isn't signed
   with an Apple Developer ID. Go to **System Settings → Privacy & Security**,
   scroll down, and choose **Open Anyway**. Each new version asks once more.
   If the release notes say it's signed and notarized, skip this step: it
   opens like any other app.

The app is complete: you don't need npm, Node, Rust or Xcode. To update,
download the new version and replace the old one. Your notes and settings are
stored outside the app, so they stay.

### Or build it yourself

You need the Xcode 26 command-line tools, Rust, and Node 22 or newer:

```bash
xcode-select --install
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
brew install node
```

Then:

```bash
git clone https://github.com/mukraish/bloom-notes.git
cd bloom-notes
npm ci
npm run tauri build -- --bundles app,dmg
```

The app is in `src-tauri/target/release/bundle/macos/`, and the `.dmg` in
`bundle/dmg/`. An app you built on your own Mac opens without the warning.

Bloom keeps running in the menu bar when you close its window, so the Gardener
and backups keep working. Quit from the 🌼 menu bar icon.

## 2. Choose the Gardener's AI

Bloom asks when it first opens. Change it any time in **Settings (⌘,) →
Gardener**, or go through the questions again with **Help → Set up Bloom…**.

### On this Mac, with Ollama (private and free)

Nothing you write leaves your Mac. It's best with 16 GB of memory or more; the
two models take about 8 GB of disk.

1. Install [Ollama](https://ollama.com/download) and open it once.
2. In Terminal, download a chat model, and the small model that finds related
   notes:

   ```bash
   ollama pull qwen3.5:9b
   ollama pull nomic-embed-text
   ```
3. In Settings, choose **On this Mac (Ollama)**, and check that it lists
   both models. The bar at the bottom of Bloom says if the Gardener is offline.

Which chat model, from trying them on the same nine notes with known answers
(Apple M4, 16 GB):

| | `qwen3.5:9b` (7.6 GB) | `qwen3.5:4b` (4 GB) | `llama3.2:3b` (2 GB) |
|---|---|---|---|
| Good for | Everything | Naming, filing, to-dos | Naming, filing, to-dos |
| Filed right | 7 of 8 notes | 8 of 8 | 6 of 8 |
| To-dos found | 8 of 8, none made up | 8 of 8, one made up | 8 of 8, one made up |
| Time to tend a note | about 5 s | about 5 s | about 3 s |
| Reports and talking points | Usable after a read-through | Mixes up who owes whom | Thin, mixes up who owes whom |
| Questions answered right | 4 of 4, one with a wrong detail | 2 of 4, one with a false detail | 2 of 4 |

- **16 GB of memory or more:** use `qwen3.5:9b` for everything.
- **8 GB:** use `qwen3.5:4b`, or `llama3.2:3b` if that's too slow. Don't rely
  on the reports or answers of either: they can state the opposite of your
  notes. For those, pick Claude or ChatGPT.

These are small samples, so expect some variation. Any chat model in Ollama
can be picked in Settings, and **⏱ Test** there times it on your Mac.

### With Claude, ChatGPT or another service

This is faster on older Macs, and there's nothing to download. The notes being
worked on are sent to that company, and it bills you for use. A Claude or
ChatGPT subscription is separate from an API key.

1. Create an API key:
   - **Claude**: [platform.claude.com](https://platform.claude.com)
   - **ChatGPT**: [platform.openai.com](https://platform.openai.com)
   - **Another**: any server with an OpenAI-style API, such as OpenRouter or
     one your company runs. You need its address too.
2. In **Settings → Gardener**, choose the service, paste the key, and pick a
   model. The key is kept in your Mac's Keychain, never in a file.

Related notes are always found by `nomic-embed-text` in Ollama. Without Ollama
everything else works, but notes aren't matched by meaning.

### With no AI

Writing, search, to-dos, the calendar and the Garden view still work. Sorting,
tags, suggestions and summaries need the Gardener.

## 3. GitHub backup

1. Create a **private** repo on GitHub, for example `bloom-garden`. Leave it empty.
2. In Settings, paste its URL (`https://github.com/you/bloom-garden.git` or
   `git@github.com:you/bloom-garden.git`).
3. Pick how Bloom signs in to GitHub:
   - **Your normal git sign-in** (an SSH key, or the credential helper that
     GitHub Desktop or `gh auth login` sets up). Nothing more to do.
   - **A token**: create a
     [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
     with access to only that repo and **Contents: Read and write**, and
     paste it in Settings. It's stored in your Keychain.

Bloom commits and pushes every 30 minutes (adjustable), and you can press
**Back up now** in the status bar or the menu bar menu. If the repo already
has commits (from another Mac), Bloom brings them in first. Edits to different parts of a
note are merged. If two Macs changed the same part, both versions are kept and
Today asks which one the note should say.

**Starting on a new Mac?** On the first page of setup, choose **Already have a
Bloom backup? Restore it here**.

### What goes up readable

Git keeps every version of a file, so a note that was readable in the backup once
stays readable in its history. Bloom therefore locks (encrypts) everything until
it's cleared:

- The Gardener on your Mac reads each new or changed note, all of it. With nothing
  sensitive in it, the note goes up readable.
- What looks sensitive stays locked and waits for you in **Settings → Backup &
  privacy**: **It's fine** or **Make private**.
- Not checked yet, for example because the Gardener is off, means locked. An
  online AI is never asked about this, so with one you clear notes yourself.
- Private notes, 1:1s, pictures, the Scratchpad, conversations and what you keep
  about people are always locked.
- Nothing is sent before you've saved a key. Your notes stay ordinary files on
  your Mac.

The check can miss something. Mark a note private when you know it is. Readable
notes keep their details, such as who was at a meeting and their addresses.

- **The key is yours**: choose **Use a key from my password manager** and paste a
  password it made (20 characters or more), or four or more random words. Or let
  Bloom make one: it's shown once, to save, and never again.
- Bloom keeps the key in this Mac's Keychain, to lock each backup without asking.
  It isn't shown anywhere in Bloom. **Change the key** makes a new one; the
  backup is locked again with it, and other Macs need it.
- Without the key, and without this Mac, nobody can open the locked notes.
- **On a new Mac**, use **Restore it here** on the first page of setup, and
  enter the key there.
- **Turning it on doesn't change older backups**: git keeps history. To start
  clean, quit Bloom, move the hidden `.git` folder out of your garden folder,
  create a new empty private repo, and paste its address in Settings. Delete
  the old repo on GitHub once the new backup works.

### Share the repository, read-only

Anyone who can see the repository can read the cleared notes, and only sees how
many locked files there are. Never give out your key: it opens every locked note.

- **Personal GitHub account**: anyone you add to a private repository can also
  change it. [GitHub has no read-only there](https://docs.github.com/en/get-started/learning-about-github/access-permissions-on-github).
- **GitHub organization**: move the repository into one and give people the
  [Read role](https://docs.github.com/en/organizations/managing-user-access-to-your-organizations-repositories/managing-repository-roles/repository-roles-for-an-organization).

They can read it on GitHub, or bring the notes into their own Bloom: **Settings →
Backup & privacy → Open notes someone shared**, with the repository's address.

### Share a copy with its own key

To let someone read certain private notes, use **Settings → Backup & privacy →
Share a copy of your notes**. Pick everything or one topic, tag or person. Private
notes are left out, or locked with a key made for that copy only; send the key
separately. A copy can't be taken back once someone has it and its key.

## 4. Roots

### Google Calendar

Google requires each desktop app to have its own OAuth client:

1. In [Google Cloud Console](https://console.cloud.google.com/), create a
   project (or pick one).
2. **APIs & Services → Library**: enable the **Google Calendar API**.
3. **APIs & Services → OAuth consent screen**: choose *Internal* if you're on
   Google Workspace; otherwise *External* and add yourself as a test user.
   Add the scope `.../auth/calendar.readonly`.
4. **APIs & Services → Credentials → Create credentials → OAuth client ID**,
   type **Desktop app**.
5. Copy the client ID and client secret into Settings, then press
   **Connect Google Calendar**. Your browser opens; sign in and allow access.

Bloom only reads your calendar. The refresh token is kept in the Keychain.

### Jira and Confluence (Atlassian Cloud)

1. Create an API token at
   [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In Settings, enter your Jira URL (`https://your-company.atlassian.net`),
   your Atlassian email, and the token.
3. Confluence uses the same site's `/wiki` and the same token unless you set
   others.

Jira chips then show live status, `@` searches Jira users as well as your
calendar contacts, and pasted Confluence links unfurl into their titles.
