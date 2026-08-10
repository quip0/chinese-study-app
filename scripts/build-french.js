// Regenerates data/french.json — the 3000 most common French lemmas in
// frequency order, each with its part of speech, gender, IPA and an English
// gloss.
//
// Two upstream sources:
//
//   Lexique383.tsv  Lexique 3.83 (CC BY-SA 4.0, lexique.org) — the standard
//                   French lexical database. Supplies the ranking: `freqlemfilms2`
//                   counts lemma occurrences per million words across ~50M words
//                   of film subtitles, `freqlemlivres` the same over a book
//                   corpus. Averaging the two ranks a word by how common it is
//                   in speech *and* in writing, which is what a learner wants —
//                   subtitles alone over-rank interjections (ouais, hein), books
//                   alone over-rank literary tenses.
//   wikt_fr.jsonl   English Wiktionary's French entries, via kaikki.org's
//                   wiktextract dump (CC BY-SA 4.0). Supplies English glosses,
//                   IPA and noun gender. FreeDict's fra-eng was the obvious
//                   smaller alternative and was measured first: it glosses only
//                   82% of this list, missing words as common as `pied`,
//                   `acheter` and `sœur`. Wiktionary covers essentially all of
//                   it.
//
// The Wiktionary dump is ~550 MB, so it is distilled to a ~1 MB TSV on first
// build and the raw file deleted — see scripts/lib/fetch.js.

const fs = require('fs');
const path = require('path');
const readline = require('readline');
const { execFileSync } = require('child_process');
const { source, distilled, refresh, DATA, SRC } = require('./lib/fetch');

const COUNT = 3000;
const OUT = path.join(DATA, 'french.json');

const LEXIQUE_URL = 'http://www.lexique.org/databases/Lexique383/Lexique383.tsv';
const WIKT_URL = 'https://kaikki.org/dictionary/French/kaikki.org-dictionary-French.jsonl';

// Lexique's `cgram` categories collapsed onto the short labels the list shows,
// paired with the Wiktionary part-of-speech names that mean the same thing.
// The pairing is what lets a gloss be chosen by sense rather than by spelling:
// `être` is both a verb ("to be") and a noun ("a being"), and the list wants
// whichever one the frequency row is actually about.
const POS = {
  NOM: { label: 'n', wikt: ['noun'] },
  VER: { label: 'v', wikt: ['verb'] },
  AUX: { label: 'v', wikt: ['verb'] },
  ADJ: { label: 'adj', wikt: ['adj'] },
  ADV: { label: 'adv', wikt: ['adv'] },
  PRE: { label: 'prep', wikt: ['prep'] },
  CON: { label: 'conj', wikt: ['conj'] },
  ONO: { label: 'intj', wikt: ['intj'] },
  'ADJ:num': { label: 'num', wikt: ['num', 'adj', 'det'] },
  'ADJ:ind': { label: 'det', wikt: ['det', 'adj', 'pron'] },
  'ADJ:pos': { label: 'det', wikt: ['det', 'adj'] },
  'ADJ:dem': { label: 'det', wikt: ['det', 'adj'] },
  'ADJ:int': { label: 'det', wikt: ['det', 'adj'] },
  'ART:def': { label: 'art', wikt: ['article', 'det'] },
  'ART:ind': { label: 'art', wikt: ['article', 'det'] },
  'PRO:per': { label: 'pron', wikt: ['pron'] },
  'PRO:dem': { label: 'pron', wikt: ['pron'] },
  'PRO:ind': { label: 'pron', wikt: ['pron'] },
  'PRO:int': { label: 'pron', wikt: ['pron'] },
  'PRO:rel': { label: 'pron', wikt: ['pron'] },
  'PRO:pos': { label: 'pron', wikt: ['pron'] },
  LIA: { label: '', wikt: [] },
};

// The reverse mapping, for the handful of rows glossed off their own part of
// speech. `une` is such a row: Lexique counts it as a pronoun, Wiktionary only
// documents it as the noun "front page (of a publication)", and labelling that
// gloss "pron." would be worse than relabelling the row.
const WIKT_LABEL = {
  noun: 'n', name: 'n', verb: 'v', adj: 'adj', adv: 'adv', prep: 'prep',
  conj: 'conj', pron: 'pron', det: 'det', article: 'art', num: 'num',
  intj: 'intj', particle: 'part', contraction: 'contr', phrase: 'phr',
  prefix: 'pref', suffix: 'suf',
};

// ---------- Wiktionary ----------

// Walks the 550 MB JSONL once and emits one TSV row per (word, pos):
//   word \t pos \t gender \t ipa \t inflects \t respells \t gloss; gloss; gloss
//
// Only the fields the app shows survive, which is what makes the distilled
// cache three orders of magnitude smaller than its input.
//
// The last two columns are both pointers at another entry, recorded only when
// this one has no sense of its own, and the difference between them matters:
//
//   inflects  "plural of bijou", "feminine singular of ce". Lexique lists the
//             whole determiner and pronoun paradigm as separate lemmas — cette,
//             ces, ma, nos, une, les and des are each an entry there — which
//             would fill the top of a *vocabulary* list with the same handful of
//             words in every form. These get folded into the lemma.
//   respells  "alternative spelling of cœur". Lexique writes the ligatures apart
//             (coeur, soeur, oeil, oeuvre), so this is the same word under the
//             spelling the dictionary files it by, and the entry to display.
async function distillWiktionary(rawPath) {
  const rl = readline.createInterface({
    input: fs.createReadStream(rawPath, { encoding: 'utf8' }),
    crlfDelay: Infinity,
  });

  const clean = s => (s || '').replace(/[\t\n\r]/g, ' ');
  const out = new Map();                       // "word\tpos" -> row
  for await (const line of rl) {
    if (!line) continue;
    let e;
    try { e = JSON.parse(line); } catch { continue; }
    if (e.lang_code !== 'fr' || !e.word || !e.pos) continue;

    const glosses = [];
    let inflects = '';
    let respells = '';
    for (const s of e.senses || []) {
      const tags = s.tags || [];
      // wiktextract splits these deliberately: `form_of` is a grammatical form
      // of another word, `alt_of` is another way of writing the same word.
      if (s.form_of || tags.includes('form-of') || tags.includes('inflection-of')) {
        const t = (s.form_of || s.alt_of || [])[0];
        if (!inflects && t && t.word) inflects = t.word;
        continue;
      }
      if (s.alt_of) {
        const t = s.alt_of[0];
        if (!respells && t && t.word) respells = t.word;
        continue;
      }
      if (!s.glosses || !s.glosses.length) continue;
      const g = s.glosses[s.glosses.length - 1].trim();
      if (g && !glosses.includes(g)) glosses.push(g);
      if (glosses.length >= 3) break;
    }
    if (!glosses.length && !inflects && !respells) continue;

    const tags = new Set((e.tags || []).concat(...(e.senses || []).map(s => s.tags || [])));
    const gender = tags.has('masculine') && tags.has('feminine') ? 'mf'
      : tags.has('masculine') ? 'm'
      : tags.has('feminine') ? 'f'
      : '';

    const ipa = (e.sounds || []).find(s => s.ipa)?.ipa || '';

    const key = `${e.word}\t${e.pos}`;
    // Wiktionary splits some words across several etymologies; the first block
    // is the primary sense, so keep it and merge nothing in behind it.
    if (out.has(key)) continue;
    out.set(key, [e.word, e.pos, gender, clean(ipa), clean(inflects), clean(respells),
      clean(glosses.join('; '))].join('\t'));
  }
  return [...out.values()].join('\n') + '\n';
}

// distilled() is synchronous by design (every other source is), so the async
// walk runs in a child process and the parent just waits for the file.
function wiktionaryTable() {
  const cache = path.join(SRC, 'wikt_fr.tsv');
  if (!fs.existsSync(cache) || refresh) {
    execFileSync(process.execPath, [__filename, '--distill'].concat(refresh ? ['--refresh'] : []),
      { stdio: 'inherit' });
  }
  const map = new Map();                       // word -> { pos -> entry }
  for (const line of fs.readFileSync(cache, 'utf8').split('\n')) {
    if (!line) continue;
    const [word, pos, gender, ipa, inflects, respells, def] = line.split('\t');
    if (!word || (!def && !inflects && !respells)) continue;
    if (!map.has(word)) map.set(word, new Map());
    if (!map.get(word).has(pos)) map.get(word).set(pos, { word, pos, gender, ipa, inflects, respells, def });
  }
  return map;
}

// Lexique spells the ligatures apart — coeur, soeur, oeil, oeuvre, voeu — while
// Wiktionary (and modern French) writes cœur, sœur, œil, œuvre, vœu. Trying the
// ligature form too finds the entry for words Wiktionary files only under it.
const ligature = w => (/oe|ae/.test(w) ? w.replace(/oe/g, 'œ').replace(/ae/g, 'æ') : null);

// Picks the Wiktionary entry for one (word, part of speech) pair. The entry
// whose part of speech matches the frequency row wins — `être` is a verb "to be"
// and a noun "a being", and the row knows which it counted. Failing that, any
// entry that actually glosses something; failing that, whatever is there, so the
// caller can still see a respells/inflects pointer.
function pick(senses, wantedPos) {
  if (!senses) return null;
  for (const p of wantedPos) {
    if (senses.has(p)) return { entry: senses.get(p), onPos: true };
  }
  for (const entry of senses.values()) {
    if (entry.def) return { entry, onPos: false };
  }
  return { entry: senses.values().next().value, onPos: false };
}

// Resolves a frequency row to the entry that should be shown for it, following
// alternative spellings to the form the dictionary files the word under (coeur
// -> cœur). Returns null when Wiktionary has no French entry for the word at
// all, and `{ inflects }` when the row is a grammatical form to fold away.
function lookup(wikt, word, wantedPos) {
  let hit = null;
  for (const spelling of [word, ligature(word)]) {
    if (!spelling) continue;
    hit = pick(wikt.get(spelling), wantedPos);
    if (hit) break;
  }
  if (!hit) return null;

  // One hop is enough — Wiktionary does not chain "alternative spelling of" —
  // and refusing to loop means a bad cross-reference can't hang the build.
  if (!hit.entry.def && hit.entry.respells) {
    const target = pick(wikt.get(hit.entry.respells), wantedPos);
    if (target?.entry.def) return { spelling: hit.entry.respells, entry: target.entry, onPos: target.onPos };
  }
  return { spelling: hit.entry.word, entry: hit.entry, onPos: hit.onPos };
}

// ---------- Lexique ----------

// One row per (lemma, cgram) at its highest frequency, ordered by the mean of
// the subtitle and book frequencies.
function lexiqueLemmas(tsv) {
  const lines = tsv.split('\n');
  const header = lines[0].split('\t');
  const col = Object.fromEntries(header.map((h, i) => [h.trim(), i]));
  for (const need of ['ortho', 'lemme', 'cgram', 'genre', 'phon', 'islem', 'freqlemfilms2', 'freqlemlivres']) {
    if (!(need in col)) throw new Error(`build-french: Lexique383.tsv is missing column "${need}"`);
  }

  const agg = new Map();
  for (let i = 1; i < lines.length; i++) {
    const f = lines[i].split('\t');
    if (f.length < header.length) continue;
    if (f[col.islem] !== '1') continue;                  // inflected forms aren't vocabulary items
    const word = f[col.lemme].trim();
    const pos = f[col.cgram].trim();
    if (!word || !pos || !POS[pos]) continue;
    // `l'`, `d'`, `qu'` are listed as lemmas of their own; they are elisions of
    // le/de/que, which are already in the list.
    if (/['’]$/.test(word)) continue;
    // Multi-word lemmas ("est-ce que") aren't single vocabulary items and have
    // no dictionary entry to gloss them with.
    if (/\s/.test(word)) continue;

    const freq = ((parseFloat(f[col.freqlemfilms2]) || 0) + (parseFloat(f[col.freqlemlivres]) || 0)) / 2;
    const key = `${word}\t${pos}`;
    const prev = agg.get(key);
    if (!prev || prev.freq < freq) {
      agg.set(key, { word, pos, freq, gender: f[col.genre].trim() });
    }
  }
  return [...agg.values()].sort((a, b) => b.freq - a.freq);
}

// ---------- build ----------

module.exports = function buildFrench() {
  const rows = lexiqueLemmas(source('Lexique383.tsv', LEXIQUE_URL));
  const wikt = wiktionaryTable();

  // Pass 1 — resolve each frequency row against Wiktionary and fold inflected
  // forms into the lemma they inflect. `cette` and `ces` become weight on `ce`
  // rather than three near-duplicate rows near the top of the list; the same
  // for les/des/au → le/de/à and toutes/certains/ceux → tout/certain/celui.
  const folded = new Map();                    // display word -> entry
  const extra = new Map();                     // display word -> frequency folded in
  let dropped = 0;
  let inflections = 0;

  for (const r of rows) {
    const hit = lookup(wikt, r.word, POS[r.pos].wikt);
    // Present in the subtitle corpus but not a French word Wiktionary knows:
    // `to`, `in`, `com`, `drifter` and other English that leaked through.
    if (!hit) { dropped++; continue; }

    if (!hit.entry.def && hit.entry.inflects) {
      extra.set(hit.entry.inflects, (extra.get(hit.entry.inflects) || 0) + r.freq);
      inflections++;
      continue;
    }
    // Neither a gloss nor a pointer worth following: a spelling Wiktionary
    // knows of but says nothing about.
    if (!hit.entry.def) { dropped++; continue; }

    // A lemma that is both a noun and a verb (`pouvoir`, `livre`) appears once,
    // under whichever reading the frequency ranks higher.
    if (folded.has(hit.spelling)) continue;
    folded.set(hit.spelling, {
      word: hit.spelling,
      pos: hit.onPos ? POS[r.pos].label : (WIKT_LABEL[hit.entry.pos] || POS[r.pos].label),
      gender: r.gender || hit.entry.gender || '',
      ipa: hit.entry.ipa,
      def: hit.entry.def,
      freq: r.freq,
      onPos: hit.onPos,
    });
  }

  // Pass 2 — add the folded-in frequency, re-sort, and take the top slice.
  for (const [word, freq] of extra) {
    const e = folded.get(word);
    if (e) e.freq += freq;
  }

  const picked = [...folded.values()].sort((a, b) => b.freq - a.freq).slice(0, COUNT);
  if (picked.length !== COUNT) throw new Error(`build-french: only ${picked.length} lemmas available`);

  const out = picked.map((e, i) => {
    const row = {
      rank: i + 1,
      word: e.word,
      pos: e.pos,
      def: e.def,
      freq: Math.round(e.freq * 100) / 100,
    };
    // Lexique's `genre` is authoritative and covers more of the list than
    // Wiktionary's tags do; the tags fill the gaps.
    if (e.gender && e.pos === 'n') row.gender = e.gender;
    if (e.ipa) row.ipa = e.ipa;
    return row;
  });

  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));

  const offPos = picked.filter(e => !e.onPos).length;
  console.log(`  wrote ${out.length} words to ${path.relative(process.cwd(), OUT)}`);
  console.log(`  folded ${inflections} inflected forms into their lemmas, dropped ${dropped} non-French rows`);
  console.log(`  ${COUNT - offPos} glossed on the matching part of speech, ${offPos} on another`);
};

// `node scripts/build-french.js --distill` is the child process spawned above.
if (require.main === module) {
  if (process.argv.includes('--distill')) {
    distilled('wikt_fr.tsv', 'wikt_fr.jsonl', WIKT_URL, distillWiktionary)
      .catch(err => { console.error(`build-french: ${err.message}`); process.exit(1); });
  } else {
    module.exports();
  }
}
