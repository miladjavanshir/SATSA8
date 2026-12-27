#!/usr/bin/env node
'use strict';
/* Read-only backup of every published page. Uses the PUBLIC publishable key that
 * is already shipped in supabase.js — no secret, no service role, no writes.
 *
 *   node tools/backup-pages.js --out backup/app_pages_YYYY-MM-DD.json
 *   node tools/backup-pages.js --url https://<project>.supabase.co \
 *        --key sb_publishable_... --batch-size 20 --checkpoint backup.ndjson \
 *        --out backup.json
 *
 * Features:
 *   - Batch fetching (page_id=in.(...)) instead of N+1 single-row calls
 *   - Full Jitter Exponential Backoff retries on 429/5xx/network errors
 *   - Automatic fallback to single-row fetch if a batch fails
 *   - Optional incremental NDJSON checkpoint with resume support
 *   - Atomic final write (.tmp -> rename)
 *
 * The output is accepted by:  node tools/payload-tools.js audit <file>
 *                             node tools/payload-tools.js unpack <in> <out>
 */
const fs = require('fs');
const path = require('path');

function arg(name, fallback) {
  const index = process.argv.indexOf('--' + name);
  return index > -1 && process.argv[index + 1] ? process.argv[index + 1] : fallback;
}
function defaultConfig() {
  try {
    const source = fs.readFileSync(path.join(__dirname, '..', 'supabase.js'), 'utf8');
    return {
      url: (source.match(/SUPABASE_URL\s*=\s*'([^']+)'/) || [])[1] || '',
      key: (source.match(/SUPABASE_PUBLISHABLE_KEY\s*=\s*'([^']+)'/) || [])[1] || ''
    };
  } catch (_) {
    return { url: '', key: '' };
  }
}

function fullJitterBackoff(attempt, baseMs = 500, capMs = 15000) {
  const exp = Math.min(capMs, baseMs * (2 ** Math.min(Math.max(0, attempt), 6)));
  return Math.max(150, Math.round(Math.random() * exp));
}
function sleep(ms) {
  return new Promise(resolve => setTimeout(resolve, ms));
}
function isRetriableStatus(status) {
  return status === 408 || status === 429 || (status >= 500 && status <= 599);
}
function parseRetryAfterMs(headerVal) {
  if (!headerVal) return 0;
  const secs = Number(headerVal);
  if (Number.isFinite(secs) && secs >= 0) return Math.min(60000, Math.round(secs * 1000));
  const at = Date.parse(headerVal);
  if (Number.isFinite(at)) return Math.min(60000, Math.max(0, at - Date.now()));
  return 0;
}
function chunk(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}
function loadCheckpoint(filePath) {
  const pages = {};
  if (!filePath || !fs.existsSync(filePath)) return pages;
  const lines = fs.readFileSync(filePath, 'utf8').split(/\r?\n/);
  for (const line of lines) {
    if (!line.trim()) continue;
    try {
      const row = JSON.parse(line);
      const id = Number(row?.page_id);
      if (Number.isInteger(id) && id >= 1) pages[id] = row;
    } catch (_) {
      // Ignore a potentially truncated trailing line from an interrupted run.
    }
  }
  return pages;
}
function appendCheckpoint(filePath, rows) {
  if (!filePath || !rows.length) return;
  fs.mkdirSync(path.dirname(path.resolve(filePath)), { recursive: true });
  const data = rows.map(r => JSON.stringify(r)).join('\n') + '\n';
  fs.appendFileSync(filePath, data, 'utf8');
}
function atomicWriteJson(filePath, obj) {
  const abs = path.resolve(filePath);
  fs.mkdirSync(path.dirname(abs), { recursive: true });
  const tmp = `${abs}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1), 'utf8');
  fs.renameSync(tmp, abs);
}

async function fetchWithRetry(fetchFn, fullUrl, headers, { maxAttempts = 4, timeoutMs = 20000 } = {}) {
  let lastError;
  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const response = await fetchFn(fullUrl, { headers, signal: controller.signal });
      clearTimeout(timer);
      if (response.ok) return await response.json();
      const body = await response.text().catch(() => '');
      const err = new Error(`HTTP ${response.status} ${body.slice(0, 200)}`);
      err.status = response.status;
      if (!isRetriableStatus(response.status) || attempt === maxAttempts - 1) throw err;
      const wait = parseRetryAfterMs(response.headers?.get?.('retry-after')) || fullJitterBackoff(attempt);
      await sleep(wait);
      lastError = err;
    } catch (error) {
      clearTimeout(timer);
      if (error.status && !isRetriableStatus(error.status)) throw error;
      lastError = error;
      if (attempt === maxAttempts - 1) throw lastError;
      await sleep(fullJitterBackoff(attempt));
    }
  }
  throw lastError;
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { fullJitterBackoff, isRetriableStatus, parseRetryAfterMs, chunk, loadCheckpoint, appendCheckpoint, atomicWriteJson, fetchWithRetry };
}

if (require.main === module) {
  (async () => {
    const defaults = defaultConfig();
    const url = (arg('url', defaults.url) || '').replace(/\/+$/, '');
    const key = arg('key', defaults.key) || '';
    const out = arg('out', `app_pages_${new Date().toISOString().slice(0, 10)}.json`);
    const batchSize = Math.max(1, Math.min(100, Number(arg('batch-size', '20')) || 20));
    const checkpoint = arg('checkpoint', '');
    if (!/^https:\/\//.test(url) || !key) {
      console.error('A Supabase URL and publishable key are required (--url/--key or supabase.js).');
      process.exit(2);
    }
    const headers = { apikey: key, accept: 'application/json' };
    const get = query => fetchWithRetry(fetch, `${url}/rest/v1/${query}`, headers);

    console.log(`Reading page list (read-only, batch-size=${batchSize})…`);
    const list = [];
    const pageSize = 200;
    for (let offset = 0; ; offset += pageSize) {
      const batch = await get(`app_pages?select=page_id,version,updated_at&order=page_id&limit=${pageSize}&offset=${offset}`);
      if (!Array.isArray(batch) || !batch.length) break;
      list.push(...batch);
      if (batch.length < pageSize) break;
    }

    const pages = loadCheckpoint(checkpoint);
    const resumed = Object.keys(pages).length;
    if (resumed) console.log(`Resumed ${resumed} page(s) from checkpoint ${checkpoint}`);

    const missingIds = [];
    for (const meta of list) {
      const id = Number(meta.page_id);
      if (!Number.isInteger(id) || id < 1) continue;
      const existing = pages[id];
      if (existing && Number(existing.version) === Number(meta.version)) continue;
      missingIds.push(id);
    }

    const batches = chunk(missingIds, batchSize);
    for (const ids of batches) {
      const inList = ids.join(',');
      try {
        const rows = await get(`app_pages?select=page_id,version,updated_at,content&page_id=in.(${inList})&order=page_id`);
        if (Array.isArray(rows) && rows.length) {
          for (const row of rows) {
            const id = Number(row.page_id);
            if (Number.isInteger(id) && id >= 1) pages[id] = row;
          }
          appendCheckpoint(checkpoint, rows);
        }
        process.stdout.write(`[${rows.length}]`);
      } catch (batchErr) {
        // Fallback: fetch each id individually with retry so one huge row does not fail the whole batch.
        process.stdout.write('!');
        for (const id of ids) {
          const rows = await get(`app_pages?select=page_id,version,updated_at,content&page_id=eq.${id}`);
          if (rows && rows[0]) {
            pages[id] = rows[0];
            appendCheckpoint(checkpoint, [rows[0]]);
          }
          process.stdout.write('.');
        }
      }
    }

    const payload = {
      format: 'capability-book-pages-backup-v1',
      fetchedAt: new Date().toISOString(),
      source: url,
      pages
    };
    atomicWriteJson(out, payload);
    const total = Buffer.byteLength(JSON.stringify(payload));
    console.log(`\n${Object.keys(pages).length} page(s), ${(total / 1024 / 1024).toFixed(2)} MiB → ${out}`);
    console.log(`Verify with: node tools/payload-tools.js audit ${out}`);
  })().catch(error => {
    console.error('backup failed:', error.message);
    process.exitCode = 1;
  });
}
