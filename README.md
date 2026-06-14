# Knowledge Hub Dashboard

A web dashboard for Obsidian vaults: 3D knowledge graph, file tree, markdown
viewer/editor, topic cards, and task intelligence. All vault analysis runs in
the browser, so the app works two ways - and in both, notes are read and
edited directly on your machine; nothing is uploaded anywhere.

## Privacy

**No user data ever leaves the machine.** The vault is read and written
locally in both modes; wins/streak counters live in browser localStorage (a
local file); and every frontend library + font is vendored in
`public/vendor/`, so the app makes **zero external network requests** and
works fully offline. Rebuild the vendored 3D bundle after upgrading deps with
`npm run build:vendor`.

The one **opt-in** exception: in the ✨ Ask feature you may choose a
bring-your-own-key cloud LLM, which sends the *retrieved note snippets* (never
the whole vault) to the provider you configure. This is off by default; the
default and Ollama answer engines keep everything on your machine.

## Two ways to connect a vault

1. **Local server mode** - run `npm start`; the bundled Express server reads
   the vault at `VAULT_PATH` and the UI auto-connects.
2. **Browser folder mode** - host `public/` anywhere (any static host) and
   users click **“Open a local folder”** to pick their vault with the File
   System Access API (Chrome / Edge / Opera). The picked folder is remembered
   in IndexedDB, so returning is one click. Reads *and* edits go straight to
   their local disk.

The connect screen offers whichever options are available; the ⏏ button in
the top bar switches sources.

## Features

### ADHD-friendly workflow
- **Now Mode** - the "🎯 Now" tab, "🎯 Just start" on Focus, the 🎯 button on
  any task row, or ⌘K → picks ONE task for you
  (weighted-random from your top 5, so it stays novel), shows it full-screen
  with everything else hidden. ✓ Done writes the checkbox to the file and
  auto-advances; ↻ Another re-picks without guilt.
- **Focus timer** - 15/25/45-minute Pomodoro with a progress ring, automatic
  5-minute break cycle, countdown in the browser tab title, and a pulsing
  topbar chip that keeps the timer visible from any view (click it to jump
  back). Counters time blindness.
- **Wins & streaks** - every completed task fires confetti and feeds a
  "✅ N today · 🔥 N-day streak" chip in the topbar (stored locally).
- **Quick wins** - a Focus panel of small, low-friction tasks (short,
  action-verb, no deadline pressure) for momentum when starting feels hard.

### Big-screen theme + animated graph tree (rounds 11–12)
- **Command (big-screen) theme applied app-wide** - every page uses the
  FineReport-style "data screen" look: dark navy, glowing cyan accents,
  corner-bracketed panels, glowing headings, and the Inter font. It's the
  default; the 🌓 button cycles **command → dark → light**. Pages are static -
  **no ambient/background animation anywhere.**
- **Graph page = the one animated view.** The Graph tab defaults to a **🌳 Tree**
  mode: a radial knowledge tree built from your wikilinks (rooted at the
  most-connected hub, capped fan-out so it branches), which **animates its
  growth outward** - links draw in ring by ring, then nodes fade in. Click
  🌳 Tree again to replay; click any node to open it. 3D / 2D force-graph modes
  remain available.
- **⊞ Center tab** - a BI dashboard of your real metrics: KPI cards, a
  notes-by-type **donut**, a completion **gauge**, **tasks-by-folder** bars, a
  13-week **activity** sparkline, and a static copy of the knowledge tree. Built
  with hand-drawn SVG (no chart library, fully offline).

### Board, editor autocomplete & read-aloud (round 10)
- **Board (Kanban)** - a new tab that groups notes by their `status:` frontmatter
  into drag-and-drop columns. **Dragging a card writes the new `status:` straight
  into the note.** Because real vaults have messy freeform statuses (yours had 32
  distinct values), it defaults to **Smart lanes** - Backlog / In progress / Draft
  / Review / Done / Other - with a **Raw statuses** toggle for exact columns.
  Scope it to all-with-a-status, a `type:`, or a folder.
- **Wikilink autocomplete** - typing `[[` in the editor pops a live, caret-anchored
  suggestion list of note names (↑/↓, Enter/Tab to insert `[[Note]]`, Esc to
  dismiss). Makes linking actually pleasant.
- **🔊 Read aloud** - a button on every note reads it via the browser's speech
  synthesis (ADHD/accessibility); click again to stop. Fully local.

### Modes, sharing & export (round 9)
- **Workflow modes** (#3) - a mode selector in the top bar reshapes Home around
  how you're working: **Writer / Founder / Consultant / Research / Personal**
  (plus All). Each mode filters "Notes by type" and Recent to the types that
  matter for that workflow (driven by your real frontmatter types). Persisted.
- **Publish read-only pages** (#4 core) - the ⇪ button (or ⌘K → "Publish")
  exports a note, a whole `type:`, or a folder as ONE self-contained `.html`
  file with a clean reader UI, sidebar nav, in-page search, and **wikilinks
  rewritten to in-page navigation** (a published collection becomes an
  interlinked mini-site). Host it anywhere or just open it locally.
  - **Optional password = real encryption.** With a password the note data is
    AES-GCM encrypted (key derived via PBKDF2); only ciphertext is in the file
    and only the password decrypts it in the reader's browser. Verified: the
    plaintext is genuinely absent from the encrypted output. Not a flimsy
    client-side "gate."
  - The app uploads nothing - you choose where (if anywhere) the file goes.
- **Export / no lock-in** (#7) - download the current note as `.md` (your
  originals never move), or publish any slice as standalone HTML. Everything
  stays plain markdown on disk.
- **Not yet (separate milestone):** hosted sharing with accounts, login-gated
  dashboards, and custom domains - that's a real backend/SaaS surface and is
  scoped on its own, deliberately not faked here.

### ✨ Ask your vault - AI search with citations (round 8)
- **Ask tab** - ask a question in plain language ("What did I decide about the
  n8n workflow product?", "What ideas have I written about monetizing GIS?").
  Answers **cite the exact notes** they came from; click a citation or a source
  to open it.
- **Retrieval is always 100% local** - a BM25 index over your whole vault finds
  the most relevant passages on-device. Nothing about retrieval leaves the
  machine, ever.
- **Pluggable answer engine** (⚙ in the Ask header), private by default:
  - **Local digest** (default) - no model, no network: a ranked, citation-linked
    digest of the passages that answer your question.
  - **Ollama** - a model running locally (`http://localhost:11434`); fully
    on-machine generated answers.
  - **Bring-your-own key** - Anthropic (Claude) or any OpenAI-compatible API
    (OpenAI, Groq, OpenRouter, a local server via custom base URL). Sends ONLY
    the retrieved snippets + your question to the provider you chose; the key is
    stored only in your browser. Off by default, clearly labeled as off-machine.
  - Any backend failure (e.g. Ollama not running, bad key) **falls back to the
    local digest** so you always get an answer.

### Home dashboard & structured views (round 7)
- **Home** is the new landing tab - a true vault overview Obsidian doesn't give
  you out of the box:
  - **▶ Continue where you left off** - jumps back to your last-opened note.
  - **🗂 Notes by type** - groups notes by their frontmatter `type:` (project,
    person, meeting, idea, decision, resource, …). Click a type to drill in.
    Honest: it counts only what you've *declared*, and nudges you to add
    `type:` where missing.
  - **🕘 Recent**, **✅ Open tasks**, **📌 Pinned** at a glance.
  - **🧩 Recent decisions** - lines that read like a decision ("Decision: …",
    "We will …", or `type: decision` notes), newest first.
  - **🚧 Blockers & 📨 follow-ups** - extracted from task lines and meeting
    notes ("blocked", "waiting on", "follow-up", "next step").
  - **📅 This week** - notes touched, tasks completed, top folder, rising theme.
- **Full frontmatter parsing** - the engine now captures *every* frontmatter
  field (`status`, `priority`, `client`, `due`, `people`, …), the foundation
  for future CRM/board/calendar views.

### Power tools (round 6)
- **🩺 Vault doctor** (Insights) - surfaces broken wikilinks, empty stubs,
  untagged notes, and duplicate titles. Attachment embeds (images/PDFs) are
  ignored so the broken-link count is meaningful.
- **📚 Learning queue** (Review) - notes you tagged `#toread` / `#learn` /
  `#study`, longest-waiting first, so things you meant to read don't vanish.
- **+ Link** - turn a "Similar - not linked yet" suggestion into a real
  `[[wikilink]]` under a `## Related` section with one click.
- **Streak-aware nudges** (Focus) - chips that warn when a streak is at risk,
  count stale tasks to triage, and surface the learning-queue backlog.
- **📌 Pinned notes** - pin any note to a working-memory strip on Focus.
- **📑 Note outline** - clickable heading chips with smooth-scroll on each note.
- **Word counts & reading time** - per note, plus a vault-wide "~N books" stat.
- **📅 On this day** - notes written on today's date in past years (from
  frontmatter dates).
- **New note from template** - the new-note dialog reads your `07 Templates/`
  folder and substitutes `{{title}}` / `{{date}}` tokens.
- **🛟 Draft protection** - the editor autosaves to localStorage every few
  seconds; if you navigate away or close mid-edit, a restore bar offers the
  draft back. Nothing is written to the vault until you Save.
- **🌡 Graph age lens** - toggle the graph to color nodes by recency
  (hot red = touched recently → cold blue = old).
- **#tag search** - type `#hermes` in search or ⌘K to match frontmatter tags;
  every tag chip in the app is clickable to search that tag.
- **📋 Copy vault brief** - copies a markdown vault summary (stats, priorities,
  momentum, themes) to the clipboard for pasting into an AI assistant; falls
  back to saving a `Reviews/Vault Brief.md` note where the clipboard is blocked.

### Learning & review (second-brain loop)
- **Review tab** - three tools in one place:
  - **🔁 Rediscover** - resurfaces old notes worth re-reading: hubs gone
    quiet, buried orphans with real content, "written around this date in a
    past year" anniversaries, and deep cuts. Tracks which notes you open
    (locally) so recently viewed notes stay out of the deck.
  - **🧹 Task triage** - open tasks from notes untouched 45+ days, one card
    at a time: ✓ Done, ⏫ Prioritize, 🚫 Drop (Obsidian `[-]` cancelled -
    text preserved, noise gone), or Skip. Each decision writes to the file.
  - **📝 Weekly review generator** - one click compiles wins, activity by
    folder, new notes, emerging themes, top priorities, and needs-attention
    items into a wikilinked note saved to `Reviews/` in the vault.
- **🎲 Surprise me** - random-note serendipity via ⌘K.
- **Folder progress** - Insights folder bars now show % of tasks done.

### Core
- **Command palette (⌘K / Ctrl+K)** - search notes and run any action
  (new note, quick capture, open daily note, switch views, toggle theme,
  rescan, switch vault) from one keyboard-driven launcher.
- **Quick capture** - from the palette or the Focus button: type a thought,
  it's appended as an open task to today's daily note (`10 Daily/YYYY-MM-DD.md`,
  created from a template if missing) and immediately joins the priority list.
- **Similar notes (TF-IDF)** - every note shows "Similar - not linked yet":
  client-side cosine-style similarity over the whole vault surfaces related
  notes you haven't connected, with the shared terms that matched. The index
  builds once in idle time (~1–2 s) and rebuilds lazily after edits.
- **Neighborhood mini-graph** - a live local force-graph of the open note's
  links and backlinks; click any node to jump.
- **Activity heatmap** - GitHub-style 13-week grid of notes touched per day
  on the Focus view.
- **Focus (landing view)** - "what should I work on right now": a one-line
  suggestion, the top-scored open tasks (the todo list stays first-class),
  **In motion this week** (folders where editing energy went, with recent
  notes), **Emerging themes** (tags trending in the last 14 days, flagged
  "rising" when most of a tag's use is recent), and **Needs attention**
  (overdue tasks, inbox buildup, stale hubs - highly linked notes going cold).
- **Light / dark mode** - 🌓 button in the top bar; persisted, and the graph
  re-renders with a matching palette.
- **Create notes** - ＋ in the sidebar opens a new-note dialog (title +
  folder, with autocomplete over all vault folders; new folders are created
  automatically). The note is written with frontmatter and opens in the
  editor. Works in both server and browser-folder modes.

- **Dashboard** - topic cards per top-level folder: note count, top tags, the
  most-linked "hub note," and recently edited notes.
- **Knowledge graph (3D + 2D)** - force-directed graph of all notes and their
  `[[wikilinks]]`, colored by folder. 3D (WebGL) by default with auto-rotate,
  orbit controls, and floating labels on hub notes; toggle to the 2D canvas
  view any time. Hover highlights a node's neighborhood with link particles;
  click a node to open the note. Filter by name, toggle folders in the legend.
- **Insights (vault intelligence)** - every `- [ ]` task in the vault is
  extracted, scored, and ranked into a **Top priorities** list. Scoring uses
  Obsidian Tasks metadata (📅 due dates, ⏫🔼🔽 priority, `#urgent`/`#p1` tags)
  plus note recency and hub-ness, with reason badges ("Overdue 3d", "High
  priority", …). Checking a box writes `- [x]` back into the markdown file.
  Also: open/overdue/completion stats, tasks-by-folder bars, recently active
  notes, and a one-line natural-language summary. Templates/archive folders
  are excluded by default (toggleable).
- **File tree, note viewer/editor, backlinks, search** - rendered markdown
  with frontmatter tags, callouts, and clickable wikilinks; Edit/Save writes
  back to disk (`Cmd+S`); press `/` to search titles then content.

## Run locally

```bash
cd ~/projects/knowledge-hub-dashboard
npm install   # first time only
npm start     # → http://localhost:4321
```

| Env var      | Default                                     | Purpose              |
|--------------|---------------------------------------------|----------------------|
| `VAULT_PATH` | `~/Documents/Knowledge Hub`                 | Obsidian vault root  |
| `PORT`       | `4321`                                      | Server port          |

If `VAULT_PATH` doesn't exist the server still runs and serves the UI in
browser-folder mode only.

## Hosting on the web

Deploy `public/` as a static site (the server is optional). Browser folder
mode requires HTTPS (or localhost) and a Chromium-based browser; Safari and
Firefox users see an explanatory note and can use the local server instead.

## Notes / limitations

- `.obsidian`, `.git`, `.trash`, `.smart-env`, and other dot-folders are ignored.
- Wikilinks resolve Obsidian-style (by basename, case-insensitive; first match
  wins for duplicates).
- Server mode rescans at most every 30 s; both modes have a manual ↻ rescan
  button. There is no conflict detection - avoid editing the same note in the
  dashboard and Obsidian at the same moment.
- All frontend libraries are vendored locally (`public/vendor/`). The 3D
  graph and its labels share one bundled three.js instance
  (`src/graph3d-entry.js`, built with esbuild via `npm run build:vendor`).

## Stack

Node + Express (no build step, optional at runtime) · vanilla JS frontend ·
client-side vault engine (`public/js/engine.js`) · pluggable vault sources
(`public/js/sources.js`) · 3d-force-graph / force-graph · marked + DOMPurify.
