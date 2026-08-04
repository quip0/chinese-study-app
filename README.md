# cstudy

A local desktop app for tracking how much of the **3000 most common simplified
Chinese characters** you've learned. Modelled on HanziCraft's dashboard, but
entirely offline: the character data ships with the app and your progress lives
in a single JSON file on this machine.

Open it with qcommand: **`cstudy`**. Restart it with **`reload -cstudy`**.

## The screen

One view, top to bottom:

- **Summary** — overall coverage as a bar (known in green, learning in yellow,
  the rest unknown), plus the same breakdown per thousand-character band. The
  bands are the interesting number: the first 1000 characters cover far more
  running text than the third 1000, so `1–1000` filling up matters more than the
  headline percentage.
- **Toolbar** — filter by status, search across character, pinyin, definition or
  frequency rank, and the 简/繁 script toggle.
- **Grid** — all 3000 in frequency order, rank 1 (`的`) first. Color is status.
- **Detail panel** — the character under the cursor: pinyin, meaning, frequency
  rank, radical, stroke count, HSK level, its form in the other script, and
  when you last changed its status.

## Simplified and traditional

The 简/繁 buttons (or ⌘T) switch which forms the grid and detail panel display.
1177 of the 3000 are written differently in traditional; the rest are identical
in both scripts and carry no separate form at all.

**The toggle is a display choice, not a different set of characters to learn.**
Progress is always keyed by the *simplified* character, so switching scripts
never disturbs what you've marked, and an exported file means the same thing
either way. Searching matches both scripts whichever one is on screen — pasting
`國` finds it while you're in simplified mode.

Two wrinkles the UI handles rather than hides:

- Simplification merged characters, so 221 of them have **several** traditional
  forms. `发` is both `發` (to send) and `髮` (hair). The detail panel names the
  alternates instead of implying a clean 1:1 mapping.
- Some codepoints shared by both scripts have different regional glyph shapes,
  so the toggle switches the font stack to `PingFang TC` as well — otherwise
  you get SC letterforms wearing traditional clothes.

The preference is remembered in `prefs.json` beside your progress, along with
the autoplay setting. View preferences are deliberately *not* kept in the
renderer's `localStorage`: Chromium treats `file://` as an opaque origin and
drops its `localStorage` between sessions, so the setting silently reverted on
every restart. Each preference has its own validator in `main.js`, so a
hand-edited `prefs.json` can only ever be ignored, never adopted as a bad value.

## Marking

Marking is the hot path, so it works on a **selection** rather than one
character at a time — useful when you already know the first few hundred.

| | |
|---|---|
| click | select a character |
| ⇧click | extend the selection to there |
| arrows / ⇧arrows | move / extend the selection |
| Home, End, PgUp, PgDn | jump |
| `1` `2` `3` | mark selection unknown / learning / known |
| space, double-click | cycle the selection's status |
| `/` | jump to search |
| ⌘T | toggle simplified / traditional |
| `s` | speak the character under the cursor |
| `a` | toggle autoplay |
| esc | collapse the selection (in search: clear it) |

The `1`/`2`/`3` keys are bound in the renderer rather than as menu
accelerators on purpose — Electron matches accelerators *before* the focused
element sees the key, so bare digits would be swallowed while typing in the
search box.

Searching is tone-insensitive: `cun` finds `cǔn`.

## Audio

Press `s`, or click the big glyph, to hear the character. `a` (or the **auto**
button) toggles autoplay, which speaks each character as the selection moves —
useful for going down a band with the arrow keys.

Pronunciation uses the macOS voices Chromium exposes through `speechSynthesis`.
There is no bundled audio and no network call: all 18 Chinese voices on a stock
macOS install report `localService`. The voice follows the script toggle —
Tingting (zh-CN) for simplified, Meijia (zh-TW) for traditional — falling back
to any voice in the right language, then any Chinese voice at all. With none
installed the app simply stays silent rather than erroring.

One limitation worth knowing: the engine is handed the **character**, not the
pinyin in the panel. For a 多音字 read in isolation it picks its own reading, so
`发` may come out `fā` (to send) while the panel shows the hair sense. Feeding
it pinyin instead is worse — the engine reads that as letters — so the
character wins. If this becomes annoying, the fix is a set of per-syllable
recordings keyed by pinyin: all 1057 distinct readings in the data are single
syllables, so roughly 1057 files would cover all 3000 characters exactly.

Autoplay speaks only the *moving* end of a selection, so extending a range with
⇧arrows doesn't read the whole range aloud.

## Where progress is stored

`~/Library/Application Support/CStudy/progress.json`, keyed by the simplified
character whichever script is displayed:

```json
{ "的": { "status": "known", "ts": 1785803760940 } }
```

Only non-default entries are written, so a fresh install is `{}`. `ts` is when
the status last changed — recorded now so progress-over-time is answerable
later without a migration. Saves are debounced and go through a temp file plus
rename, so a crash mid-write can't truncate the only copy.

**File → Export Progress…** (⌘E) writes that file wherever you like; **Import
Progress…** (⌘I) *merges* a file in, keeping whichever entry for a given
character was marked more recently. Import never deletes.

## The character data

`data/characters.json` is generated and committed, so the app never touches the
network. Regenerate with `npm run data` (`node scripts/build-data.js --refresh`
to re-download the sources first).

Two upstream sources, cached under `data/sources/` (gitignored, ~10MB):

- [`ruddfawcett/hanziDB.csv`](https://github.com/ruddfawcett/hanziDB.csv) —
  Jun Da's *Modern Chinese Character Frequency List* joined to radical, stroke
  count and HSK level. This supplies the frequency ranking; the top 3000 rows
  are taken verbatim.
- **CC-CEDICT** (CC BY-SA 4.0) — used only to fill the 39 entries in the top
  3000 whose hanziDB definition is blank.
- **OpenCC** `STCharacters.txt` + `TWVariants.txt` (Apache-2.0) — the
  traditional forms.

CC-CEDICT also carries traditional forms, but its trad/simp pairs are per
*entry*, so collecting them per character puts obscure variants ahead of the
standard form (`和` → `咊`, `以` → `㕥`). OpenCC's tables are curated and
ordered with the preferred form first.

`STCharacters` alone gives the mainland "orthodox" traditional forms — `为` →
`爲`, `里` → `裏`, `众` → `衆` — which is not what traditional-character
learners read. `TWVariants` maps those onto the Taiwan/HK standard (`為`, `裡`,
`眾`); composing the two is what OpenCC's own `s2tw` config does.

The build asserts that it got exactly 3000 rows, that ranks 1–3000 are
contiguous with no gaps, that every `character` field is a single codepoint,
and that neither OpenCC table came back empty — a silently truncated download
becomes an error rather than a short grid or a script toggle that does nothing.

## Build & run

```sh
npm install
npm start          # run from source
npm run app        # (re)build ~/Applications/CStudy.app
```

`npm run app` compiles `launcher/launch.c` into the bundle and draws the icon
procedurally (`scripts/make-icon.js` — a gruvbox 米字格 practice grid). Rerun it
after moving the project, since the project path is baked into the launcher.

### Why the launcher is a compiled binary

Same three traps as Drive and Quip IDE, and the comments in `launcher/launch.c`
spell them out:

- macOS TCC attributes file access to the *executing binary*; a shell-script
  launcher gets silently denied and the app simply never starts.
- LaunchServices starts apps with a `PATH` that has no `node`, so the launcher
  sets a Homebrew-first `PATH` before spawning anything.
- The launcher **waits on** Electron instead of `exec`ing into it. This process
  is the one macOS identifies as `CStudy.app`, and qcommand focuses a running
  app by finding that process and walking to the descendant that owns a window.
  Exec'ing would erase that identity and qcommand would launch a duplicate copy
  every time.

`build.js` runs on every launch and repairs the two ways a `node_modules`
Electron goes bad — npm's unzip dropping framework symlinks, and an inconsistent
code signature — so a bad `npm install` fixes itself instead of failing with a
dyld error or a "may harm your privacy and security" dialog.

Every locally built Electron app shares the bundle id `com.github.Electron`, so
the restart command targets processes by path, not by bundle. The patterns are
written `electr[o]n` / `launc[h]` on purpose: `pkill -f` matches full command
lines, and the shell one-liner carrying the pattern is itself a running process
— without the brackets it kills its own `pkill` and never reaches the app.
