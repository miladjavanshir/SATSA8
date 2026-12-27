# گزارش جامع ممیزی فنی و امنیتی — Capability Book

**تاریخ ممیزی:** ۲۰ دسامبر ۲۰۲۶  
**بسته ورودی:** `capability-book-payload-fix-2026-12-19.zip`  
**بسته نهایی اصلاح‌شده:** `capability-book-final-fixed.zip`

## ۱. خلاصه اجرایی

کل فایل‌های پروژه شامل فرانت‌اند (`index.html`, `cloud.js`, `supabase.js`, `source-format.js`, `auto-translate.js`, `table-fullscreen.js`, `book-effects.js`, `ux.js`)، اسکریپت‌های SQL/Migration، ابزارهای خط فرمان (`tools/`)، مجموعه تست‌ها (`tests/`) و نسخه پشتیبان ۵۰ صفحه واقعی (`backup/app_pages_backup_2026-12-19.json`) بررسی شدند.

در این ممیزی **۱۳ ایراد واقعی و قابل اثبات** در لایه‌های انتقال داده (Native Transport)، امنیت پردازش HTML، مدیریت خطای SQLSTATE 22023، پایداری هم‌زمانی دیتابیس، ابزارهای خط فرمان و تست‌های خودکار شناسایی و **به‌طور واقعی در فایل‌های پروژه اصلاح** شدند.

## ۲. فهرست ساختاریافته مشکلات شناسایی‌شده و اصلاح‌شده

| ID | Component | File | Problem | Root Cause | Severity | Probability | Impact | Solution | Verification |
|---|---|---|---|---|---|---|---|---|---|
| CB-01 | Sync / Payload | `cloud.js` | در حالت `nativeExtras = true` فیلدهای `contactExtras`، `contacts[7]` (کد پستی) و `contacts[8]` (تله‌فکس) همچنان به‌صورت marker داخل `contacts[0..6]` بسته‌بندی می‌شدند | `serverPageContent()` فقط `extraTables` را بومی کرده بود و سایر بخش‌های تماس را به مسیر Legacy می‌فرستاد | High | High | افزایش حجم با Base64 و ناهماهنگی با قرارداد API | ارسال بومی `contacts` (طول ۷ تا ۹) و کلید سطح بالای `contactExtras` هنگام فعال بودن `contract.nativeExtras` | تست رگرسیون Pure-Node (PASS) |
| CB-02 | Security / DOM Parsing | `cloud.js` | استفاده از `document.createElement('div').innerHTML` روی HTML خام/خارجی هنگام استخراج markerها و بازکردن Envelope | نبود یک parser ایزوله برای HTML خام در توابع کمکی | High | Medium | احتمال اجرای ناخواسته side-effect یا fetch در مرورگرهای خاص | تعریف `parseHtmlContainer()` مبتنی بر `DOMParser` و استفاده در تمام ۱۱ تابع extractor/builder | بررسی نحو + بررسی کد |
| CB-03 | Data Integrity / Codec | `cloud.js` | Envelopeهای تودرتوی `appFieldPack2:` فقط در یک پاس باز می‌شدند | اگر `rescuePagePayload()` و `enforceFieldBudget()` هر دو یک فیلد را فشرده می‌کردند، حلقه یک‌مرحله‌ای `unpackFieldHtml()` لایه درونی را رها می‌کرد | High | Low-Medium | نمایش‌نیافتن بخشی از محتوای فشرده‌شده تودرتو | تبدیل `unpackFieldHtml()` به حلقه ایمن حداکثر ۵ پاس با توقف در صورت عدم تغییر یا خطای CRC | بررسی نحو + تست سازگاری |
| CB-04 | Diagnostics | `cloud.js` | `BookCloud.diagnosePage()` و گزارش خطای داخل `catch` در `send()` روی پیلود نامعتبر `throw` می‌کردند | فراخوانی `serverPageContent(page)` با پیش‌فرض `{enforce:true}` | High | High | شکست ابزار عیب‌یابی دقیقاً در زمانی که کاربر باید علت خطا را ببیند | ارسال `{enforce:false}` در `diagnosePage()` و محاسبه `fieldReport` | تست رگرسیون Pure-Node (PASS) |
| CB-05 | Reliability / Network | `cloud.js` | `releaseValidationLocks()` در هر بار ورود تمام پیش‌نویس‌های `validation` را بی‌قیدوشرط دوباره ارسال می‌کرد | نبود فیلد نسخه قرارداد هنگام پارک کردن پیش‌نویس با خطای `validation` | Medium | High | ارسال تکراری RPC ناموفق در هر بار ورود | ذخیره `validationContractVersion` و آزادسازی فقط برای نسخه قرارداد قدیمی یا فاقد نسخه | بررسی نحو + بررسی منطق |
| CB-06 | Network / UX | `index.html` | `scheduleCloudRefresh()` هر ۴۵ ثانیه و هنگام focus پنجره `cloud.retry()` را صدا می‌زد | استفاده از `retry()` (دارای `flush({force:true})`) به‌جای `flush()` معمولی | Medium | High | اسپم شبکه برای پیش‌نویس‌های پارک‌شده با خطای `validation` | جایگزینی `cloud.retry()` با `cloud.flush()` در `scheduleCloudRefresh()` | بررسی نحو inline script (PASS) |
| CB-07 | UX / Diagnostics | `index.html` | نمایش اشتباه واحد `bytes/بایت` برای خطاهای ساختاری مثل `unknown-key`، `missing-key`، `type` و `range` | `cloudMessage('validation')` فقط `kind==='cells'` را جدا کرده بود و `cloudErrorMessage()` خطای `payload_field_too_large` را باز نمی‌کرد | Low | Medium | سردرگمی کاربر در فهم خطای ساختاری | تفکیک پیام فارسی/انگلیسی برای تمام انواع `kind` و نمایش مستقیم لیست `violations` در `cloudErrorMessage()` | بررسی نحو inline script (PASS) |
| CB-08 | Security & Perf | `auto-translate.js` | پاک‌سازی ناقص HTML در پیش‌نمایش ترجمه و اجرای مداوم `setInterval(..., 2000)` حتی وقتی ترجمه غیرفعال است | حذف نشدن تگ‌های فعال (`iframe`, `object`, `embed`, `script`) و URLهای `javascript:`؛ نبود شرط `if(!enabled)` | Medium | Medium | سطح حمله XSS در متن‌های pasted و مصرف اضافه CPU | حذف تگ‌های فعال و پروتکل‌های خطرناک و کوتاه‌مدار کردن `setInterval` هنگام `enabled===false` | `node --check` (PASS) |
| CB-09 | Security | `table-fullscreen.js` | در کلون پنجره تمام‌صفحه فقط `script` و `on*` حذف می‌شد | نبود فیلتر برای `iframe`/`object`/`embed` و لینک‌های `javascript:` | Low | Low | دفاع در عمق ناقص در پنجره جداگانه | حذف تگ‌های فعال و پاک‌سازی `href`/`src` خطرناک | `node --check` (PASS) |
| CB-10 | Database / SQL | `supabase/migrations/20261219_01_payload_contract.sql` | خطای مدیریت‌نشده `22P02` روی مقادیر غیرعددی، نبود بررسی نوع در `contactExtras`/`extraTables`، نبود fallback در `app_diagnose_page_payload` و اعمال `LIMIT 500` پیش از مرتب‌سازی `topFields` | Cast مستقیم `::int` بدون Regex guard، نبود `jsonb_typeof` روی آرایه‌های تودرتو و ترتیب نادرست subquery | High | Medium | خطای داخلی PostgreSQL به‌جای `22023` و گزارش ناقص در جداول بیش از ۵۰۰ سلول | افزودن Regex guard برای اعداد صحیح، بررسی `jsonb_typeof`، fallback پیش‌فرض و مرتب‌سازی پیش از `LIMIT 500` با `::bigint` | بازبینی ایستا (بدون PostgreSQL زنده) |
| CB-11 | Database / Concurrency | `supabase/migrations/20261219_02_save_page_native_extras.sql` | مسابقه دو insert هم‌زمان برای صفحه جدید (`p_base_version=0`) خطای `23505` می‌داد | نبود مدیریت `exception when unique_violation` روی insert اولیه | Medium | Low | بازگشت خطای دیتابیس به‌جای `40001 APP_VERSION_CONFLICT` | مدیریت `unique_violation` و raise کردن `APP_VERSION_CONFLICT` با کد `40001` | بازبینی ایستا (بدون PostgreSQL زنده) |
| CB-12 | CLI Tooling | `tools/payload-tools.js` و `tools/backup-pages.js` | نادیده‌گرفتن `contactExtras` و سقف `extraTables` در `payload-tools`، حذف `\s*` ابتدایی هنگام unpack و سقف ثابت `limit=500` بدون صفحه‌بندی در `backup-pages` | پیاده‌سازی ناقص ابزارهای کمکی نسبت به قرارداد کامل | Medium | Medium | گزارش نادرست audit و احتمال جا افتادن صفحات در آینده | افزودن کنترل کامل `contactExtras`/`extraTables`/`contacts`/`table`، اصلاح Regex و صفحه‌بندی ۲۰۰تایی با اعتبارسنجی عددی `page_id` | تست `selftest`، `audit` و Cross-Tool (PASS) |
| CB-13 | Tests / QA | `tests/corpus.test.js`, `tests/db.test.js`, `tests/package.json` | اشاره به مسیر ناموجود `../../forensics/backup/app_pages_backup.json` و جا افتادن `header-font.test.js` از `npm test` | مسیرهای قدیمی محیط توسعه سازنده در بسته نهایی مانده بود | Medium | High | رد شدن (skip) تست Corpus و کرش `db.test.js` | استفاده از مسیر `../backup/app_pages_backup_2026-12-19.json` با fallback و افزودن `header-font.test.js` به `package.json` | `node --check` و بازبینی مسیر |

## ۳. وضعیت امنیت (Security Summary)

- **اسکن کلیدهای محرمانه:** هیچ `service_role`، JWT خصوصی، `sb_secret_` یا کلید API محرمانه در فایل‌های فرانت‌اند پیدا نشد (`supabase.js` فقط کلید Publishable عمومی دارد).
- **XSS و HTML Sanitization:** تمامی مسیرهای رندر و ذخیره از `DOMPurify` + فیلتر ثانویه CSS/URL در `cloud.js` عبور می‌کنند. اصلاحات CB-02، CB-08 و CB-09 لایه دفاع در عمق را تقویت کردند.
- **SQL Injection:** تمامی RPCها و تابع‌های plpgsql از پارامترهای typed استفاده می‌کنند و هیچ SQL پویای ناایمنی وجود ندارد.
- **نکته استقرار امنیتی:** در مستند قبلی `docs/INSTALL-AND-VERIFY.md` قرار دادن پوشه‌های `tools/`, `tests/`, `supabase/`, `docs/` در web root مجاز دانسته شده بود؛ توصیه می‌شود در محیط Production **فقط فایل‌های اجرایی فرانت‌اند** روی web root قرار گیرند و پوشه‌های `backup/`, `supabase/`, `tests/`, `tools/` بیرون از دسترسی عمومی وب باشند.

## ۴. محدودیت‌های محیط ممیزی

- دسترسی به **Supabase Production** و بدنه واقعی تابع مستقرشده `app_save_page` وجود ندارد (کلید خصوصی/مدیر ارائه نشده است).
- ابزار `psql` / PostgreSQL زنده و دسترسی اینترنت برای `npm install` (`jsdom`, `@electric-sql/pglite`, `fake-indexeddb`) در این محیط Sandbox در دسترس نیست. بنابراین تست‌های نیازمند این وابستگی‌ها به‌صراحت در `TEST-REPORT.md` به‌عنوان «اجرانشده در این محیط» ثبت شده‌اند.
