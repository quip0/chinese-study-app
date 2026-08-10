'use strict';

// One adapter per language page. The renderer owns everything the three pages
// share — selection, marking, filtering, the summary bars, speech — and calls
// into here for the parts that genuinely differ: how an item is identified, how
// it is drawn, what counts as a search hit, and what the detail panel shows.
//
// `window.DECKS` is read by renderer.js; both are plain scripts because
// Chromium treats file:// as an opaque origin and refuses ES module imports
// from it.

// ---------- shared helpers ----------

const el = (tag, cls, text) => {
  const n = document.createElement(tag);
  if (cls) n.className = cls;
  if (text !== undefined) n.textContent = text;
  return n;
};

// Rows of `dt`/`dd` pairs under the detail panel's definition.
const facts = pairs => {
  const dl = document.createElement('dl');
  for (const [k, v] of pairs) {
    if (v === null || v === undefined || v === '') continue;
    dl.append(el('dt', null, k), el('dd', null, String(v)));
  }
  return dl;
};

// So typing "cun" finds "cǔn", "etre" finds "être" and "coeur" finds "cœur" —
// the diacritics are the only thing in the way, and a US keyboard has none of
// them. Pinyin's tone marks and French's accents both fall out of the same NFD
// decomposition; the ligatures do not decompose and are spelled out by hand.
const bare = s => s.normalize('NFD')
  .replace(/[̀-ͯ]/g, '')
  .toLowerCase()
  .replace(/œ/g, 'oe')
  .replace(/æ/g, 'ae');

// ---------- kana ----------

// Katakana and hiragana are the same syllables in two alphabets; searching
// should not care which one a word happens to be written in.
const toHiragana = s => s.replace(/[ァ-ヶ]/g, c => String.fromCharCode(c.charCodeAt(0) - 0x60));

// Enough of Hepburn to make the search box work with a Latin keyboard. Digraphs
// are listed before their first character so the longest match wins.
const ROMAJI = [
  ['きゃ', 'kya'], ['きゅ', 'kyu'], ['きょ', 'kyo'], ['しゃ', 'sha'], ['しゅ', 'shu'], ['しょ', 'sho'],
  ['ちゃ', 'cha'], ['ちゅ', 'chu'], ['ちょ', 'cho'], ['にゃ', 'nya'], ['にゅ', 'nyu'], ['にょ', 'nyo'],
  ['ひゃ', 'hya'], ['ひゅ', 'hyu'], ['ひょ', 'hyo'], ['みゃ', 'mya'], ['みゅ', 'myu'], ['みょ', 'myo'],
  ['りゃ', 'rya'], ['りゅ', 'ryu'], ['りょ', 'ryo'], ['ぎゃ', 'gya'], ['ぎゅ', 'gyu'], ['ぎょ', 'gyo'],
  ['じゃ', 'ja'], ['じゅ', 'ju'], ['じょ', 'jo'], ['びゃ', 'bya'], ['びゅ', 'byu'], ['びょ', 'byo'],
  ['ぴゃ', 'pya'], ['ぴゅ', 'pyu'], ['ぴょ', 'pyo'],
  ['あ', 'a'], ['い', 'i'], ['う', 'u'], ['え', 'e'], ['お', 'o'],
  ['か', 'ka'], ['き', 'ki'], ['く', 'ku'], ['け', 'ke'], ['こ', 'ko'],
  ['さ', 'sa'], ['し', 'shi'], ['す', 'su'], ['せ', 'se'], ['そ', 'so'],
  ['た', 'ta'], ['ち', 'chi'], ['つ', 'tsu'], ['て', 'te'], ['と', 'to'],
  ['な', 'na'], ['に', 'ni'], ['ぬ', 'nu'], ['ね', 'ne'], ['の', 'no'],
  ['は', 'ha'], ['ひ', 'hi'], ['ふ', 'fu'], ['へ', 'he'], ['ほ', 'ho'],
  ['ま', 'ma'], ['み', 'mi'], ['む', 'mu'], ['め', 'me'], ['も', 'mo'],
  ['や', 'ya'], ['ゆ', 'yu'], ['よ', 'yo'],
  ['ら', 'ra'], ['り', 'ri'], ['る', 'ru'], ['れ', 're'], ['ろ', 'ro'],
  ['わ', 'wa'], ['ゐ', 'i'], ['ゑ', 'e'], ['を', 'o'], ['ん', 'n'],
  ['が', 'ga'], ['ぎ', 'gi'], ['ぐ', 'gu'], ['げ', 'ge'], ['ご', 'go'],
  ['ざ', 'za'], ['じ', 'ji'], ['ず', 'zu'], ['ぜ', 'ze'], ['ぞ', 'zo'],
  ['だ', 'da'], ['ぢ', 'ji'], ['づ', 'zu'], ['で', 'de'], ['ど', 'do'],
  ['ば', 'ba'], ['び', 'bi'], ['ぶ', 'bu'], ['べ', 'be'], ['ぼ', 'bo'],
  ['ぱ', 'pa'], ['ぴ', 'pi'], ['ぷ', 'pu'], ['ぺ', 'pe'], ['ぽ', 'po'],
  ['ぁ', 'a'], ['ぃ', 'i'], ['ぅ', 'u'], ['ぇ', 'e'], ['ぉ', 'o'],
  ['ゃ', 'ya'], ['ゅ', 'yu'], ['ょ', 'yo'], ['ー', ''],
];

function romaji(kana) {
  const h = toHiragana(kana);
  let out = '';
  for (let i = 0; i < h.length;) {
    // A small tsu doubles the next consonant: がっこう -> gakkou.
    if (h[i] === 'っ') {
      const rest = romaji(h.slice(i + 1));
      return out + (rest[0] || '') + rest;
    }
    const hit = ROMAJI.find(([k]) => h.startsWith(k, i));
    if (hit) { out += hit[1]; i += hit[0].length; }
    else { out += h[i]; i++; }
  }
  return out;
}

// ---------- Chinese ----------
//
// Progress is always keyed by the SIMPLIFIED character, whichever script is on
// screen — the toggle is a display choice, not a different set of characters to
// learn. So `char` stays the identity everywhere and only rendering consults
// the current script. 1188 of the 3000 have a distinct traditional form; the
// rest are written identically and carry no `trad` field at all.

const zh = {
  id: 'zh',
  layout: 'grid',
  controls: ['script'],
  // macOS names these voices the same way in both regions; they are the
  // clearest of the defaults, and anything else in the language is an
  // acceptable fallback.
  voices: { simplified: ['Tingting', 'Sinji'], traditional: ['Meijia'] },

  idOf: c => c.char,
  lang: view => (view.script === 'traditional' ? 'zh-TW' : 'zh-CN'),
  preferredVoices: view => zh.voices[view.script] || [],
  // The engine is given the character, not our pinyin: pinyin text gets read as
  // letters, and the character is what carries tone and any context the engine
  // does use.
  speechText: (c, view) => zh.glyph(c, view),
  glyph: (c, view) => (view.script === 'traditional' && c.trad ? c.trad[0] : c.char),

  matches(c, q) {
    if (!q) return true;
    const b = bare(q);
    return c.char.includes(q) ||
      (c.trad && c.trad.some(t => t.includes(q))) ||
      bare(c.pinyin).includes(b) ||
      c.def.toLowerCase().includes(b) ||
      String(c.rank) === q;
  },

  cell(c, view) {
    const n = el('button', 'cell', zh.glyph(c, view));
    n.title = `${c.rank}. ${c.char}${c.trad ? ` / ${c.trad.join(' ')}` : ''} ${c.pinyin} — ${c.def}`;
    return n;
  },

  detail(panel, c, view, status) {
    const glyph = el('div', `glyph s-${status}`, zh.glyph(c, view));
    glyph.title = 'Play pronunciation (S)';
    panel.appendChild(glyph);

    // Show the counterpart form under the glyph, so the character's other
    // script is always one glance away instead of requiring a toggle.
    if (c.trad) {
      let text = view.script === 'traditional' ? `简 ${c.char}` : `繁 ${c.trad[0]}`;
      // 229 characters merge several traditional forms into one simplified one
      // (发 is both 發 and 髮). Naming the rest avoids implying a 1:1 mapping.
      if (view.script === 'simplified' && c.trad.length > 1) {
        text += ` (also ${c.trad.slice(1).join(' ')})`;
      }
      panel.appendChild(el('div', 'd-other', text));
    }

    panel.appendChild(el('div', 'd-reading', c.pinyin));
    panel.appendChild(el('div', 'd-def', c.def));
    panel.appendChild(facts([
      ['rank', `#${c.rank}`],
      ['radical', c.radical],
      ['strokes', c.strokes],
      ['HSK', c.hsk || '—'],
    ]));
  },
};

// ---------- French ----------

const POS_TITLE = {
  n: 'noun', v: 'verb', adj: 'adjective', adv: 'adverb', prep: 'preposition',
  conj: 'conjunction', pron: 'pronoun', det: 'determiner', art: 'article',
  num: 'numeral', intj: 'interjection',
};

const GENDER = { m: 'masculine', f: 'feminine', mf: 'masculine or feminine' };

const fr = {
  id: 'fr',
  layout: 'list',
  controls: [],
  voices: ['Thomas', 'Amélie', 'Audrey'],

  idOf: w => w.word,
  lang: () => 'fr-FR',
  preferredVoices: () => fr.voices,
  speechText: w => w.word,

  matches(w, q) {
    if (!q) return true;
    const b = bare(q);
    return bare(w.word).includes(b) ||
      w.def.toLowerCase().includes(b) ||
      (w.ipa || '').includes(q) ||
      w.pos === b ||
      String(w.rank) === q;
  },

  row(w) {
    const n = el('button', 'row');
    n.append(
      el('span', 'r-rank', w.rank),
      el('span', 'r-word', w.word),
      el('span', 'r-pos', w.gender ? `${w.pos}. ${w.gender}` : `${w.pos}.`),
      el('span', 'r-reading', w.ipa || ''),
      el('span', 'r-def', w.def),
    );
    n.title = `${w.rank}. ${w.word} — ${w.def}`;
    return n;
  },

  detail(panel, w, view, status) {
    const word = el('div', `glyph word s-${status}`, w.word);
    word.title = 'Play pronunciation (S)';
    panel.appendChild(word);
    if (w.ipa) panel.appendChild(el('div', 'd-reading', w.ipa));
    panel.appendChild(el('div', 'd-def', w.def));
    panel.appendChild(facts([
      ['rank', `#${w.rank}`],
      ['part of speech', POS_TITLE[w.pos] || w.pos],
      ['gender', GENDER[w.gender] || null],
      // Lexique counts occurrences per million words of running text, averaged
      // over its film-subtitle and book corpora.
      ['per million', w.freq],
    ]));
  },
};

// ---------- Japanese ----------
//
// `ruby` is the word split into runs of [surface, reading?, difficult?]. Every
// kanji run gets an <rt> whether or not it is currently shown, so the furigana
// modes are a CSS switch rather than a rebuild of 3000 rows — and so the rows
// keep one height as the mode changes.

const ja = {
  id: 'ja',
  layout: 'list',
  controls: ['furigana'],
  voices: ['Kyoko', 'Otoya'],

  // 市場 is two words — いちば a marketplace, しじょう a market in the economic
  // sense — and they are marked known independently.
  idOf: w => `${w.word}|${w.kana}`,
  lang: () => 'ja-JP',
  preferredVoices: () => ja.voices,
  // The kanji spelling, not the kana: it is what disambiguates homophones for
  // the engine, and 市場 read as いちば or しじょう comes out right either way.
  speechText: w => w.word,

  matches(w, q) {
    if (!q) return true;
    const b = bare(q);
    return w.word.includes(q) ||
      w.kana.includes(q) ||
      toHiragana(w.kana).includes(toHiragana(q)) ||
      romaji(w.kana).includes(b) ||
      w.def.toLowerCase().includes(b) ||
      String(w.rank) === q;
  },

  // <ruby>問<rt>もん</rt></ruby><ruby>題<rt>だい</rt></ruby>, with kana runs as
  // bare text.
  ruby(w) {
    const wrap = el('span', 'jp');
    for (const [surface, reading, hard] of w.ruby || [[w.word]]) {
      if (!reading) { wrap.appendChild(document.createTextNode(surface)); continue; }
      const r = el('ruby', null, surface);
      r.appendChild(el('rt', hard ? 'hard' : null, reading));
      wrap.appendChild(r);
    }
    return wrap;
  },

  row(w) {
    const n = el('button', 'row');
    const word = el('span', 'r-word');
    word.appendChild(ja.ruby(w));
    n.append(
      el('span', 'r-rank', w.rank),
      word,
      el('span', 'r-pos', w.pos || ''),
      el('span', 'r-reading', w.kana),
      el('span', 'r-def', w.def),
    );
    n.title = `${w.rank}. ${w.word} (${w.kana}) — ${w.def}`;
    return n;
  },

  detail(panel, w, view, status) {
    const word = el('div', `glyph jp-glyph s-${status}`);
    word.appendChild(ja.ruby(w));
    word.title = 'Play pronunciation (S)';
    panel.appendChild(word);
    panel.appendChild(el('div', 'd-reading', w.kana));
    panel.appendChild(el('div', 'd-def', w.def));
    panel.appendChild(facts([
      ['rank', `#${w.rank}`],
      ['part of speech', w.pos || '—'],
      ['romaji', romaji(w.kana)],
      // JMdict groups the newspaper corpus's commonest 24,000 words into bands
      // of 500; band 1 is the commonest.
      ['frequency band', `${(w.band - 1) * 500 + 1}–${w.band * 500}`],
    ]));
  },
};

window.DECKS = { zh, fr, ja };
