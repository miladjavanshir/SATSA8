'use strict';
/* Lightweight, zero-dependency automated tests for search-engine.js.
   Uses only Node.js built-in modules (node:test, node:assert/strict). */
const test = require('node:test');
const assert = require('node:assert/strict');
const SE = require('../search-engine.js');

function buildSampleIndex() {
  const index = SE.createIndex();
  index.sync([
    {
      page: 10,
      version: 1,
      fields: [
        { scope: 'company', section: 'عنوان', text: 'شرکت توربین‌سازی ایران' },
        { scope: 'about', section: 'معرفی', text: 'صفحه‌های معرفی توانمندی‌های تولیدی و مهندسی' },
        { scope: 'equip', section: 'تجهیزات', text: 'توربین گازی صنعتی مدل 250 مگاوات' }
      ]
    },
    {
      page: 12,
      version: 1,
      fields: [
        { scope: 'company', section: 'عنوان', text: 'صنایع پمپ و کمپرسور' },
        { scope: 'about', section: 'معرفی', text: 'صفحه ها و کاتالوگ تجهیزات پالایشگاهی' },
        { scope: 'contacts', section: 'تماس', text: 'تلفن ۰۲۱-۱۲۳۴۵۶۷۸ ایمیل info@example.test' }
      ]
    },
    {
      page: 25,
      version: 1,
      fields: [
        { scope: 'about', section: 'معرفی', text: 'صفحهها برای ارائه سوابق فنی و استانداردها' },
        { scope: 'contacts', section: 'تماس', text: 'توربین گازی در بخش تماس ذکر شده است' },
        { scope: 'cert', section: 'گواهینامه', text: 'ISO 9001 و گواهینامه کیفیت بین‌المللی' }
      ]
    }
  ]);
  return index;
}

test('normalize() unifies Arabic/Persian letters, digits, diacritics, tatweel and punctuation', () => {
  assert.equal(SE.normalize('ي ى ئ ك ة ۀ آ أ إ ؤ'), 'ی ی ی ک ه ه ا ا ا و');
  assert.equal(SE.normalize('۰۱۲۳۴۵۶۷۸۹ ٠١٢٣٤٥٦٧٨٩'), '0123456789 0123456789');
  assert.equal(SE.normalize('۱۲٫۵٪ و ۱٬۰۰۰'), '12.5% و 1 000');
  assert.equal(SE.normalize('تُـوربِـیْـن\u0640\u0640'), 'توربین');
  assert.equal(SE.normalize('  شرکت,  صنعتی!  '), 'شرکت صنعتی');
  assert.equal(SE.normalize(''), '');
  assert.equal(SE.normalize(null), '');
});

test('ZWNJ / half-space variants normalize and match identically', () => {
  const withZwnj = 'صفحه‌ها';
  const withSpace = 'صفحه ها';
  const joined = 'صفحهها';

  assert.equal(SE.normalize(withZwnj), SE.normalize(withSpace));
  assert.equal(SE.compact(withZwnj), SE.compact(joined));
  assert.equal(SE.compact(withSpace), SE.compact(joined));

  const index = buildSampleIndex();
  const rZwnj = index.search(withZwnj, { fuzzy: false });
  const rSpace = index.search(withSpace, { fuzzy: false });
  const rJoined = index.search(joined, { fuzzy: false });

  const pagesOf = rows => rows.map(r => r.page).sort((a, b) => a - b);
  assert.deepEqual(pagesOf(rZwnj), [10, 12, 25]);
  assert.deepEqual(pagesOf(rSpace), [10, 12, 25]);
  assert.deepEqual(pagesOf(rJoined), [10, 12, 25]);
});

test('BM25 returns finite numeric scores, honors field weights and sorts descending with page tie-breaker', () => {
  const index = buildSampleIndex();
  const results = index.search('توربین', { fuzzy: false });

  assert.ok(results.length >= 2);
  for (const r of results) {
    assert.equal(typeof r.score, 'number');
    assert.ok(Number.isFinite(r.score) && r.score > 0);
  }
  // company (3.5) and equip (2.5) on page 10 outrank contacts (1.0) on page 25
  assert.equal(results[0].page, 10);
  for (let i = 1; i < results.length; i++) {
    const prev = results[i - 1];
    const curr = results[i];
    assert.ok(prev.score > curr.score || (prev.score === curr.score && prev.page <= curr.page));
  }

  // Exact tie-breaker check: identical field content on pages 30 and 5
  const tieIndex = SE.createIndex();
  tieIndex.sync([
    { page: 30, version: 1, fields: [{ scope: 'about', section: 's', text: 'ولفرام صنعتی' }] },
    { page: 5, version: 1, fields: [{ scope: 'about', section: 's', text: 'ولفرام صنعتی' }] }
  ]);
  const tieResults = tieIndex.search('ولفرام', { fuzzy: false });
  assert.deepEqual(tieResults.map(r => r.page), [5, 30]);
});

test('damerauLevenshtein() and fuzzy fallback handle substitutions and transpositions', () => {
  assert.equal(SE.damerauLevenshtein('توربین', 'تورببن', 2), 1); // substitution
  assert.equal(SE.damerauLevenshtein('turbine', 'trubine', 2), 1); // transposition
  assert.ok(SE.damerauLevenshtein('abc', 'abcdef', 2) > 2); // early exit

  const index = SE.createIndex();
  index.sync([
    { page: 1, version: 1, fields: [{ scope: 'equip', section: 'تجهیزات', text: 'کمپرسور گریز از مرکز turbine' }] }
  ]);

  // Transposition typo matches via fuzzy fallback
  const fuzzyTrans = index.search('trubine');
  assert.equal(fuzzyTrans.length, 1);
  assert.equal(fuzzyTrans[0].page, 1);
  assert.equal(fuzzyTrans[0].matchType, 'fuzzy');

  // Single-char typo in Persian word matches via fuzzy fallback
  const fuzzySub = index.search('کمپروسور');
  assert.equal(fuzzySub.length, 1);
  assert.equal(fuzzySub[0].matchType, 'fuzzy');

  // Disabling fuzzy prevents fallback match
  assert.deepEqual(index.search('trubine', { fuzzy: false }), []);

  // Very short tokens (< 3 chars) do not trigger fuzzy matching
  assert.deepEqual(index.search('xz'), []);
});

test('prefix matching, empty queries, empty index, limit and scope filtering work as expected', () => {
  const empty = SE.createIndex();
  assert.deepEqual(empty.search('توربین'), []);
  assert.deepEqual(empty.stats(), { pages: 0, docs: 0, terms: 0, avgDocLength: 1 });

  const index = buildSampleIndex();
  assert.deepEqual(index.search(''), []);
  assert.deepEqual(index.search('   '), []);

  // Prefix match: "کمپرس" -> "کمپرسور"
  const prefixRes = index.search('کمپرس', { fuzzy: false });
  assert.ok(prefixRes.length >= 1);
  assert.equal(prefixRes[0].page, 12);
  assert.equal(prefixRes[0].matchType, 'prefix');

  // Limit
  assert.equal(index.search('صفحه', { limit: 1 }).length, 1);

  // Scope filter
  const noEquip = index.search('توربین', { scopes: { company: false, equip: false, about: false, cert: false, contacts: true }, fuzzy: false });
  assert.ok(noEquip.length >= 1);
  assert.ok(noEquip.every(r => r.page === 25));
});

test('incremental sync() updates modified pages, removes deleted pages and updates stats()', () => {
  const index = buildSampleIndex();
  const s1 = index.stats();
  assert.equal(s1.pages, 3);
  assert.ok(s1.docs > 0 && s1.terms > 0 && s1.avgDocLength >= 1);

  // Update page 10 and remove page 25
  index.sync([
    {
      page: 10,
      version: 2,
      fields: [{ scope: 'equip', section: 'تجهیزات', text: 'الکتروموتور ضدانفجار' }]
    },
    {
      page: 12,
      version: 1,
      fields: [
        { scope: 'company', section: 'عنوان', text: 'صنایع پمپ و کمپرسور' },
        { scope: 'about', section: 'معرفی', text: 'صفحه ها و کاتالوگ تجهیزات پالایشگاهی' },
        { scope: 'contacts', section: 'تماس', text: 'تلفن ۰۲۱-۱۲۳۴۵۶۷۸ ایمیل info@example.test' }
      ]
    }
  ]);

  assert.equal(index.stats().pages, 2);
  assert.ok(index.search('الکتروموتور', { fuzzy: false }).some(r => r.page === 10));
  assert.equal(index.search('ISO', { fuzzy: false }).length, 0);
});
