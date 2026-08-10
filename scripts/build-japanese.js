// Regenerates data/japanese.json — the 3000 most common Japanese words in
// frequency order, each with its reading, part of speech, English gloss and
// per-kanji furigana.
//
// Four upstream sources:
//
//   JMdict_e            JMdict (EDRDG, CC BY-SA 4.0). Supplies the vocabulary,
//                       readings and glosses — and the ranking. Its `nfXX`
//                       priority tags divide the Mainichi Shimbun corpus's
//                       24,000 commonest words into bands of 500, so nf01–nf06
//                       *is* the top 3000. The bands are unordered internally,
//                       which is what ja_words.txt is for.
//   ja_words.txt        hingston/japanese — a MeCab token-frequency list in
//                       strict frequency order. Far too noisy to rank from on
//                       its own (it is full of particles, punctuation and Latin
//                       letters), but it orders words *within* an nf band, which
//                       JMdict cannot.
//   JmdictFurigana.txt  Doublevil/JmdictFurigana (CC BY-SA 4.0) — the alignment
//                       of each JMdict reading onto the individual kanji of its
//                       spelling. Deriving this is genuinely hard (お母さん is
//                       お-かあ-さん, not お-か-あさん), so it is worth a source
//                       of its own.
//   kanjidic2.xml       KANJIDIC2 (EDRDG, CC BY-SA 4.0) — school grade per
//                       kanji, which is what "difficult" means below.

const fs = require('fs');
const path = require('path');
const { source, DATA } = require('./lib/fetch');

const COUNT = 3000;
const OUT = path.join(DATA, 'japanese.json');

const JMDICT_URL = 'http://ftp.edrdg.org/pub/Nihongo/JMdict_e.gz';
const KANJIDIC_URL = 'http://ftp.edrdg.org/pub/Nihongo/kanjidic2.xml.gz';
const FURIGANA_URL = 'https://github.com/Doublevil/JmdictFurigana/releases/download/2.3.1%2B2026-07-25/JmdictFurigana.txt';
const FREQ_URL = 'https://raw.githubusercontent.com/hingston/japanese/master/44998-japanese-words.txt';

// A kanji counts as difficult — and so gets furigana in the list's default
// mode — when it is not one of the 1,026 kyōiku kanji taught in Japanese
// elementary school. KANJIDIC2 grades those 1–6; grade 8 is the rest of the
// jōyō set (taught in secondary school), 9 and 10 are name kanji, and an
// ungraded character is outside jōyō altogether.
const KYOIKU_MAX = 6;

const isKanji = ch => {
  const c = ch.codePointAt(0);
  return (c >= 0x4e00 && c <= 0x9fff) || (c >= 0x3400 && c <= 0x4dbf);
};

// JMdict's part-of-speech entities are full sentences ("noun (common)
// (futsuumeishi)"); the list wants a tag.
const POS = [
  [/^noun \(common\)/, 'n'],
  [/^noun,/, 'n'],
  [/^noun /, 'n'],
  [/^pronoun/, 'pron'],
  [/^numeric/, 'num'],
  [/^counter/, 'ctr'],
  [/^suffix/, 'suf'],
  [/^prefix/, 'pref'],
  [/Ichidan verb/, 'v'],
  [/Godan verb/, 'v'],
  [/^suru verb/, 'v'],
  [/^Kuru verb/, 'v'],
  [/verb/, 'v'],
  [/^adjective \(keiyoushi\)/, 'adj-i'],
  [/^adjectival nouns/, 'adj-na'],
  [/^na-adjective/, 'adj-na'],
  [/^no-adjective/, 'adj-no'],
  [/adjective/, 'adj'],
  [/^adverb/, 'adv'],
  [/^conjunction/, 'conj'],
  [/^particle/, 'part'],
  [/^interjection/, 'int'],
  [/^expressions/, 'exp'],
  [/^auxiliary/, 'aux'],
  [/^copula/, 'cop'],
  [/^pre-noun adjectival/, 'adn'],
];

const shortPos = full => (POS.find(([re]) => re.test(full)) || [null, ''])[1];

// ---------- furigana ----------

// JmdictFurigana lines are `spelling|reading|0:かん;1:じ`, where each segment is
// a character index (or an `a-b` index range, for readings that cannot be split
// across the kanji they cover — 一人 is ひとり as a unit, not ひと + り).
function parseFurigana(text) {
  const map = new Map();
  for (const raw of text.split('\n')) {
    // The release ships with a BOM.
    const line = raw.replace(/^﻿/, '').trim();
    if (!line) continue;
    const p = line.split('|');
    if (p.length !== 3) continue;
    map.set(`${p[0]}|${p[1]}`, p[2]);
  }
  return map;
}

// Turns a spelling plus its furigana spec into the ruby runs the list renders:
// [surface, reading | null, difficult] per run, covering the whole word in
// order. Kana runs carry no reading; a kanji run's reading is shown or hidden
// according to the app's furigana mode, and `difficult` is what the default
// mode filters on.
function rubyRuns(word, reading, spec, grade) {
  const chars = [...word];
  // index -> reading, for indices a kanji run starts at, plus how long it runs.
  const at = new Map();
  if (spec) {
    for (const part of spec.split(';')) {
      const [range, r] = part.split(':');
      if (!r) continue;
      const [a, b] = range.split('-').map(Number);
      if (!Number.isInteger(a)) continue;
      at.set(a, { len: (Number.isInteger(b) ? b : a) - a + 1, reading: r });
    }
  }

  const runs = [];
  for (let i = 0; i < chars.length;) {
    const ruby = at.get(i);
    if (ruby) {
      const surface = chars.slice(i, i + ruby.len).join('');
      const hard = [...surface].some(ch => {
        if (!isKanji(ch)) return false;
        const g = grade.get(ch);
        return !g || g > KYOIKU_MAX;
      });
      runs.push(hard ? [surface, ruby.reading, 1] : [surface, ruby.reading]);
      i += ruby.len;
      continue;
    }
    // Everything between two ruby runs is kana (or punctuation) and reads as
    // itself; merge it into a single run so the markup stays small.
    let j = i;
    while (j < chars.length && !at.has(j)) j++;
    runs.push([chars.slice(i, j).join('')]);
    i = j;
  }

  // No alignment available (22 of the 3000 — mostly fullwidth-digit numerals
  // like ３０００ and 北京). Annotating the whole word is still correct, just
  // coarser, and it keeps every kanji word furigana-able.
  if (!runs.some(r => r[1]) && [...word].some(isKanji)) return [[word, reading, 1]];
  return runs;
}

// ---------- build ----------

module.exports = function buildJapanese() {
  const xml = source('JMdict_e', JMDICT_URL, { gunzip: true });

  // JMdict abbreviates every tag as an XML entity declared in its own DTD, so
  // the expansions come out of the file's prologue rather than a table here.
  const entity = new Map();
  for (const m of xml.matchAll(/<!ENTITY\s+(\S+)\s+"([^"]*)">/g)) entity.set(m[1], m[2]);
  if (entity.size < 100) throw new Error(`build-japanese: JMdict_e declared only ${entity.size} entities`);

  const grade = new Map();
  const kd = source('kanjidic2.xml', KANJIDIC_URL, { gunzip: true });
  for (const m of kd.matchAll(/<character>([\s\S]*?)<\/character>/g)) {
    const lit = /<literal>(.)<\/literal>/.exec(m[1]);
    const g = /<grade>(\d+)<\/grade>/.exec(m[1]);
    if (lit) grade.set(lit[1], g ? Number(g[1]) : 0);
  }
  if (grade.size < 5000) throw new Error(`build-japanese: kanjidic2.xml looks truncated (${grade.size} characters)`);

  const furigana = parseFurigana(source('JmdictFurigana.txt', FURIGANA_URL));
  if (furigana.size < 50000) throw new Error(`build-japanese: JmdictFurigana.txt looks truncated (${furigana.size} entries)`);

  // Position in the token-frequency list, for ordering within an nf band.
  const order = new Map();
  source('ja_words.txt', FREQ_URL).split('\n').forEach((w, i) => {
    const t = w.trim();
    if (t && !order.has(t)) order.set(t, i);
  });

  const entries = [];
  for (const e of xml.match(/<entry>[\s\S]*?<\/entry>/g) || []) {
    const nf = /<(?:ke|re)_pri>nf(\d+)<\/(?:ke|re)_pri>/.exec(e);
    if (!nf) continue;
    const band = Number(nf[1]);
    if (band > 7) continue;                    // nf01–nf06 is 2963 words; nf07 tops it up

    const kebs = [...e.matchAll(/<keb>([^<]+)<\/keb>/g)].map(m => m[1]);
    const rebs = [...e.matchAll(/<reb>([^<]+)<\/reb>/g)].map(m => m[1]);
    if (!rebs.length) continue;
    const word = kebs[0] || rebs[0];
    const kana = rebs[0];
    // The Mainichi corpus writes figures in fullwidth digits, so ３０, ２００ and
    // ３０００ each earn a priority tag. They are not vocabulary.
    if (/[0-9０-９]/.test(word)) continue;

    // The first sense is the primary one; later senses are the long tail of
    // secondary readings that a frequency list has no room for.
    const sense = /<sense>([\s\S]*?)<\/sense>/.exec(e)?.[1] || '';
    const gloss = [...sense.matchAll(/<gloss>([^<]+)<\/gloss>/g)].map(m => m[1]);
    if (!gloss.length) continue;
    const pos = [...sense.matchAll(/<pos>&([^;]+);<\/pos>/g)]
      .map(m => shortPos(entity.get(m[1]) || ''))
      .filter(Boolean);

    entries.push({
      band,
      // Rank inside the band. Words the token list never saw sort to the end of
      // their band rather than jumping ahead of words it did see.
      within: order.has(word) ? order.get(word) : (order.has(kana) ? order.get(kana) : Infinity),
      word,
      kana,
      pos: [...new Set(pos)].slice(0, 2).join(', '),
      def: gloss.slice(0, 3).join('; '),
      senses: (e.match(/<sense>/g) || []).length,
    });
  }

  entries.sort((a, b) => a.band - b.band || a.within - b.within || a.word.localeCompare(b.word));
  const picked = entries.slice(0, COUNT);
  if (picked.length !== COUNT) throw new Error(`build-japanese: only ${picked.length} words available`);

  let withRuby = 0;
  let hard = 0;
  const out = picked.map((e, i) => {
    const row = { rank: i + 1, word: e.word, kana: e.kana, def: e.def, band: e.band };
    if (e.pos) row.pos = e.pos;
    if ([...e.word].some(isKanji)) {
      row.ruby = rubyRuns(e.word, e.kana, furigana.get(`${e.word}|${e.kana}`), grade);
      withRuby++;
      if (row.ruby.some(r => r[2])) hard++;
    }
    return row;
  });

  fs.mkdirSync(DATA, { recursive: true });
  fs.writeFileSync(OUT, JSON.stringify(out));

  console.log(`  wrote ${out.length} words to ${path.relative(process.cwd(), OUT)}`);
  console.log(`  ${withRuby} written with kanji, ${hard} containing a non-kyōiku kanji`);
  console.log(`  ${out.filter(r => !r.pos).length} without a part of speech`);
};

if (require.main === module) module.exports();
