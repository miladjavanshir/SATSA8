/* Capability Book — Client-Side Inverted Index + BM25 Search Engine
   Supports Persian/English normalization, ZWNJ-agnostic matching (صفحه‌ها / صفحه ها / صفحهها),
   field-weighted BM25 ranking, prefix matching, Damerau-Levenshtein fuzzy fallback,
   and incremental version-keyed caching. Zero external dependencies. */
(function (root) {
  'use strict';

  const WEIGHTS = Object.freeze({
    company: 3.5,
    equip: 2.5,
    about: 1.8,
    cert: 1.5,
    contacts: 1.0
  });

  const K1 = 1.2;
  const B = 0.75;

  /* ---- 1. Persian + English + Digit + ZWNJ Normalization ---- */
  function normalize(input) {
    if (!input) return '';
    return String(input)
      .toLowerCase()
      // Unify Arabic/Persian digits to ASCII
      .replace(/[\u06F0-\u06F9\u0660-\u0669]/g, d => {
        const c = d.charCodeAt(0);
        return String(c >= 0x06F0 ? c - 0x06F0 : c - 0x0660);
      })
      .replace(/\u066B/g, '.')
      .replace(/\u066C/g, ',')
      .replace(/\u066A/g, '%')
      // Unify Persian/Arabic letter variants
      .replace(/[\u064A\u0649\u0626]/g, '\u06CC') // ي ى ئ -> ی
      .replace(/\u0643/g, '\u06A9')               // ك -> ک
      .replace(/[\u0629\u06C0]/g, '\u0647')       // ة ۀ -> ه
      .replace(/[\u0622\u0623\u0625]/g, '\u0627') // آ أ إ -> ا
      .replace(/\u0624/g, '\u0648')               // ؤ -> و
      // Remove diacritics and tatweel
      .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
      // Treat ZWNJ, NBSP, and common punctuation as spaces
      .replace(/[\u200c\u200d\u200b\u00a0]+/g, ' ')
      .replace(/[^\p{L}\p{N}.%+-]+/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function compact(input) {
    return normalize(input).replace(/\s+/g, '');
  }

  function tokenize(normText) {
    if (!normText) return [];
    const raw = normText.split(' ');
    const out = [];
    for (let i = 0; i < raw.length; i++) {
      const tok = raw[i];
      if (!tok) continue;
      if (tok.length >= 2 || /\d/.test(tok)) out.push(tok);
    }
    return out;
  }

  /* ---- 2. Fast Damerau-Levenshtein with Early Exit ---- */
  function damerauLevenshtein(a, b, maxDist) {
    const la = a.length;
    const lb = b.length;
    if (Math.abs(la - lb) > maxDist) return maxDist + 1;
    if (a === b) return 0;

    // 3-row rolling buffer (OSA variant: transposition counts as 1)
    let prevPrev = null;
    let prev = new Int32Array(lb + 1);
    for (let j = 0; j <= lb; j++) prev[j] = j;

    for (let i = 1; i <= la; i++) {
      const curr = new Int32Array(lb + 1);
      curr[0] = i;
      let rowMin = curr[0];
      const ca = a.charCodeAt(i - 1);
      for (let j = 1; j <= lb; j++) {
        const cb = b.charCodeAt(j - 1);
        const cost = ca === cb ? 0 : 1;
        let val = prev[j] + 1;               // deletion
        const ins = curr[j - 1] + 1;         // insertion
        const sub = prev[j - 1] + cost;      // substitution
        if (ins < val) val = ins;
        if (sub < val) val = sub;
        if (
          prevPrev &&
          i > 1 && j > 1 &&
          ca === b.charCodeAt(j - 2) &&
          a.charCodeAt(i - 2) === cb
        ) {
          const trans = prevPrev[j - 2] + 1;
          if (trans < val) val = trans;
        }
        curr[j] = val;
        if (val < rowMin) rowMin = val;
      }
      if (rowMin > maxDist) return maxDist + 1;
      prevPrev = prev;
      prev = curr;
    }
    return prev[lb];
  }

  function maxFuzzyDistance(token) {
    const len = token.length;
    if (len < 3) return 0;
    if (len <= 5) return 1;
    return 2;
  }

  /* ---- 3. Version-Keyed Incremental Inverted Index ---- */
  function createIndex() {
    let cachedPages = new Map(); // pageId -> { sig, docIds }
    let docs = [];               // docId -> { id, page, section, scope, text, norm, compact, weight, len, tf }
    let inverted = new Map();    // token -> Array<{ docId, tf }>
    let df = new Map();          // token -> doc count
    let vocab = [];              // sorted unique tokens
    let totalDocs = 0;
    let avgdl = 1;
    let dirtyIndex = true;

    function pageSignature(page, version, fields) {
      // Combine version with length + light checksum so unsaved local edits invalidate cleanly
      let hash = 2166136261 >>> 0;
      const str = version + '|' + fields.length;
      for (let i = 0; i < str.length; i++) {
        hash ^= str.charCodeAt(i);
        hash = Math.imul(hash, 16777619) >>> 0;
      }
      for (let i = 0; i < fields.length; i++) {
        const txt = fields[i].text || '';
        hash ^= txt.length;
        hash = Math.imul(hash, 16777619) >>> 0;
        if (txt.length > 0) {
          hash ^= txt.charCodeAt(0) ^ txt.charCodeAt(txt.length - 1);
          hash = Math.imul(hash, 16777619) >>> 0;
        }
      }
      return `${page}:${version}:${fields.length}:${hash}`;
    }

    function rebuildInverted() {
      inverted = new Map();
      df = new Map();
      let totalLen = 0;
      let activeCount = 0;
      const activeDocs = [];

      for (let i = 0; i < docs.length; i++) {
        const d = docs[i];
        if (!d) continue;
        const newId = activeDocs.length;
        d.id = newId;
        activeDocs.push(d);
        activeCount++;
        totalLen += d.len;
        d.tf.forEach((freq, tok) => {
          let list = inverted.get(tok);
          if (!list) {
            list = [];
            inverted.set(tok, list);
          }
          list.push({ docId: newId, tf: freq });
          df.set(tok, (df.get(tok) || 0) + 1);
        });
      }
      docs = activeDocs;
      totalDocs = activeCount;
      avgdl = activeCount > 0 ? Math.max(1, totalLen / activeCount) : 1;
      vocab = [...inverted.keys()].sort();
      dirtyIndex = false;
    }

    function sync(pageEntries) {
      // pageEntries: Array<{ page, version, fields: Array<{ section, text, scope }> }>
      const seen = new Set();
      let changed = false;

      for (let i = 0; i < pageEntries.length; i++) {
        const entry = pageEntries[i];
        const page = Number(entry.page);
        seen.add(page);
        const version = Number(entry.version) || 0;
        const fields = Array.isArray(entry.fields) ? entry.fields : [];
        const sig = pageSignature(page, version, fields);
        const existing = cachedPages.get(page);
        if (existing && existing.sig === sig) continue;

        // Mark old docs of this page for removal
        if (existing) {
          for (const oldId of existing.docIds) docs[oldId] = null;
        }
        const docIds = [];
        for (let j = 0; j < fields.length; j++) {
          const f = fields[j];
          const text = String(f.text || '').trim();
          if (!text) continue;
          const norm = normalize(text);
          if (!norm) continue;
          const toks = tokenize(norm);
          const tf = new Map();
          for (let k = 0; k < toks.length; k++) {
            const t = toks[k];
            tf.set(t, (tf.get(t) || 0) + 1);
          }
          const docId = docs.length;
          docs.push({
            id: docId,
            page,
            section: f.section || '',
            scope: f.scope || 'book',
            text,
            norm,
            compact: norm.replace(/\s+/g, ''),
            weight: WEIGHTS[f.scope] || 1.0,
            len: Math.max(1, toks.length),
            tf
          });
          docIds.push(docId);
        }
        cachedPages.set(page, { sig, docIds });
        changed = true;
      }

      // Remove pages no longer present
      for (const [page, existing] of cachedPages.entries()) {
        if (!seen.has(page)) {
          for (const oldId of existing.docIds) docs[oldId] = null;
          cachedPages.delete(page);
          changed = true;
        }
      }

      if (changed || dirtyIndex) rebuildInverted();
    }

    function bm25Idf(docFreq) {
      return Math.log(1 + (totalDocs - docFreq + 0.5) / (docFreq + 0.5));
    }

    function bm25TermScore(tf, docLen, idf) {
      return idf * ((tf * (K1 + 1)) / (tf + K1 * (1 - B + B * (docLen / avgdl))));
    }

    function search(terms, opts = {}) {
      if (dirtyIndex) rebuildInverted();
      const allowedScopes = opts.scopes || null;
      const enableFuzzy = opts.fuzzy !== false;
      const limit = Number(opts.limit) > 0 ? Number(opts.limit) : 500;

      const rawTerms = (Array.isArray(terms) ? terms : [terms])
        .map(t => normalize(t))
        .filter(Boolean);
      const uniqueTerms = [...new Set(rawTerms)];
      if (!uniqueTerms.length || !totalDocs) return [];

      const scores = new Map(); // docId -> { score, matchType, matchedTerm, at }

      const addScore = (docId, delta, matchType, matchedTerm) => {
        const d = docs[docId];
        if (!d) return;
        if (allowedScopes && allowedScopes[d.scope] === false) return;
        let rec = scores.get(docId);
        if (!rec) {
          rec = { score: 0, matchType, matchedTerm, at: -1 };
          scores.set(docId, rec);
        }
        rec.score += delta;
        const rank = { exact: 3, prefix: 2, fuzzy: 1 };
        if ((rank[matchType] || 0) > (rank[rec.matchType] || 0)) {
          rec.matchType = matchType;
          rec.matchedTerm = matchedTerm;
        }
      };

      const seenExactTokens = new Set();

      for (let ti = 0; ti < uniqueTerms.length; ti++) {
        const qNorm = uniqueTerms[ti];
        const qCompact = qNorm.replace(/\s+/g, '');
        const qTokens = tokenize(qNorm);

        // A) Exact token BM25 matches via inverted index
        for (let k = 0; k < qTokens.length; k++) {
          const qt = qTokens[k];
          seenExactTokens.add(qt);
          const postings = inverted.get(qt);
          if (postings && postings.length) {
            const idf = bm25Idf(postings.length);
            for (let p = 0; p < postings.length; p++) {
              const { docId, tf } = postings[p];
              const d = docs[docId];
              addScore(docId, bm25TermScore(tf, d.len, idf) * d.weight, 'exact', qNorm);
            }
          }

          // B) Prefix matches via binary search over sorted vocab
          let lo = 0, hi = vocab.length;
          while (lo < hi) {
            const mid = (lo + hi) >>> 1;
            if (vocab[mid] < qt) lo = mid + 1;
            else hi = mid;
          }
          for (let vi = lo; vi < vocab.length && vi < lo + 40; vi++) {
            const vtok = vocab[vi];
            if (!vtok.startsWith(qt)) break;
            if (vtok === qt) continue;
            const pList = inverted.get(vtok);
            if (!pList) continue;
            const idf = bm25Idf(pList.length);
            for (let p = 0; p < pList.length; p++) {
              const { docId, tf } = pList[p];
              const d = docs[docId];
              addScore(docId, bm25TermScore(tf, d.len, idf) * d.weight * 0.75, 'prefix', qNorm);
            }
          }
        }

        // C) Exact phrase / ZWNJ-agnostic compact substring bonus
        // Ensures "صفحهها", "صفحه ها", and "صفحه‌ها" all match identically.
        if (qCompact.length >= 2) {
          for (let docId = 0; docId < docs.length; docId++) {
            const d = docs[docId];
            if (allowedScopes && allowedScopes[d.scope] === false) continue;
            const phraseAt = d.norm.indexOf(qNorm);
            if (phraseAt >= 0) {
              const isWholeWord = (qTokens.length > 1) || d.tf.has(qNorm);
              addScore(docId, (isWholeWord ? 6.0 : 2.5) * d.weight, isWholeWord ? 'exact' : 'prefix', qNorm);
              const rec = scores.get(docId);
              if (rec && (rec.at < 0 || phraseAt < rec.at)) rec.at = phraseAt;
            } else if (qCompact.length >= 3 && d.compact.includes(qCompact)) {
              addScore(docId, 5.0 * d.weight, 'exact', qNorm);
              const rec = scores.get(docId);
              if (rec && rec.at < 0) rec.at = 0;
            }
          }
        }
      }

      // D) Fuzzy fallback (Damerau-Levenshtein) when exact/prefix results are missing or sparse
      if (enableFuzzy && scores.size < 10) {
        const fuzzyTokens = [];
        for (let ti = 0; ti < uniqueTerms.length; ti++) {
          const toks = tokenize(uniqueTerms[ti]);
          for (let k = 0; k < toks.length; k++) {
            const t = toks[k];
            const distLimit = maxFuzzyDistance(t);
            if (distLimit > 0 && !fuzzyTokens.some(x => x.t === t)) {
              fuzzyTokens.push({ t, max: distLimit, qNorm: uniqueTerms[ti] });
            }
          }
        }
        for (let fi = 0; fi < fuzzyTokens.length; fi++) {
          const { t, max, qNorm } = fuzzyTokens[fi];
          for (let vi = 0; vi < vocab.length; vi++) {
            const cand = vocab[vi];
            if (cand === t || seenExactTokens.has(cand)) continue;
            if (Math.abs(cand.length - t.length) > max) continue;
            const dist = damerauLevenshtein(t, cand, max);
            if (dist <= max) {
              const pList = inverted.get(cand);
              if (!pList) continue;
              const idf = bm25Idf(pList.length);
              const penalty = dist === 1 ? 0.6 : 0.4;
              for (let p = 0; p < pList.length; p++) {
                const { docId, tf } = pList[p];
                const d = docs[docId];
                addScore(docId, bm25TermScore(tf, d.len, idf) * d.weight * penalty, 'fuzzy', qNorm);
              }
            }
          }
        }
      }

      const results = [];
      scores.forEach((rec, docId) => {
        const d = docs[docId];
        if (!d) return;
        const at = rec.at >= 0 ? rec.at : d.norm.indexOf(rec.matchedTerm);
        results.push({
          page: d.page,
          section: d.section,
          text: d.text,
          at,
          q: rec.matchedTerm,
          score: Number(rec.score.toFixed(4)),
          matchType: rec.matchType
        });
      });

      results.sort((a, b) => b.score - a.score || a.page - b.page);
      return results.slice(0, limit);
    }

    function stats() {
      return {
        pages: cachedPages.size,
        docs: totalDocs,
        terms: vocab.length,
        avgDocLength: Number(avgdl.toFixed(2))
      };
    }

    return { sync, search, stats };
  }

  const api = Object.freeze({
    normalize,
    compact,
    tokenize,
    damerauLevenshtein,
    createIndex,
    WEIGHTS
  });

  if (typeof module === 'object' && module.exports) {
    module.exports = api;
  }
  if (root) {
    root.BookSearchEngine = api;
  }
})(typeof window !== 'undefined' ? window : globalThis);
