# Working on Bloom Notes

## Run it

```bash
npm ci
npm run tauri dev    # the desktop app, with hot reload
npm run dev          # just the interface, in a browser, with sample notes
```

[docs/setup.md](docs/setup.md#or-build-it-yourself) lists the tools you need.

## Make a change

1. Branch from `main`.
2. Test it:
   ```bash
   npm run typecheck && npm test
   (cd src-tauri && cargo test)
   ```
   Look at new screens in both light and dark mode.
3. Open a pull request. These run on it, and **All checks** has to pass:

| Check | What it does |
|---|---|
| Interface | Types, tests and the production build |
| Backend | Rust tests and Clippy, on Linux |
| Backend on macOS | Rust tests and the Swift meeting listener; only when `src-tauri/` or a workflow changes |

Pull requests are squashed into one commit on `main`.

**To try a branch as an installed app**: Actions → **Release macOS app** → Run
workflow, pick the branch, and leave the version empty. The `.dmg` is attached
to that run, and nothing is released.

Some tests need a real model, so they only run when asked for. Run them on a
*copy* of a garden: `cargo test try_ -- --ignored --list` shows them.

## Release

```bash
git switch main && git pull
git tag v0.2.0
git push origin v0.2.0
```

Or Actions → **Release macOS app** → Run workflow on `main`, and type the version.
The checks run again, then one `.dmg` for Apple Silicon and Intel is built,
checked, and posted on Releases with notes from the merged pull requests.

## Branch protection

The rules for `main` are in `.github/branch-rules.json`: changes come through a
pull request, **All checks** passes, and nobody can force-push or delete it.
GitHub only enforces them on public repos or paid plans. To turn them on:

```bash
gh api repos/mukraish/bloom-notes/rulesets --method POST --input .github/branch-rules.json
```
