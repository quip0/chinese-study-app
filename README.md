# lang

A local desktop app for tracking how much of a language's core vocabulary you
know, across three frequency tables:

| page | what it lists | layout |
|---|---|---|
| **中文** | the 3000 commonest simplified Chinese **characters** | grid |
| **Français** | the 3000 commonest French **words** | list |
| **日本語** | the 3000 commonest Japanese **words** | list |

Entirely offline: all three tables ship with the app and your progress lives in
a single JSON file on this machine.

Open it with qcommand: **`lang`**. Restart it with **`reload -lang`**.

Chinese characters fit neatly into a grid of squares because they are all one
character wide. French and Japanese words are not — they run to a dozen letters,
and a bare word without its reading and meaning is not something you can judge
yourself on at a glance. Those two get a row each instead: rank, word,
part of speech, reading, gloss.

## The screen

Shared by all three pages, top to bottom:

- **Language tabs** — 中文 / Français / 日本語, or ⌘1 / ⌘2 / ⌘3. Each page keeps
  its own filter, search and cursor position, so switching away and back lands
  where you left off.
- **Summary** — overall coverage as a bar (known in green, learning in yellow,
  the rest unknown), plus the same breakdown per thousand-item band. The bands
  are the interesting number: the first 1000 cover far more running text than
  the third 1000, so `1–1000` filling up matters more than the headline
  percentage.
- **Toolbar** — filter by status, search, and whichever display controls the
  current language has (简/繁 for Chinese, furigana for Japanese).
- **Items** — all 3000 in frequency order. Color is status.
- **Detail panel** — the item under the cursor, its reading and meaning, and
  when you last changed its status.

## Marking

Marking is the hot path, so it works on a **selection** rather than one item at
a time — useful when you already know the first few hundred.

| | |
|---|---|
| click | select an item |
| ⇧click | extend the selection to there |
| arrows / ⇧arrows | move / extend the selection |
| Home, End, PgUp, PgDn | jump |
| `1` `2` `3` | mark selection unknown / learning / known |
| space, double-click | cycle the selection's status |
| `/`, ⌘F | jump to search |
| ⌘1 ⌘2 ⌘3 | switch language |
| ⌘T | toggle simplified / traditional (Chinese) |
| `f`, ⇧⌘F | cycle furigana off / hard / all (Japanese) |
| `s` | speak the item under the cursor |
| `a` | toggle autoplay |
| esc | collapse the selection (in search: clear it) |

The `1`/`2`/`3` keys are bound in the renderer rather than as menu accelerators
on purpose — Electron matches accelerators *before* the focused element sees the
key, so bare digits would be swallowed while typing in the search box. ⌘1–⌘3 are
menu accelerators, since a modifier is never part of typing.

Searching ignores diacritics and ligatures, so `cun` finds `cǔn`, `etre` finds
`être` and `coeur` finds `cœur`. Japanese also matches romaji and either kana
alphabet: `gakkou` finds 学校, and `ジカン` finds 時間.

## 中文 — simplified and traditional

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
  so the toggle switches the font stack to `PingFang TC` as well — otherwise you
  get SC letterforms wearing traditional clothes. Japanese gets its own stack
  again for the same reason.

## 日本語 — furigana

The **furigana** button (or `f`) cycles three modes:

- **off** — no readings at all; the kana column still shows the whole word.
- **hard** — readings only over kanji outside the 1,026 *kyōiku* kanji taught in
  Japanese elementary school. This is the default: annotating 私 or 時間 is
  noise, annotating 環境 or 影響 is the point. 528 of the 3000 words contain one.
- **all** — readings over every kanji.

Every kanji run carries its `<rt>` in the markup whether or not the current mode
shows it, so switching modes is a CSS rule rather than a rebuild of 3000 rows.
Hiding one has to collapse it rather than just make it invisible: a reading is
usually wider than the kanji it sits over, and an invisible one still pushes the
word apart — 植物 rendered as 植 物 in `hard` mode, where neither reading shows.
Collapsing them means a word with a hard kanji is taller than one without, so
the word column reserves the annotation line on every row and hangs the text
from its bottom. The rows keep one height and one baseline in every mode.

Aligning a reading onto the right kanji is genuinely hard — お母さん is
お-かあ-さん, not お-か-あさん — so that alignment comes from a source of its own
rather than being guessed at (see below).

## Audio

Press `s`, or click the big glyph, to hear the item. `a` (or the **auto**
button) toggles autoplay, which speaks each item as the selection moves — useful
for going down a band with the arrow keys.

Pronunciation uses the system voices Chromium exposes through `speechSynthesis`.
There is no bundled audio and no network call: the voices this asks for all
report `localService` on macOS. The voice follows the page, and for Chinese the
script toggle too — Tingting (zh-CN) for simplified, Meijia (zh-TW) for
traditional, Thomas (fr-FR), Kyoko (ja-JP) — falling back to any voice in the
right language, then any voice in the right *base* language. With none installed
the app simply stays silent rather than erroring.

One limitation worth knowing for Chinese: the engine is handed the **character**,
not the pinyin in the panel. For a 多音字 read in isolation it picks its own
reading, so `发` may come out `fā` (to send) while the panel shows the hair
sense. Feeding it pinyin instead is worse — the engine reads that as letters — so
the character wins. Japanese passes the kanji spelling for the same reason, which
also disambiguates 市場 as いちば or しじょう by context.

Autoplay speaks only the *moving* end of a selection, so extending a range with
⇧arrows doesn't read the whole range aloud.

## Where progress is stored

`~/Library/Application Support/Lang/progress.json`, namespaced by page:

```json
{
  "zh": { "的":         { "status": "known", "ts": 1785803760940 } },
  "fr": { "le":         { "status": "known", "ts": 1786334774410 } },
  "ja": { "私|わたし":   { "status": "known", "ts": 1786334775351 } }
}
```

Each page keys items the way that page identifies them: the simplified character
for Chinese whichever script is displayed, the word for French, and
spelling **plus reading** for Japanese, where 市場 is two different words —
いちば a marketplace and しじょう a market in the economic sense — marked
independently.

Only non-default entries are written, so a fresh install is `{}`. `ts` is when
the status last changed — recorded now so progress-over-time is answerable later
without a migration. Saves are debounced and go through a temp file plus rename,
so a crash mid-write can't truncate the only copy.

A progress file written before the app grew past Chinese is a flat map of
character → entry, with no page namespace. Those are recognised by shape and
read as the Chinese page, on import as well as on load. Renaming the app from
CStudy to Lang also moved this directory, which would have silently orphaned an
existing file, so the old location is adopted once on first run.

**File → Export Progress…** (⌘E) writes that file wherever you like; **Import
Progress…** (⌘I) *merges* a file in, keeping whichever entry for a given item was
marked more recently. Import never deletes.

## The data

`data/chinese.json`, `data/french.json` and `data/japanese.json` are generated
and committed, so the app never touches the network. Regenerate all three with
`npm run data`, one with `npm run data -- japanese`, and add `-- --refresh` to
re-download the sources first.

Sources are cached under `data/sources/` (gitignored). Every build asserts that
it got exactly 3000 rows and that no upstream table came back empty or
truncated, so a bad download becomes an error rather than a short list.

### 中文

- [`ruddfawcett/hanziDB.csv`](https://github.com/ruddfawcett/hanziDB.csv) —
  Jun Da's *Modern Chinese Character Frequency List* joined to radical, stroke
  count and HSK level. This supplies the ranking; the top 3000 rows are taken
  verbatim.
- **CC-CEDICT** (CC BY-SA 4.0) — used only to fill the 39 entries in the top
  3000 whose hanziDB definition is blank.
- **OpenCC** `STCharacters.txt` + `TWVariants.txt` (Apache-2.0) — the
  traditional forms. CC-CEDICT also carries them, but its trad/simp pairs are
  per *entry*, so collecting them per character puts obscure variants ahead of
  the standard form (`和` → `咊`, `以` → `㕥`). `STCharacters` alone gives the
  mainland "orthodox" forms — `为` → `爲`, `里` → `裏` — which is not what
  traditional-character learners read; `TWVariants` maps those onto the Taiwan/HK
  standard (`為`, `裡`). Composing the two is what OpenCC's own `s2tw` config
  does.

### Français

- **Lexique 3.83** (CC BY-SA 4.0, [lexique.org](http://www.lexique.org)) — the
  ranking. `freqlemfilms2` counts lemma occurrences per million words across
  ~50M words of film subtitles, `freqlemlivres` the same over a book corpus, and
  the two are averaged: subtitles alone over-rank interjections, books alone
  over-rank literary tenses.
- **English Wiktionary**, via [kaikki.org](https://kaikki.org)'s wiktextract
  dump (CC BY-SA 4.0) — English glosses, IPA and gender.

FreeDict's `fra-eng` was the obvious smaller alternative and was measured first:
it glosses only 82% of this list, missing words as common as `pied`, `acheter`
and `sœur`. Wiktionary covers 100% of it. The dump is ~550 MB, so the build
distils it to a ~6 MB TSV on first run and deletes the raw file; later builds
read only the distilled cache.

Two things the build has to fix rather than pass through:

- Lexique lists the whole determiner and pronoun paradigm as lemmas of its own —
  `cette`, `ces`, `ma`, `nos`, `une`, `les`, `des` are each an entry — which
  would fill the top of a *vocabulary* list with the same handful of words in
  every form. Wiktionary's `form_of` says which lemma each inflects, so their
  frequency is **folded into** that lemma and the duplicate row dropped. 1820
  rows fold this way, which is why `le`, `un` and `à` rank where they do.
- Lexique spells the ligatures apart (`coeur`, `oeil`), Wiktionary files them
  under `cœur` and `œil`. Those are `alt_of` rather than `form_of` — the same
  word respelled, not a different form of it — so the build follows the pointer
  and displays the dictionary spelling. Search accepts either.

### 日本語

- **JMdict** (EDRDG, CC BY-SA 4.0) — the vocabulary, readings, glosses, and the
  ranking. Its `nfXX` priority tags divide the Mainichi Shimbun corpus's
  commonest 24,000 words into bands of 500, so `nf01`–`nf06` *is* the top 3000.
- [`hingston/japanese`](https://github.com/hingston/japanese) — a MeCab token
  frequency list in strict frequency order. Far too noisy to rank from on its own
  (it is full of particles, punctuation and Latin letters), but the `nf` bands
  are unordered internally and this orders words *within* a band, which JMdict
  cannot.
- [`Doublevil/JmdictFurigana`](https://github.com/Doublevil/JmdictFurigana)
  (CC BY-SA 4.0) — the alignment of each reading onto the individual kanji of its
  spelling.
- **KANJIDIC2** (EDRDG, CC BY-SA 4.0) — school grade per kanji, which is what
  "difficult" means in the furigana modes.

The Mainichi corpus writes figures in fullwidth digits, so `３０`, `２００` and
`３０００` each earn a priority tag; they are dropped as not being vocabulary,
and the list tops itself back up from `nf07`.

## Build & run

```sh
npm install
npm start          # run from source
npm run app        # (re)build ~/Applications/Lang.app
npm run data       # regenerate the three frequency tables
```

`npm run app` compiles `launcher/launch.c` into the bundle and draws the icon
procedurally (`scripts/make-icon.js` — a gruvbox 米字格 practice grid holding a
三, its three strokes in the three status colors). The launcher needs the
project's absolute path; it is passed to the compiler from wherever `make-app.js`
is running rather than written down anywhere, so moving or renaming the project
only needs `npm run app` again.

### Why the launcher is a compiled binary

Same three traps as Drive and Quip IDE, and the comments in `launcher/launch.c`
spell them out:

- macOS TCC attributes file access to the *executing binary*; a shell-script
  launcher gets silently denied and the app simply never starts.
- LaunchServices starts apps with a `PATH` that has no `node`, so the launcher
  sets a Homebrew-first `PATH` before spawning anything.
- The launcher **waits on** Electron instead of `exec`ing into it. This process
  is the one macOS identifies as `Lang.app`, and qcommand focuses a running app
  by finding that process and walking to the descendant that owns a window.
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

## Layout

```
main.js              window, menu, progress + prefs persistence, deck registry
preload.js           the window.lang bridge
index.html           one screen, shared by all three pages
src/renderer.js      the engine: selection, marking, filtering, summary, audio
src/decks.js         the per-language parts: identity, rendering, search, detail
src/style.css        gruvbox-hard, matching Quip IDE and Drive
scripts/build-*.js   the three data builders
launcher/launch.c    the ~/Applications/Lang.app stub
```

`renderer.js` knows nothing about any particular language; `decks.js` knows
nothing about selection or persistence. Adding a fourth language is a data file,
a deck adapter, and one row in `DECKS` in `main.js`.
