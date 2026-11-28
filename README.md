# diff-review

[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
[![Claude Code plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757.svg)](#quickstart)

Review your agent's code changes on your phone or desktop. Claude tells you what changed and where to look, then lays the diff out so it's pleasant to read.

![A review page with a contents sidebar, a summary, risk-ranked things to look at, and before/after screenshots](docs/screenshots/desktop-guide.png)

## A review page that tells you where to look

A 500-line diff in a terminal is hard to read, and on a phone it's worse. `diff-review` reads the change for you and builds one self-contained HTML page:

- **A guide to the change.** A short summary, a "look closely" list ranked by risk, and a "safe to skim" list.
- **Before/after screenshots** when the change affects how something looks.
- **A diff made for reading.** Wrapped lines on a phone, unified or side by side on a wide screen (a toggle remembers your pick), collapsible files.
- **A feedback loop on desktop.** Comment on lines, send them to Claude, get a reply and a fix on every thread, resolve, approve. The phone page stays read-only.

Everything is generated from the real diff, in any git repo.

## Quickstart

### 1. Install

```
/plugin marketplace add sahariko/diff-review
/plugin install diff-review@diff-review
```

Without the plugin system, copy `skills/diff-review/` into `~/.claude/skills/`.

### 2. Optional: turn on screenshots

You need Node 18+ and Playwright. If the repo doesn't have them, the skill asks before downloading Chromium (about 150 MB). Without them you still get the guide and the diff. See [UI screenshots](docs/ui-screenshots.md).

### 3. Run it

```
/diff-review
```

Claude reads the diff of your whole branch, writes the review notes, takes screenshots if the UI changed, builds the page and opens it. On desktop the page is a live review: see [Feedback loop](#feedback-loop-on-desktop).

## Usage

```
/diff-review                              # the whole branch, opened in your browser (switch to Committed or Uncommitted on the page)
/diff-review the last commit              # just HEAD
/diff-review the last 3 commits           # any commit range
/diff-review on my phone                  # publish a private page and open the link
/diff-review local                        # keep it on this machine
```

If it isn't clear where you'll read it, it opens the page locally and offers a phone link. It never publishes unless you ask for a phone view, a link or sharing.

## Features

### A guide to the change

Claude writes a short summary and a ranked "look closely" list from the code, including callers and validation outside the diff when a risk depends on them. Each item jumps to the exact line and highlights it.

![The review guide: a summary, two things to look at with risk labels, and what's safe to skim](docs/screenshots/feature-guide.png)

### Before/after screenshots

When the diff touches visible UI, the skill captures the before from the base commit and the after from your working tree, using Storybook if the repo has it or a dev server if not. It skips screenshots rather than showing placeholders. On a phone you flip between Before and After; on a wide screen they sit side by side.

![Before and after screenshots of a timer: flat grey buttons become rounded white pills and a green Start bar](docs/screenshots/feature-screenshots.png)

### Built for small screens

One column, wrapped lines, a row of jump links under the title and a back-to-top button. Light and dark themes follow your phone.

| The guide | The diff |
|---|---|
| ![Summary and things to look at](docs/screenshots/phone-guide.png) | ![Unified diff with wrapped lines](docs/screenshots/phone-diff.png) |

### Built for big screens

Unified by default; flip to side-by-side with the toggle above the files (remembered across reloads), plus a sticky contents sidebar that lists every section and file and highlights the one you're reading.

![Side-by-side diff with the file list in the sidebar](docs/screenshots/desktop-diff.png)

### Quiet files stay folded

Test, story, e2e, lockfile and README changes start collapsed. To fold your project's own noise (generated code, e2e folders, stories), commit a `.diff-review.json` at the repo root:

```json
{ "collapse": ["e2e/**", "**/*.stories.tsx"], "expand": ["src/test-utils/**"] }
```

It applies to every review page, with or without review notes. See [review notes](docs/review-notes.md#per-repo-diff-reviewjson).

### Syntax highlighting

Code in the diff is colored by file type (keywords, strings, numbers, functions, types, comments) with [highlight.js](https://highlightjs.org), bundled into the page, so it works offline. Add and delete backgrounds stay. Each line is highlighted on its own, so a multi-line string or block comment can be colored wrong past its first line. Unknown file types stay plain. Files are highlighted when opened, so large diffs load fast.

### Feedback loop on desktop

Local mode serves the page from a small server on `127.0.0.1` (stopped when the session ends) instead of handing you a file. You review, Claude answers:

1. **Comment.** Click a line number and write a comment. Threads live under the line, and you can edit your own messages.
2. **Send.** The bar at the bottom sends your open comments to the Claude session that built the page. Claude fixes the code, replies on **every** thread (what it changed, or why not) and re-renders. The page reloads itself and threads follow their lines.
3. **Resolve or push back.** A thread is *open* until Claude replies, then *addressed*. Click Resolve, or reply to reopen it and Send again.
4. **Approve.** Unlocks when nothing is open. It ends the review, and Claude then follows your `onApprove` instruction, if you set one.

`onApprove` is one plain-English line, such as `"Commit the fixes, push the branch and open a PR."`. Set it with the **On approve…** button, or by hand, in three places (strongest first):

| Where | Scope |
|---|---|
| The ▾ next to Approve | This approval only. Nothing is saved |
| `.diff-review.json` in the repo | That repo |
| `~/.diff-review.json` | Every repo |

Claude follows it with its normal permission prompts. Comments go on added and unchanged lines, and threads live in the server's memory, so they are gone when the review ends. The phone and remote pages stay read-only. To try it on a throwaway branch, run `bash tests/loop-sandbox.sh`. Details in [How it works](docs/how-it-works.md) and [Review notes](docs/review-notes.md).

### Local and remote

| | Local | Remote |
|---|---|---|
| For | Reviewing at your computer | Reviewing on your phone, or sharing a link |
| What happens | Writes `~/.cache/diff-review/<repo>-<range>.html`, serves it locally and opens it in your browser (with the feedback loop) | Publishes the same page as a private Artifact and opens the link |
| Your code | Stays on your machine | Is uploaded to a private page on claude.ai; only you can open it until you share it |

A phone can't open a local file, so for the phone use remote. Remote needs a Claude Code setup with the Artifact tool.

Want to see a real page? Open [`examples/brew-timer-review.html`](examples/brew-timer-review.html) in a browser.

## License

[MIT](LICENSE)
