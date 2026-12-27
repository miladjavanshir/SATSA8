# راهنمای استقرار امن و Rollback (DEPLOYMENT GUIDE)

این راهنما بر اساس ساختار واقعی پروژه (`index.html` و فایل‌های هم‌جوار آن) به‌روزرسانی شده است. هیچ تغییری روی دیتابیس Production بدون تأیید و اجرای دستی مالک پروژه انجام نمی‌شود.

## گام ۱: تهیه نسخه پشتیبان پیش از هر تغییر (فقط خواندن)

```bash
node tools/backup-pages.js --out ../secure-backups/capability-book/before-deploy-$(date +%F).json
node tools/payload-tools.js audit ../secure-backups/capability-book/before-deploy-$(date +%F).json
```

> **هشدار امنیتی:** پوشه `backup/` را هرگز در public web root هاست قرار ندهید و پشتیبان جدید را بیرون از مسیر عمومی وب ذخیره کنید.

## گام ۲: استقرار فایل‌های فرانت‌اند

فقط فایل‌های اجرایی وب را در public web root جایگزین کنید. نسخهٔ cache-busting دقیقاً مطابق ارجاعات فعلی داخل `index.html`:

- `index.html`
- `bootstrap.rtl.min.css` (و `bootstrap.min.css` برای حالت LTR در صورت نیاز)
- `bootstrap.bundle.min.js`
- `supabase-js.js`
- `supabase.js`
- `purify.min.js`
- `cloud.js` — در `index.html` با `cloud.js?v=payload-contract-5` بارگذاری می‌شود
- `search-engine.js` — در `index.html` با `search-engine.js?v=bm25-1` بارگذاری می‌شود
- `source-format.js` — در `index.html` با `source-format.js?v=align-1404-09-17-18` بارگذاری می‌شود
- `table-fullscreen.js`
- `auto-translate.js` — در `index.html` با `auto-translate.js?v=explicit-language-switch` بارگذاری می‌شود
- `ux.css` و `ux.js` — در `index.html` با `?v=zwnj-fix-1` بارگذاری می‌شوند
- `book-effects.css` — در `index.html` با `book-effects.css?v=industrial-cover-7` بارگذاری می‌شود
- `book-effects.js` — در `index.html` با `book-effects.js?v=industrial-cover-4` بارگذاری می‌شود
- `industrial-book-cover.jpg`

**ترتیب بارگذاری در `index.html`:** `supabase-js.js` ← `supabase.js` ← `purify.min.js` ← `cloud.js?v=payload-contract-5` ← `search-engine.js?v=bm25-1` ← `source-format.js?v=align-1404-09-17-18` ← `bootstrap.bundle.min.js` ← `table-fullscreen.js` ← `auto-translate.js?v=explicit-language-switch` ← `ux.js?v=zwnj-fix-1` ← `book-effects.js?v=industrial-cover-4`.

**توصیه امنیتی:** پوشه‌های `supabase/`، `tools/`، `tests/`، `backup/` و فایل‌های گزارش `.md` را بیرون از دسترسی عمومی وب نگه دارید یا دسترسی HTTP به آن‌ها را مسدود کنید.

پس از آپلود، صفحه را با `Ctrl+F5` (در مک: `Cmd+Shift+R`) تازه کنید تا مرورگر نسخه‌های جدید را از سرور بگیرد. توجه: اگر `book-effects.js` را با اصلاح حفظ فوکوس جایگزین می‌کنید، بدون تغییر نسخهٔ کوئری‌استرینگ انجام `Ctrl+F5` برای دور زدن کش مرورگر الزامی است.

## موتور جست‌وجوی سمت کلاینت (`search-engine.js`)

فایل `search-engine.js` (بارگذاری‌شده با `search-engine.js?v=bm25-1` در `index.html` و دارای API عمومی `window.BookSearchEngine` / `module.exports`) یک موتور جست‌وجوی کاملاً مستقل و بدون هیچ وابستگی خارجی است:

- **معماری شاخص معکوس (Inverted Index):** با `createIndex()` یک شاخص درون‌حافظه‌ای شامل `docs`، نقشهٔ معکوس `inverted` (`token -> [{ docId, tf }]`)، `df` و واژگان مرتب‌شدهٔ `vocab` می‌سازد.
- **نرمال‌سازی فارسی و انگلیسی (`normalize` / `compact`):** تبدیل حروف به کوچک، یکسان‌سازی ارقام فارسی (`۰–۹`) و عربی (`٠–٩`) به ASCII، تبدیل `٫/٬/٪` به `./,/%`، یکسان‌سازی حروف `ي/ى/ئ → ی`، `ك → ک`، `ة/ۀ → ه`، `آ/أ/إ → ا`، `ؤ → و`، حذف اعراب و کشیدگی (`\u0640`)، تبدیل نیم‌فاصله (`\u200c`) و کاراکترهای نامرئی/NBSP و نشانه‌گذاری به فاصله.
- **معادل‌سازی نیم‌فاصله (ZWNJ):** عبارت‌هایی مانند `صفحه‌ها`، `صفحه ها` و `صفحهها` هم در نرمال‌سازی و هم در امتیازدهی زیررشتهٔ فشرده (`compact`) به‌صورت هم‌ارز جست‌وجو و پیدا می‌شوند.
- **توکن‌سازی (`tokenize`):** متن نرمال‌شده را بر اساس فاصله می‌شکند و توکن‌های با طول حداقل ۲ یا دارای رقم را نگه می‌دارد.
- **رتبه‌بندی BM25 وزن‌دار:** از فرمول BM25 با ثابت‌های `K1 = 1.2` و `B = 0.75` استفاده می‌کند و وزن فیلدها را به‌صورت `company: 3.5`، `equip: 2.5`، `about: 1.8`، `cert: 1.5` و `contacts: 1.0` اعمال می‌کند. نتایج بر اساس امتیاز نزولی و در صورت تساوی بر اساس شمارهٔ صفحه (`page`) صعودی مرتب می‌شوند.
- **تطبیق پیشوندی (Prefix Matching):** با جست‌وجوی دودویی روی `vocab` مرتب‌شده انجام می‌شود (حداکثر ۴۰ کاندید بعدی برای هر توکن، با ضریب `0.75`).
- **تطبیق تقریبی (Fuzzy / Damerau-Levenshtein):** فقط زمانی که `fuzzy !== false` و تعداد نتایج دقیق/پیشوندی کمتر از `10` باشد فعال می‌شود. فاصلهٔ Damerau-Levenshtein (نسخهٔ OSA، جابه‌جایی مجاور = ۱) با خروج زودهنگام اجرا می‌شود: برای طول کمتر از ۳ فاصلهٔ مجاز `0`، برای طول ۳ تا ۵ فاصلهٔ `1` و برای طول ۶ به بالا فاصلهٔ `2`.
- **همگام‌سازی افزایشی و کش نسخه‌محور (`sync`):** برای هر صفحه یک امضا از `page`، `version`، تعداد فیلدها و هش سبک FNV-1a تولید می‌شود؛ فقط صفحات تغییریافته دوباره ایندکس می‌شوند و صفحات حذف‌شده از شاخص پاک می‌شوند.
- **اتصال به `index.html`:** داخل منطق جست‌وجو، `index.html` نمونهٔ شاخص را با `window.BookSearchEngine?.createIndex()` می‌سازد.

## گام ۳: اجرای Migrationهای دیتابیس (افزودنی و بازگشت‌پذیر)

در **Supabase Dashboard → SQL Editor** به‌ترتیب زیر اجرا کنید:

1. **`supabase/migrations/20261219_00_dump_server_state.sql`** (فقط خواندن)  
   خروجی را ذخیره کنید و بدنه فعلی `app_save_page` (و `app_claim_company_page` / `app_save_profile`)، مجوزهای `EXECUTE`، تریگرها و سیاست‌های RLS را بررسی کنید.
2. **`supabase/migrations/20261219_01_payload_contract.sql`** (افزودنی، بدون تغییر جداول یا RPCهای موجود)  
   جدول `app_payload_contract` و توابع `app_page_contract()`, `app_page_payload_violations(jsonb)`, `app_diagnose_page_payload(jsonb)` را ایجاد می‌کند.
3. **`supabase/migrations/20261219_02_save_page_native_extras.sql`** (اختیاری — **فقط پس از** مقایسه با خروجی واقعی گام ۱)  
   ابتدا نسخه قبلی `app_save_page` را در `public.app_function_backup` ذخیره می‌کند، سپس نسخه جدید با پشتیبانی از `native_extras` (شامل `extraTables`, `contactExtras`, `contacts[7..8]`) و تبدیل مسابقه insert هم‌زمان به `40001` را مستقر می‌کند.

## گام ۴: راستی‌آزمایی پس از استقرار

در Console مرورگر (پس از ورود مالک صفحه):

```js
BookCloud.contract()   // باید نسخه قرارداد و وضعیت nativeExtras را نشان دهد
BookCloud.limits()     // سقف‌های فعال بر اساس UTF-8 bytes
```

- یک صفحه دارای متن فارسی و جدول را ویرایش و ذخیره کنید و سپس با `Ctrl+F5` صفحه را تازه کنید تا صحت کامل ذخیره و بازیابی تأیید شود.

## گام ۵: بازگشت (Rollback)

در صورت بروز هر مشکل بعد از اجرای Migration 02، فایل زیر را در SQL Editor اجرا کنید:

```sql
-- اجرای فایل: supabase/migrations/20261219_90_rollback_save_page.sql
```

این اسکریپت تعریف قبلی `app_save_page` را عیناً از `public.app_function_backup` بازمی‌گرداند و `native_extras` را دوباره `false` می‌کند. برای بازگشت فرانت‌اند نیز فایل‌های قبلی را جایگزین کرده و `Ctrl+F5` بزنید.
