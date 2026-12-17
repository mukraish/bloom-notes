# Setting up Bloom Notes on a Mac

## 1. Build and install the app

You need the Xcode command-line tools, Rust and Node 20 or newer.

```bash
xcode-select --install
```

```bash
curl --proto '=https' --tlsv1.2 -sSf https://sh.rustup.rs | sh
```

```bash
brew install node
```

Then, from this repo:

```bash
npm install
```

```bash
npm run tauri build
```

The app is at `src-tauri/target/release/bundle/macos/Bloom Notes.app`, with a
`.dmg` next to it in `bundle/dmg/`. Drag it to Applications.

You can also download a build from GitHub instead: the **Build macOS app**
workflow (Actions tab → Build macOS app → Run workflow) produces a `.dmg`.
Builds aren't signed, so the first time you open the app, right-click it and
choose **Open**. Signing and notarizing for other people needs an Apple
Developer account.

Bloom keeps running in the menu bar when you close its window, so the Gardener
and backups keep working. Quit from the 🌼 menu bar icon.

## 2. The Gardener (Ollama)

Install Ollama from [ollama.com](https://ollama.com) and open it once. Then
pull the two models Bloom uses by default:

```bash
ollama pull llama3.1:8b
```

```bash
ollama pull nomic-embed-text
```

The Almanac shows a green dot once Ollama is running with both models. Any
chat model with JSON output works; on a 16 GB Mac a 7–8B model is a good fit,
and with 32 GB or more you can try a 14B model for better sorting. Change the
model names in the Almanac.

Without Ollama, Bloom still works: meeting notes are still filed by the
calendar, and the Garden view and nudges still work. Tags, vines, suggested
sprouts and written harvests need the Gardener.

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
