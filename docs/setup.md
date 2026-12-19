# Setting up Bloom Notes on a Mac

## 1. Install the app

### Download it (recommended)

1. Download the `.dmg` from the
   [latest release](https://github.com/mukraish/bloom-notes/releases/latest).
2. Open it and drag **Bloom Notes** to **Applications**.
3. Open Bloom Notes. macOS blocks it the first time, because it isn't signed
   with an Apple Developer ID. Go to **System Settings → Privacy & Security**,
   scroll down, and choose **Open Anyway**. Each new version asks once more.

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

Bloom asks when it first opens. Change it any time in **Almanac (⌘,) →
Settings**, or go through the questions again with **Help → Set up Bloom…**.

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
3. In the Almanac, choose **On this Mac (Ollama)**, and check that it lists
   both models. The bar at the bottom of Bloom says if the Gardener is offline.

With 8 GB of memory, try `llama3.2:3b` as the chat model: it's lighter, and
less careful. Any chat model in Ollama can be picked in the Almanac.

### With Claude, ChatGPT or another service

This is faster on older Macs, and there's nothing to download. The notes being
worked on are sent to that company, and it bills you for use. A Claude or
ChatGPT subscription is separate from an API key.

1. Create an API key:
   - **Claude**: [platform.claude.com](https://platform.claude.com)
   - **ChatGPT**: [platform.openai.com](https://platform.openai.com)
   - **Another**: any server with an OpenAI-style API, such as OpenRouter or
     one your company runs. You need its address too.
2. In **Almanac → Settings**, choose the service, paste the key, and pick a
   model. The key is kept in your Mac's Keychain, never in a file.

Related notes are always found by `nomic-embed-text` in Ollama. Without Ollama
everything else works, but notes aren't matched by meaning.

### With no AI

Writing, search, to-dos, the calendar and the Garden view still work. Sorting,
tags, suggestions and summaries need the Gardener.

## 3. GitHub backup

1. Create a **private** repo on GitHub, for example `bloom-garden`. Leave it empty.
2. In the Almanac, paste its URL (`https://github.com/you/bloom-garden.git` or
   `git@github.com:you/bloom-garden.git`).
3. Pick how Bloom signs in to GitHub:
   - **Your normal git sign-in** (an SSH key, or the credential helper that
     GitHub Desktop or `gh auth login` sets up). Nothing more to do.
   - **A token**: create a
     [fine-grained personal access token](https://github.com/settings/personal-access-tokens/new)
     with access to only that repo and **Contents: Read and write**, and
     paste it in the Almanac. It's stored in your Keychain.

Bloom commits and pushes every 30 minutes (adjustable), and you can press
**Back up now** in the status bar or the menu bar menu. If the repo already
has commits (from another Mac), Bloom rebases on them first.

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
5. Copy the client ID and client secret into the Almanac, then press
   **Connect Google Calendar**. Your browser opens; sign in and allow access.

Bloom only reads your calendar. The refresh token is kept in the Keychain.

### Jira and Confluence (Atlassian Cloud)

1. Create an API token at
   [id.atlassian.com/manage-profile/security/api-tokens](https://id.atlassian.com/manage-profile/security/api-tokens).
2. In the Almanac, enter your Jira URL (`https://your-company.atlassian.net`),
   your Atlassian email, and the token.
3. Confluence uses the same site's `/wiki` and the same token unless you set
   others.

Jira chips then show live status, `@` searches Jira users as well as your
calendar contacts, and pasted Confluence links unfurl into their titles.
