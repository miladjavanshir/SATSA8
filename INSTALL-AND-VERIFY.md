# Install, migrate and verify

Everything in this folder is a drop-in replacement for the current site plus an
optional, additive database migration.

## 0. Back up first (no writes to your project)

```bash
cd book
node tools/backup-pages.js --out ../backup/app_pages_$(date +%F).json
node tools/payload-tools.js audit ../backup/app_pages_*.json
```

`backup-pages.js` only performs `GET` requests with the public publishable key
that is already in `supabase.js`. The produced file contains the content of every
published page and is accepted by `payload-tools.js`.

## 1. Deploy the client

Replace the site files with this folder's files (keep the same names):
`index.html`, `cloud.js`, `supabase.js`, `supabase-js.js`, `purify.min.js`,
`source-format.js`, `table-fullscreen.js`, `auto-translate.js`, `ux.js`, `ux.css`,
`book-effects.js`, `book-effects.css`, the Bootstrap files and the fonts you use.

`index.html` now requests `cloud.js?v=payload-contract-2`; a hard reload
(Ctrl+F5) makes browsers fetch the new file.

Optional but recommended: keep `tools/`, `tests/`, `supabase/` and `docs/` on the
web root as well — they are static files and do not run in the browser.

## 2. Database (recommended, additive)

Run in the Supabase SQL Editor, in this order:

1. `supabase/migrations/20261219_00_dump_server_state.sql` — read-only; keep the
   output, it is the proof of which limit rejected your save.
2. `supabase/migrations/20261219_01_payload_contract.sql` — creates
   `app_payload_contract`, `app_page_contract()`, `app_page_payload_violations()`,
   `app_diagnose_page_payload()`. It changes no table, no policy and no RPC body.
   After this, the browser reads the real limits at login and preflights exactly.
3. *(optional)* `supabase/migrations/20261219_02_save_page_native_extras.sql` —
   replaces `app_save_page` with the contract-aware implementation, keeps the old
   definition in `app_function_backup`, makes `DETAIL` name the rejected field and
   lets the client send `extraTables`/`contactExtras` natively.
   **Read the header of that file first** and compare with the body you dumped in
   step 1. Rollback: `supabase/migrations/20261219_90_rollback_save_page.sql`.

Nothing needs a service key: all of it runs in the SQL Editor as the project owner.

## 3. Verify in the browser

1. Sign in as the page owner, open the page that failed, press **تأیید**.
2. If the payload still exceeds a limit, the save panel now names the field:
   `فیلد ردشده: certificates — 612345 / 1048576 بایت`.
3. If the field is oversized but compressible, the client packs it losslessly and
   the save completes; the panel reports that no text or table data was removed.
4. Reload the page (`Ctrl+F5`): the content must be identical.

Local checks:

```js
BookCloud.contract()    // limits the client adopted from the database
BookCloud.limits()
```

## 4. Run the automated tests

```bash
cd tests
npm install            # jsdom, fake-indexeddb, @electric-sql/pglite
node --test --test-force-exit unit.test.js integration.test.js db.test.js smoke.test.js
npm run test:corpus
```

`corpus.test.js` needs a probe build that exposes the internal send function; the
test script creates it automatically. The one-command runner does everything:

```bash
cd tests && npm install && ./run-all.sh
```

The corpus suite replays the 50 real pages of the production database
(`../forensics/backup/app_pages_backup.json`) through the real transport against a
deliberately stricter contract (certificates 128 KiB, contacts 64 KiB, cells
32 KiB) and asserts that (a) nothing violates the contract and (b) every text and
image survives unchanged.

## 5. Recovering a draft that is still stuck

1. Open the page, press **«دریافت پشتیبان پیش‌نویس»** in the save panel.
2. `node tools/payload-tools.js audit draft.json` → shows per-field sizes.
3. `node tools/payload-tools.js unpack draft.json clean.json` → expands any
   compressed fields into plain HTML.
4. Paste the `payload` into the SQL editor:
   `select public.app_diagnose_page_payload('<payload>'::jsonb);`
   → the database answers with the violating field, size and limit.

Drafts are never deleted by the new client; a draft parked as `validation` by the
previous version is retried automatically at the next login.

## 6. Restoring pages from a backup

```sql
-- content of one page, straight from a backup file
update public.app_pages
   set content = '<content json>'::jsonb,
       version = version + 1,
       updated_at = now()
 where page_id = 17;
```

Always take a fresh backup before a restore. `version + 1` keeps every browser's
`p_base_version` handling correct (stale drafts open the conflict flow instead of
overwriting the restored copy).
