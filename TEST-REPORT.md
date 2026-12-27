# گزارش تست و اعتبارسنجی (TEST REPORT)

**تاریخ اجرا:** ۲۱ دسامبر ۲۰۲۶  
**محیط اجرا:** Linux `6.12.105+` x86_64 (آفلاین)، Node.js `v18.20.4`، npm `9.2.0`، Bash `5.2.15`

## ۱. خلاصه نتایج

| دسته تست | تعداد کل | موفق | ناموفق | اجرانشده | توضیحات |
|---|---:|---:|---:|---:|---|
| بررسی نحو (`node --check` روی همه فایل‌های `.js` ریشه، `tools/` و `tests/`) | ۲۲ | ۲۲ | ۰ | ۰ | شامل `search-engine.js`، `book-effects.js` و `tests/search-engine.test.js` |
| بررسی نحو `tests/run-all.sh` (`bash -n`) | ۱ | ۱ | ۰ | ۰ | معتبر |
| خودآزمایی `tools/payload-tools.js selftest` | ۵ | ۵ | ۰ | ۰ | `5/5 literal streams decoded exactly` |
| تست‌های جدید موتور جست‌وجو (`tests/search-engine.test.js`) | ۶ | ۶ | ۰ | ۰ | بدون وابستگی خارجی (`node:test` + `node:assert/strict`)، زمان: `173.6 ms` |
| تست‌های نیازمند `npm ci` (`unit`, `integration`, `db`, `smoke`, `header-font`, `corpus`) | — | ۰ | ۰ | همگی | مسدود به‌علت نبود اینترنت برای نصب `jsdom`، `fake-indexeddb` و `@electric-sql/pglite` |
| تست زنده روی Supabase Production و تست دستی مرورگر | — | ۰ | ۰ | همگی | مسدود به‌علت نبود اینترنت و دسترسی محیط Production/مرورگر |

## ۲. نتایج تست‌های موتور جست‌وجو (`tests/search-engine.test.js`)

تمام **۶ از ۶** تست با خروج `0` پاس شدند:

1. **`normalize()`** — یکسان‌سازی حروف عربی/فارسی (`ي/ى/ئ → ی`، `ك → ک`، `ة/ۀ → ه`، `آ/أ/إ → ا`، `ؤ → و`)، ارقام فارسی/عربی به ASCII، `٫/٬/٪`، حذف اعراب و کشیدگی، نشانه‌گذاری و فاصله، ورودی خالی و `null`.
2. **معادل‌سازی نیم‌فاصله (ZWNJ)** — هم‌ارزی `صفحه‌ها`، `صفحه ها` و `صفحهها` هم در `normalize()`/`compact()` و هم در نتایج واقعی `search()` (صفحات `[10, 12, 25]`).
3. **رتبه‌بندی BM25** — عددی و متناهی بودن امتیازها، اثر وزن فیلدها (`company: 3.5` و `equip: 2.5` بالاتر از `contacts: 1.0`)، مرتب‌سازی نزولی امتیاز و tie-breaker صعودی شماره صفحه (`[5, 30]`).
4. **تحمل خطای تایپی (Damerau-Levenshtein + fuzzy)** — جایگزینی تک‌حرفی، جابه‌جایی مجاور (`turbine`/`trubine` با فاصله ۱)، خروج زودهنگام، `matchType === 'fuzzy'`، غیرفعال‌سازی با `{ fuzzy: false }` و عدم فعال‌سازی روی توکن‌های کوتاه‌تر از ۳ کاراکتر.
5. **موارد تکمیلی** — ایندکس خالی، کوئری خالی/فاصله، تطبیق پیشوندی (`کمپرس` → `کمپرسور` با `matchType === 'prefix'`)، محدودیت `limit` و فیلتر `scopes`.
6. **همگام‌سازی افزایشی و آمار (`sync` / `stats`)** — به‌روزرسانی صفحهٔ ویرایش‌شده، حذف صفحهٔ غایب از نتایج و به‌روزشدن دقیق `stats()`.

این تست در `tests/package.json` (`test:search` و `test:all`) و `tests/run-all.sh` ادغام شده است.

## ۳. ممیزی منطق پشت جلد (`book-effects.js`)

بررسی ایستا روی توابع `showCover()`، `closeCover()`، `showBackCover()`، `closeBackCover()`، `openCover()`، `openBackCover()`، `waitForReady()` و `updateCoverLabels()` و استایل‌های مرتبط در `book-effects.css` انجام شد:

- **ایراد واقعی شناسایی‌شده و اصلاح‌شده (حفظ فوکوس هنگام جابه‌جایی بین جلد رو و پشت):**  
  در `showCover()` و `showBackCover()` مقدار `lastFocus = document.activeElement` بدون بررسی باز بودن overlay دیگر بازنویسی می‌شد. اگر کاربر از جلد رو به جلد پشت (یا از طریق `#uxBackToFront` برعکس) می‌رفت، دکمهٔ داخل overlayِ در حال مخفی‌شدن در `lastFocus` ذخیره می‌شد و هنگام بستن overlay نهایی، بازگرداندن فوکوس به عنصر نامعتبر/مخفی انجام می‌گرفت.  
  **اصلاح:** در هر دو تابع شرط `!overlay.contains(document.activeElement) && !backOverlay.contains(document.activeElement)` اضافه شد تا عنصر اصلیِ بازکننده حفظ شود.
- **موارد سالم تأییدشده در کد:** نمایش/مخفی‌سازی با ویژگی `hidden` و `display:none!important`، پشتیبانی از `prefers-reduced-motion` و `.ux-reduce-motion`، مدیریت کلاس‌های `book-cover-open` و `ux-scroll-lock`، پشتیبانی از کلید `Escape`، برچسب‌های `aria-label` دوزبانه در `updateCoverLabels()` و جلوگیری از بازشدن خودکار جلد هنگام `reload` در `waitForReady()`.
- **ملاحظه جزئی (بدون اصلاح):** در `bindSwipe()` کلاس `.ux-book-cover` در لیست `ignored` وجود دارد اما `.ux-book-back-cover` ذکر نشده است (فعلاً خارج از `#mainContent` است و تداخلی ایجاد نمی‌کند).
- **محدودیت تأیید:** بررسی روی مرورگر واقعی (انیمیشن، فوکوس و لمس) در این sandbox اجرا نشد و باید پس از استقرار دستی تأیید شود.

## ۴. هم‌ترازی نسخه‌های `index.html`

- `cloud.js?v=payload-contract-5`
- `search-engine.js?v=bm25-1`
- `book-effects.js?v=industrial-cover-4`
- `book-effects.css?v=industrial-cover-7`
- `ux.js?v=zwnj-fix-1` و `ux.css?v=zwnj-fix-1`
- `source-format.js?v=align-1404-09-17-18`
- `auto-translate.js?v=explicit-language-switch`

## ۵. دستورات بازتولید تست‌ها

```bash
# اجرای مستقل تست‌های موتور جست‌وجو (بدون نیاز به npm install)
node --test tests/search-engine.test.js

# اجرای کامل مجموعه تست‌ها (روی سیستم دارای اینترنت)
cd tests
npm ci
bash run-all.sh
```
