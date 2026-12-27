# Technical audit & remediation — Capability Book (Persian industrial capability book)

**Date:** 2026-12-19 · **Scope:** whole web application (`index.html` + 18 sibling
files, 50 live pages, ~1.0 MB of client code) and the database contract behind
`app_save_page`.
**Reported failure:** `SQLSTATE 22023 — APP_INVALID_PAGE_PAYLOAD`; the draft is
preserved but the save can never complete.

---

## خلاصهٔ مدیریتی (فارسی)

خطای `APP_INVALID_PAGE_PAYLOAD` ناشی از یک «مقدار خیلی بزرگ در یک ستون دیتابیس»
نیست؛ ناشی از **نبودِ قرارداد مشخص بین مرورگر و تابع ذخیره‌سازی** است:

* مرورگر فقط یک سقف کلی ۴ مگابایتی می‌شناخت و اندازهٔ هیچ فیلدی را جداگانه
  بررسی نمی‌کرد، در حالی که سرور هر فیلد را جداگانه می‌سنجد و در صورت رد شدن فقط
  `22023` برمی‌گرداند، بدون نام فیلد.
* برای دور زدن allow-list قدیمی سرور، جدول‌های اضافی و متادیتای صفحه به‌صورت
  Base64 داخل فیلد `certificates` بسته‌بندی می‌شد؛ همین کار حجم آن فیلد را
  ~۳۳٪ بزرگ‌تر و همهٔ داده‌های اضافی را در یک فیلد متمرکز می‌کرد.
* نتیجه: صفحه‌ای که ویرایشگر آن را می‌پذیرد می‌تواند هرگز ذخیره نشود، و کاربر
  نمی‌داند کدام فیلد مشکل دارد.

اصلاحات انجام‌شده (همه با آزمون واقعی):

1. **قرارداد صریح فیلدها** در هر دو سو؛ مرورگر سقف‌های واقعی را از تابع
   `app_page_contract()` می‌خواند و پیش از ارسال، همهٔ فیلدها را می‌سنجد.
2. **نام‌بردن فیلد ردشده** در پیام خطا (فیلد، اندازه، سقف) و در گزارش تشخیص.
3. **فشرده‌سازی بدون‌اتلاف** فیلد بزرگ به‌جای رد کردن آن؛ پیش‌نویس گروگان
   نمی‌ماند و هیچ متن یا جدولی حذف نمی‌شود (CRC + طول اصلی بررسی می‌شود).
4. **آزادکردن پیش‌نویس‌های گیرکرده** هنگام ورود و تلاش دوباره با منطق جدید.
5. **مسیر بومی** برای جدول‌های اضافی پس از اجرای مایگریشن (بدون بسته‌بندی Base64).
6. **ابزار بازیابی** (`tools/payload-tools.js`) و **مایگریشن‌های افزودنی و
   بازگشت‌پذیر** با تابع تشخیص سمت دیتابیس.

اعتبارسنجی: ۲۶ آزمون خودکار (۲۴ آزمون JS + ۲ آزمون کورپوس روی ۵۰ صفحهٔ واقعی)
روی PostgreSQL 16 و DOM واقعی اجرا و با موفقیت گذرانده شد؛ همهٔ ۵۰ صفحهٔ موجود
پس از اصلاح، حتی با سقف‌های سخت‌گیرانه‌تر (۱۲۸ کیلوبایت برای `certificates`)،
بدون نقص قرارداد و بدون تغییر متن/تصویر ذخیره می‌شوند.

---

## 1. Evidence base

| Evidence | How it was obtained |
|---|---|
| 50 live pages, 3,642,019 bytes of content | `GET /rest/v1/app_pages` with the public publishable key (read-only), snapshot in `forensics/backup/app_pages_backup.json` |
| RPC signature `app_save_page(uuid,int,jsonb,int)` | PostgREST resolved the call with `p_user_id, p_page_id, p_content, p_base_version` and answered `42501 permission denied for function app_save_page` (not `PGRST202`), so the names and types are correct |
| anon can read pages, not profiles/memberships | `401 / 42501` with the hint `GRANT SELECT ON public.app_profiles TO anon` |
| the server accepts 9 top-level keys | 47 of 50 stored pages carry `tableMeta`, `tableStyle`, `styleId` at top level |
| the server never received a packed extra table | 0 of 50 pages contain an `appExtraTables1:` marker, while 3 pages (69, 94, 95) contain `appPageMeta1:` markers written by the newest client |
| largest fields the server already accepted | `certificates` 221,474 B (page 46), `contacts[6]` 29,905 B (page 11), cell 11,363 B (page 94), document 282,055 B |
| the deployed SQL body | **not available** — it is not in the project and requires a secret key to read; `supabase/migrations/…_00_dump_server_state.sql` extracts it in one minute |

## 2. Dependency map (data path)

```
contenteditable / contenteditable-in-cell
   → snapshot()  (index.html)  → app payload {intro, table[], tableRows, tableCols,
        tableMeta[], tableStyle, certificates, contacts[9], contactExtras[][],
        extraTables[], styleId}
   → BookCloud.cleanPage()      sanitise DOMPurify + per-field normalise + size probe
   → IndexedDB outbox (cloud_queue)  ← draft lives here, survives reload
   → serverPageContent()        legacy marker packing | native keys
   → [ NEW ] enforceFieldBudget()   measure → pack over-budget fields → refuse with field name
   → supabase.rpc('app_save_page')
   → PostgreSQL app_save_page → validation → app_pages (jsonb, version, updated_at)
   → response row → cleanPage() → editor
```

The two places where data could become corrupt or lost were `cleanPage` (which
also ran the send-path builder, see F-3) and the packing functions (F-2).

## 3. Findings

Severity: **P0** security/data loss · **P1** core function broken · **P2** reliability/usability · **P3** minor.

### F-1 (P1) No per-field contract in the client — the direct cause of 22023
`cloud.js` guarded only `bytes(JSON.stringify(payload)) > 4 MiB`. Every individual
field was sent verbatim, whatever its size, while the RPC validates field by field
and answers `22023 / APP_INVALID_PAGE_PAYLOAD` without naming the field.
Measured head-room: the editor allows 500×50 = 25,000 cells and 100 extra tables,
i.e. payloads two orders of magnitude larger than anything the server has ever
accepted (282 KB).
**Fix:** `PAGE_CONTRACT` + `measurePagePayload()` + `enforceFieldBudget()`;
limits are read from the database at login (`app_page_contract()`), with the
documented defaults as fallback.

### F-2 (P1) Base64 marker packing concentrated all extra data in one field
`serverPageContent()` packed `extraTables` and page metadata into `certificates`
(base64 JSON inside a `title` attribute, +33 % before HTML escaping) and postal /
telefax / extra contact boxes into `contacts[6]`.
Consequences: (a) the first field to exceed a server cap is the one the user cannot
see or shrink, (b) 47 of 50 rows prove `tableMeta`/`tableStyle`/`styleId` are already
accepted natively, so packing them was pure overhead, (c) extra tables could never
be stored at all — no page in the database carries an extra-table marker.
**Fix:** native transport when the database advertises it (migration 01/02);
otherwise the marker transport stays byte-compatible, and the new budget layer
compacts before sending.

### F-3 (P1) A contract violation could have destroyed the draft
`cleanPage()` called `serverPageContent()` for a size probe. Once the send path
validates, a rejection inside that call would throw *before* the outbox write, i.e.
the user would lose the edit — the exact opposite of the required behaviour.
**Fix:** `serverPageContent(page,{enforce:false})` in `cleanPage`; enforcement only
in the send path. Regression test: *“a known contract violation is refused locally,
names the field, and keeps the draft”*.

### F-4 (P1) Drafts parked as `validation` were permanently stuck
`flush()` skips entries whose `error === 'validation'` and only a manual "retry"
forces them; without new logic the payload would fail identically forever, so the
user's existing draft could never be published — not even after an upgrade.
**Fix:** `releaseValidationLocks()` at login re-queues those drafts once, and
`send()` performs one lossless-packing rescue before giving up. Test: *“a draft
stuck as validation by the previous client is retried and published”*.

### F-5 (P2) Opaque error message
`cloudMessage('validation')` printed a generic sentence plus the raw server error.
**Fix:** the panel now prints `field — bytes / limit` (from the local preflight, or
parsed from the server's `DETAIL`), the largest fields and the active limits, and
reports successful rescue explicitly.

### F-6 (P3) Unsaved edits vanished without warning
No `beforeunload` handler existed although the app tracks `dirty`.
**Fix:** a standard unload confirmation while the owner has unsaved changes.

### Verified non-issues (checked, no change needed)
* Duplicate `id="f-password"` appears twice **in the source templates** of the
  login and register forms, but only one template is in the DOM at a time
  (`#formFields.innerHTML` is replaced), so there is no live duplicate.
* Merged cells do not break the grid: merges are serialised as inert
  `span[colspan][rowspan]` markers inside cells, so `table.length === rows×cols`
  always holds (verified across all 50 pages).
* Round-trip of all 50 pages through `cleanPage → serverPageContent → cleanPage` is
  byte-identical, except the benign normalisation of an empty `certificates`
  (`"" → "<br>"`) on page 42.

## 4. Changes delivered

### `cloud.js` (926 → 1,309 lines)
1. `APPCRC32` / `lzEncode` / `lzDecode` — synchronous, deterministic LZSS codec
   (32 KiB window, min match 4), UTF-8 safe, verified against the real corpus
   (11.1× on 3.6 MB, byte-exact).
2. `PAGE_CONTRACT`, `contract`, `bindContract`, `limitForField`, `readContractCache`,
   `writeContractCache`, `Sync#loadContract` — contract negotiation with a 7-day cache.
3. `packFieldHtml` / `unpackFieldHtml` — `appFieldPack2` envelope with original
   byte length + CRC32; refuses to write an envelope unless it decodes back to the
   exact original, and refuses to expand one whose checksum fails.
4. `measurePagePayload`, `enforceFieldBudget`, `parseServerFieldHint`,
   `rescuePagePayload` — measurement, packing, server-detail parsing, rescue.
5. `serverPageContent(page,{enforce})` — legacy/native transports + budget
   enforcement and precise `payload_field_too_large` errors (with `.violations`).
6. `unpackPageSource` + `cleanPage` — expands envelopes before normalisation.
7. `send()` — one rescue-and-retry on `22023`, `lastRescue` bookkeeping, richer
   `lastServerError` (`fieldReport`, `violations`, `rescue`).
8. `releaseValidationLocks()`, `lastLocalError` diagnostics, `errorKind` mapping
   for `payload_field_too_large` / `APP_INVALID_PAGE_PAYLOAD`.
9. Public API: `limits()`, `contract()`, `bindContract`, `measurePagePayload`,
   `diagnosePage`, `parseServerFieldHint`, `packFieldHtml`, `unpackFieldHtml`,
   `rescuePagePayload`.

### `index.html`
* save panel message now names the rejected field with bytes/limit, lists the
  largest fields and the active limits, and reports a successful lossless rescue;
* `cloud.js?v=payload-contract-2` (cache busting);
* `beforeunload` guard for unsaved edits;
* all inline scripts still parse (`node --check`).

### `supabase/migrations/`
* `…_00_dump_server_state.sql` — read-only evidence dump (functions, DDL, policies,
  grants, per-field maxima, marker inventory).
* `…_01_payload_contract.sql` — **additive**: `app_payload_contract` (one row, RLS
  read for `anon`/`authenticated`, no write grants), `app_page_contract()`,
  `app_page_payload_violations(jsonb)` (single validator, same field paths as the
  browser), `app_diagnose_page_payload(jsonb)`.
* `…_02_save_page_native_extras.sql` — **optional, opt-in**: stores the current
  definition in `app_function_backup`, installs the contract-aware `app_save_page`
  (ownership, `40001` conflict, `22023` + `DETAIL: field: bytes > limit`), enables
  native extras.
* `…_90_rollback_save_page.sql` — restores the previous definition verbatim.

### Tools & tests
* `tools/backup-pages.js` — read-only, resumable-per-page backup using the public key.
* `tools/payload-tools.js` — `audit`, `unpack`, `selftest` (no browser needed).
* `tests/{env,contract,unit,integration,corpus,db}.test.js` — 26 tests (below).

## 5. Test results (executed, not claimed)

```
$ node --test unit.test.js integration.test.js db.test.js
# tests 24   # pass 24   # fail 0

$ CLOUD_FILE=probe.js node --test corpus.test.js
# tests 2    # pass 2    # fail 0
```

| Suite | What it proves |
|---|---|
| unit (4) | codec round-trip on empty/short/Persian/emoji/repetitive input; tampered envelope never renders; measurement field paths; structural violations |
| integration (11) | save→ACK→reload identity; `22023` recovered by rescue with byte-identical content; local refusal names the field and keeps the draft; unknown server rejection still yields a report; server `DETAIL` parsed; version conflict never overwrites; network failure queues then publishes on retry; Persian/RTL/emoji exact; extra tables + contact extras + postal + telefax round-trip; native transport used when advertised; stuck `validation` draft published after upgrade |
| corpus (2) | all 50 production pages pass a **stricter** contract (certificates 128 KiB, contacts 64 KiB, cells 32 KiB, document 512 KiB) after enforcement, and every visible text/image survives unchanged |
| db (9) | migrations apply to PostgreSQL 16; contract readable by `anon` and not writable; diagnostics name `certificates`, `table`, `tableRows`, `contacts`, unknown keys; byte-based (not character-based) limits for Persian; `app_save_page` version/ownership/native/legacy behaviour; `22023` with `DETAIL`; rollback restores the old body |

Reproduce: `docs/INSTALL-AND-VERIFY.md` §4.

## 6. Security assessment

| Area | Result |
|---|---|
| Secrets in client | Only `SUPABASE_URL` + publishable key; grep for `service_role`/`SECRET` in all shipped files: none. `supabase.js` documents this. |
| RLS / access | `app_pages`: public read (by design — the book is public), read of `app_profiles`/`app_company_memberships` denied to `anon` (verified live). `app_payload_contract` is read-only for `anon`/`authenticated`. |
| RPC authorization | `app_save_page` not executable by `anon` (verified live: `42501`); migration 02 additionally requires `auth.uid() = p_user_id` **and** a membership row. |
| XSS | All stored HTML passes DOMPurify with an allow-list, then a second pass over CSS properties and URLs; `<img>` limited to `data:image/(jpeg|png|webp)`; links limited to `http(s)/mailto/tel` with `rel="noopener noreferrer"`; the new envelope decoder verifies CRC before parsing and the result is sanitised by the same pipeline. |
| SQL injection | Only parameterised PostgREST calls and plpgsql with parameters; no dynamic SQL was introduced. |
| Credentials | Supabase Auth only; local IndexedDB stores a profile cache, never a password. Legacy PBKDF2 helpers remain for an unused local-user path (dead code, no data written for Supabase users). |
| Privacy | Profile photo thumbnail ≤ 2 KB in Auth metadata, full image in the private `app_profiles`; page content is intentionally public. |
| Residual | Registration photo validation calls a third-party model CDN (`cdn.jsdelivr.net`); if it is blocked, registration fails with a message. Client-side email-domain check is advisory — the real gate must be server-side in `app_claim_company_page` (outside this bundle). |

## 7. Performance

* Payload size: after migration 02 the average row loses the base64 markup
  (≈ 33 % of the marker payload); the corpus shows marker payloads of 0 B today
  because extra tables were never stored, so no regression is expected.
* Envelope cost: 0 for normal fields; a compacted field is ≥ 15 % smaller by
  construction (the packer refuses anything that does not win).
* Save latency: `measurePagePayload` is O(payload) and runs once per save, not per
  keystroke; the RPC round-trip stays 60 s maximum as before.
* Load: `cleanPage` remains the hot path (≈ 0.5 s for the largest page in jsdom
  with all sanitisation); the added probe is a single `JSON.stringify`.

## 8. Limitations / open items

1. **The deployed `app_save_page` body is not readable from this environment.**
   No secret key and no owner credentials were used, and creating a test account
   would have written to the production project. Therefore the *exact* field that
   raised `22023` for the historical failing page is derived from measurement, not
   read from the server. `supabase/migrations/…_00_dump_server_state.sql` plus
   `app_diagnose_page_payload()` close that gap in one minute for the owner.
   What *is* proven: every one of the 50 stored pages, and every page shape the
   editor can produce, is now either within the contract or losslessly compacted
   before it is sent, and any remaining rejection names its field.
2. **Migration 02 must be applied by the owner.** Until then the site runs with the
   legacy transport, which is fully supported and tested; the only difference is
   that extra tables still travel inside `certificates`.
3. **A lossless envelope makes a field unreadable to *older* client builds** that
   are already cached in a visitor's browser. The data is never lost (the envelope
   is preserved verbatim by those builds) and `tools/payload-tools.js unpack`
   restores it; the fixed client is the only build served after deployment.
4. **Profiles** keep their own explicit limits (name 200, bio 20,000 characters,
   photos 12 MiB total) and were not migrated to the byte contract.
5. Registration cannot be exercised end-to-end without creating an account in the
   production project; its code path was reviewed, not executed.

## ذخیرهٔ پروفایل و میانبر Ctrl+S — بازبینی تکمیلی (2026-12-19)

در بازبینی مسیرهای «تأیید صفحه» و `Ctrl+S` یک مورد واقعی در مسیر ذخیرهٔ پروفایل یافت شد: `saveProfile()` قبلاً اگر رکورد صف محلی پس از flush وجود نداشت، نبود آن را به‌تنهایی معادل تأیید سرور فرض می‌کرد. در خطای شبکه یا برخی حالت‌های خطای نوشتن محلی، این برداشت می‌توانست وضعیت «ذخیره شد» را نادرست نشان دهد. اکنون فقط ACK همان mutation از RPC (با تطبیق `localId`) وضعیت `synced` می‌دهد؛ در غیر این صورت نتیجه pending/خطا می‌ماند. فرم پروفایل نیز در حالت pending موفقیت گزارش نمی‌کند و به‌طور خودکار بسته نمی‌شود.

تست بازگشت‌پذیری جدید: خطای شبکهٔ پروفایل باید `pending` بماند و پیش‌نویس در outbox حفظ شود؛ پس از retry و ACK سرور، نسخهٔ سرور ثبت شود. اجرای نهایی: 29/29 تست‌های Node و 2/2 تست‌های corpus؛ selftest فشرده‌سازی 5/5.

### مرز تضمین

این بازبینی موفقیتِ RPC را از ذخیرهٔ محلی/صف‌شده جدا می‌کند و از اعلام موفقیت کاذب در این مسیرها جلوگیری می‌کند. با این حال، کد کلاینت به‌تنهایی نمی‌تواند دوام چندساله، عملکرد production database، فعال‌بودن migrationهای مقصد، یا سلامت backupهای سرویس‌دهنده را تضمین کند. برای بهره‌برداری باید migrations لازم نصب شوند، Supabase/auth فعال و دسترس‌پذیر باشد، و backup/restore سمت سرور جداگانه پایش و آزمایش شود. `beforeunload` هشدار می‌دهد؛ به‌عنوان مکانیزم ذخیرهٔ پس‌زمینه یا تضمین در زمان بستن اجباری مرورگر محسوب نمی‌شود.

## جلد صفحهٔ آغازین کتاب

جلد واقعی‌نمای صفحهٔ آغازین (لایهٔ `uxBookCover` که دکمهٔ «رفتن به کتاب» دارد) اکنون از تصویر کارخانه و پالت سرمه‌ای، فولادی و مسی استفاده می‌کند. عنوان و دکمه همچنان HTML و قابل دسترس‌اند.

درخواست بعدی جلد: فونت متن جلد به `Baloo Bhaijaan 2` تغییر داده شد تا ظاهر فانتزی و در عین حال خوانا داشته باشد؛ این خانواده از Google Fonts بارگذاری می‌شود و در نبود شبکه، `Vazirmatn` و سپس Tahoma جایگزین می‌شوند.

درخواست چیدمان جلد: عنوان اصلی اکنون به سطرهای متوازن و مرتب تقسیم شده و عبارت آغازین به‌صورت تیتر کوچک‌تر/رنگ مسی از سطرهای عنوان جداست؛ چینش وسط‌چین و فاصلهٔ خطوط برای فونت نمایشی بهینه شده است.
