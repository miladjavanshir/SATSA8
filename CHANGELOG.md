# گزارش تغییرات (CHANGELOG)

## نسخه اصلاح‌شده نهایی — 2026-12-20

### `cloud.js`
- افزودن `parseHtmlContainer()` مبتنی بر `DOMParser` و جایگزینی `document.createElement('div').innerHTML` در `unpackFieldHtml` و تمام توابع استخراج/ساخت markerها (`extractContactExtras`, `contactHtmlWithExtras`, `extractPostalContact`, `addressWithPostal`, `extractTelefaxContact`, `addressWithTelefax`, `extractExtraTables`, `certificatesWithExtraTables`, `extractPageMeta`, `certificatesWithPageMeta`).
- بازنویسی `unpackFieldHtml()` به‌صورت حلقه‌ای (تا ۵ پاس) تا Envelopeهای تودرتوی `appFieldPack2:` به‌طور کامل باز شوند و Envelopeهای دست‌کاری‌شده همچنان بدون تغییر باقی بمانند.
- اصلاح `serverPageContent()` تا در حالت `contract.nativeExtras === true` فیلدهای `contacts[7]` (کد پستی)، `contacts[8]` (تله‌فکس) و کلید سطح بالای `contactExtras` نیز به‌صورت بومی ارسال شوند (بدون markerگذاری Base64 در حالت بومی؛ سازگاری کامل با حالت Legacy حفظ شده است).
- ثبت `validationContractVersion` هنگام پارک کردن پیش‌نویس با خطای `validation` در `send()` و به‌روزرسانی `releaseValidationLocks()` برای جلوگیری از ارسال تکراری پیش‌نویس‌های واقعاً نامعتبر در هر بار ورود.
- ارسال `{enforce: false}` در `send()` (هنگام ساخت `fieldReport` خطا) و در `BookCloud.diagnosePage()` تا عیب‌یابی پیلودهای دارای نقض قرارداد `throw` نکند.

### `index.html`
- به‌روزرسانی cache-buster اسکریپت `cloud.js` به `?v=payload-contract-4`.
- بهبود `cloudMessage('validation')` برای نمایش دقیق نوع هر خطای قرارداد (`unknown-key`, `missing-key`, `type`, `shape`, `range`, `cells`, `bytes`) به فارسی و انگلیسی.
- افزودن نمایش مستقیم جزئیات `violations` برای کد خطای `payload_field_too_large` در `cloudErrorMessage()`.
- جایگزینی `cloud.retry()` با `cloud.flush()` در `scheduleCloudRefresh()` تا تایمر ۴۵ ثانیه‌ای و رویدادهای پس‌زمینه باعث ارسال مجدد اجباری پیش‌نویس‌های `validation` نشوند.

### `auto-translate.js`
- حذف تگ‌های فعال (`script,iframe,object,embed,link,meta,base`) و ویژگی‌های `href`/`src` با پروتکل‌های خطرناک (`javascript:`, `vbscript:`, `data:text/html:`) پیش از درج HTML در پیش‌نمایش ترجمه.
- کوتاه‌مدار کردن `setInterval` دوثانیه‌ای هنگام `enabled === false` یا `document.hidden`.

### `table-fullscreen.js`
- حذف تگ‌های `iframe,object,embed` و پاک‌سازی URLهای ناایمن `href`/`src` در جدول کلون‌شده پنجره تمام‌صفحه.

### `supabase/migrations/20261219_01_payload_contract.sql`
- افزودن بررسی ایمن عدد صحیح با Regex (`^-?[0-9]+$`) برای `tableRows`, `tableCols`, `tableStyle`, `styleId`, `extraTables[i].rows`, `extraTables[i].cols` جهت جلوگیری از خطای مدیریت‌نشده `22P02`.
- افزودن بررسی `jsonb_typeof(...) <> 'string'` برای عناصر `contactExtras[i][j]` و `extraTables[i].cells[j]`.
- افزودن مقادیر پیش‌فرض fallback در `app_diagnose_page_payload()` هنگام نبود ردیف قرارداد.
- اصلاح مرتب‌سازی `topFields` در `app_diagnose_page_payload()` تا پیش از `LIMIT 500` بر اساس اندازه به `bigint` مرتب شود.

### `supabase/migrations/20261219_02_save_page_native_extras.sql`
- مدیریت `unique_violation` در `insert` اولیه صفحه جدید (`p_base_version = 0`) و تبدیل آن به `APP_VERSION_CONFLICT` (`40001`).

### `tools/payload-tools.js`
- حذف `\s*` ابتدایی از Regex `ENVELOPE` تا فاصله‌های عمدی پیش از متن حفظ شوند.
- افزودن اندازه‌گیری و اعتبارسنجی `contactExtras` و کنترل تعداد `extraTables`، طول `contacts` (۷ تا ۹) و تطابق `table.length` با `tableRows * tableCols`.

### `tools/backup-pages.js`
- افزودن صفحه‌بندی (با گام ۲۰۰ تایی) به‌جای `limit=500` ثابت و اعتبارسنجی عدد صحیح بودن `page_id`.

### `tests/corpus.test.js`, `tests/db.test.js`, `tests/package.json`
- اصلاح مسیر پیش‌فرض فایل پشتیبان به `../backup/app_pages_backup_2026-12-19.json` (با fallback به مسیر قبلی در صورت وجود).
- افزودن `header-font.test.js` به اسکریپت `npm test` در `tests/package.json`.

### اصلاح نیم‌فاصله‌ها (ZWNJ) در رابط کاربری و راهنما
- **`ux.js`:** اصلاح تمام کلمات چسبیده بدون نیم‌فاصله (از جمله «صفحه‌ها»، «دکمه‌ها»، «دکمه‌های»، «پنجره‌ها»، «جلوه‌ها»، «نسخه‌ها»، «نکته‌ها»، «جهت‌دار»، «جمع‌شده»، «ساده‌سازی»، «قالب‌بندی»، «پشتیبان‌گیری»، «پیش‌نویس»، «می‌شود»، «می‌شوند»، «می‌کند»، «می‌کنند»، «می‌توانید»، «می‌بینند»، «نمی‌کند»).
- **`ux.css`:** اصلاح «پنجره‌های»، «خلاصه‌شده»، «راحت‌تر»، «واضح‌تر»، «می‌شوند»، «می‌کند».
- **`راهنمای-نسخه-کاربرپسند.txt`:** اصلاح «صفحه‌های»، «افزوده‌شده»، «جابه‌جایی»، «واضح‌تر»، «می‌شوند»، «می‌کند»، «جمع‌شده»، «به‌شکل».
- **`index.html`:** افزودن `?v=zwnj-fix-1` به `ux.js` و `ux.css` جهت جلوگیری از کش شدن نسخه قبلی در مرورگر.

### ارتقای موتور جست‌وجو (`search-engine.js` و `index.html`)
- افزودن ماژول مستقل `search-engine.js` با الگوریتم **Inverted Index + Okapi BM25** و بدون وابستگی خارجی.
- نرمال‌سازی فارسی/انگلیسی (یکسان‌سازی `ي/ی`، `ك/ک`، `ة/ه`، ارقام فارسی/عربی، حذف اعراب) و تطبیق یکسان نیم‌فاصله (`صفحه‌ها` / `صفحه ها` / `صفحهها`).
- وزن‌دهی فیلدها (`company > equip > about > cert > contacts`)، جست‌وجوی پیشوندی (Prefix) با رتبه پایین‌تر از تطبیق دقیق و جست‌وجوی تقریبی (Damerau-Levenshtein) برای غلط‌های املایی.
- کش افزایشی نمایه بر اساس `(page_id, version)` و امضای محتوا تا صفحه‌های بدون تغییر مجدداً ایندکس نشوند.
- اتصال در `index.html` (`<script src="search-engine.js?v=bm25-1">`) و حفظ fallback خطی قبلی در صورت بارگذاری نشدن ماژول.

### نمایش همیشگی جلد رو و افزودن صفحهٔ جلد پشت (`book-effects.js`, `book-effects.css`, `index.html`)
- **`book-effects.js`:** حذف شرط `coverSeenIndustrial` در `waitForReady()` تا صفحهٔ جلد رو در هر بار باز شدن فایل نمایش داده شود (با fallback ۲٫۵ ثانیه‌ای).
- **`book-effects.js` و `book-effects.css`:** افزودن صفحهٔ جلد پشت (`#uxBookBackCover`) با پالت فولادی-سبزآبی و برنز گرم (متمایز ولی نزدیک به جلد رو سرمه‌ای و مسی)، عطف در سمت مقابل، شبکه فنی/بلوپرینت، تصویر پس‌زمینه معکوس و فیلترشده، نشان صنعتی، توضیحات دوزبانه، دکمه «بازگشت به کتاب»، دکمه «مشاهدهٔ جلد رو» و دکمه «پشت جلد» در نوار شناور پایین.
- **`book-effects.js`:** افزودن متدهای `openBack`، `closeBack` و `isBackOpen` روی `window.BookCover`.
- **`index.html`:** به‌روزرسانی cache-buster به `book-effects.css?v=industrial-cover-6` و `book-effects.js?v=industrial-cover-3`.

## نسخهٔ سخت‌سازی پایداری و قابلیت اطمینان (فاز ۱ و ۲ آماری)

- **`cloud.js` (به‌روزرسانی به `v=payload-contract-5` در `index.html`)**:
  - افزودن **Full Jitter Exponential Backoff** (`fullJitterBackoff`) در مسیر خطای `send()` و خطای غیرمنتظرهٔ `flush()` به‌جای تأخیر ثابت `10000ms` و نمایی بدون تصادفی‌سازی، برای جلوگیری از طوفان تلاش مجدد (`Retry Storm` / `Thundering Herd`).
  - افزودن **Circuit Breaker** سبک (`cbFailures`, `cbTrips`, `cbOpenUntil`) برای مهار نوسان چرخه‌ای `pending ↔ inFlight ↔ error` هنگام قطعی شبکه/سرور؛ با احترام `armRetry()` به زمان خنک‌سازی و عبور دستی با `force=true`.
  - افزودن بازیابی **False `40001` Content-Digest Recovery** در مسیر `conflict`: اگر پاسخ HTTP پس از ثبت تراکنش در سرور قطع شده باشد و محتوای نسخهٔ سرور با پیش‌نویس برابر باشد (`same(...)`)، ذخیره به‌جای اعلام تعارض کاذب موفق تلقی می‌شود.
  - افزودن نگهبان **`shouldRescueValidationError()`** تا `rescuePagePayload()` فقط روی خطاهای اندازه (`bytes`/`cells`) یا پاسخ‌های بدون `kind` اجرا شود، نه روی خطاهای ساختاری دائمی (`unknown-key`، `type`، `shape`).
- **`tools/backup-pages.js`**:
  - جایگزینی الگوی شکنندهٔ **N+1** با **Batch Select** (`page_id=in.(...)`, پیش‌فرض `--batch-size 20`) به‌همراه Fallback خودکار تک‌سطری در صورت خطای دسته.
  - افزودن تلاش مجدد با **Full Jitter Exponential Backoff** (سقف ۴ تلاش) و احترام به هدر `Retry-After` روی HTTP `429` و خطاهای `408`/`5xx` (و Fail-Fast روی `400`/`404`).
  - افزودن **NDJSON Checkpoint** افزایشی (`--checkpoint <path>`) با قابلیت Resume ایمن در برابر خط ناقص انتهای فایل.
  - افزودن **Atomic Write** (`.tmp` → `rename`) برای جلوگیری از خرابی فایل پشتیبان نهایی در صورت قطع ناگهانی.
- **راستی‌آزمایی انجام‌شده**:
  - `node --check cloud.js` و `node --check tools/backup-pages.js`: بدون خطا.
  - `node tools/payload-tools.js selftest`: `5/5 literal streams decoded exactly`.
  - `node tools/payload-tools.js audit backup/app_pages_backup_2026-12-19.json`: هر ۵۰ صفحه سازگار با قرارداد.
  - مجموعه تست اختصاصی Node (`5/5 PASS`): Full Jitter bounds/variance، نگهبان `shouldRescueValidationError`، توابع `chunk`/`isRetriableStatus`/`parseRetryAfterMs`، مقاومت Checkpoint در برابر خط ناقص + Atomic Write، و رفتار `fetchWithRetry` روی `429`/`503`/`400`.
