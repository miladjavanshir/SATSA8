#!/usr/bin/env node
'use strict';
/* Convert a JSON backup produced by tools/backup-pages.js into an idempotent
 * PostgreSQL restore script for Supabase SQL Editor.
 *
 * Usage:
 *   node tools/restore-backup-to-sql.js backup/app_pages_2026-12-19.json restore.sql
 */
const fs = require('fs');
const path = require('path');

const inFile = process.argv[2];
const outFile = process.argv[3];

if (!inFile || !outFile) {
  console.error('Usage: node tools/restore-backup-to-sql.js <backup.json> <out.sql>');
  process.exit(1);
}

const raw = fs.readFileSync(inFile, 'utf8');
const data = JSON.parse(raw);
const pagesObj = data && data.pages && typeof data.pages === 'object' ? data.pages : {};
const ids = Object.keys(pagesObj)
  .map(Number)
  .filter(n => Number.isInteger(n) && n >= 1)
  .sort((a, b) => a - b);

if (!ids.length) {
  console.error('No pages found in backup file.');
  process.exit(1);
}

function dollarQuote(str, baseTag = 'bk') {
  let tag = baseTag;
  let i = 0;
  while (str.includes(`$${tag}$`)) {
    i += 1;
    tag = `${baseTag}_${i}`;
  }
  return `$${tag}$${str}$${tag}$`;
}

const lines = [
  '-- ============================================================================',
  `-- Restorable snapshot generated from ${path.basename(inFile)}`,
  `-- Backup fetched_at: ${data.fetched_at || 'unknown'}`,
  `-- Total pages: ${ids.length}`,
  '-- Safe & idempotent: keeps whichever version is higher if row already exists.',
  '-- ============================================================================',
  'begin;',
  ''
];

for (const id of ids) {
  const row = pagesObj[String(id)];
  if (!row || typeof row !== 'object' || !row.content) continue;
  const contentJson = JSON.stringify(row.content);
  const version = Number.isInteger(Number(row.version)) && Number(row.version) > 0 ? Number(row.version) : 1;
  const updatedAt = typeof row.updated_at === 'string' && row.updated_at
    ? `'${row.updated_at.replace(/'/g, "''")}'::timestamptz`
    : 'now()';
  lines.push(
    `insert into public.app_pages (page_id, content, version, updated_at)`,
    `values (${id}, ${dollarQuote(contentJson)}::jsonb, ${version}, ${updatedAt})`,
    `on conflict (page_id) do update`,
    `  set content = excluded.content,`,
    `      version = excluded.version,`,
    `      updated_at = excluded.updated_at`,
    `  where public.app_pages.version < excluded.version;`,
    ''
  );
}

lines.push('commit;', '');
fs.mkdirSync(path.dirname(path.resolve(outFile)), { recursive: true });
fs.writeFileSync(outFile, lines.join('\n'), 'utf8');
console.log(`Generated ${outFile} with ${ids.length} pages.`);
