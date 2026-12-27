# فهرست مشکلات باقی‌مانده و وابستگی‌های خارجی (REMAINING ISSUES)

به‌روزرسانی: **۲۲ دسامبر ۲۰۲۶** — پس از بررسی مستقیم ۴ خروجی CSV از داشبورد Supabase Production (`qlpnwgiidmwykpabrxps`).

## موارد تأییدشده و بسته‌شده (RESOLVED)

- **~~۱. بدنه واقعی تابع `app_save_page`~~ — تأیید و اصلاح شد:** تعریف واقعی استخراج شد (`(uuid, integer, jsonb, bigint)` با خروجی `jsonb`، `SET search_path TO ''`، `app_claim_company_page`، `pg_advisory_xact_lock` و `ERRCODE='P0001'`). فایل `supabase/migrations/20261219_02_save_page_native_extras.sql` و `20261219_90_rollback_save_page.sql` دقیقاً مطابق سرور واقعی بازنویسی شدند.
- **~~۴. قوانین امنیتی سمت سرور برای `app_claim_company_page` و `app_save_profile`~~ — تأیید شد:** هر دو تابع `SECURITY DEFINER` با `SET search_path TO ''`، محدود به `authenticated`/`postgres`/`service_role` هستند و بررسی تأیید ایمیل، دامنه ایمیل و مالکیت در سمت سرور اعمال می‌شود. قوانین RLS روی هر ۴ جدول نیز فاقد دسترسی نوشتن مستقیم هستند.

## موارد باقی‌مانده (OPEN)

## ۱. اعمال Migration 01 و 02 اصلاح‌شده روی Supabase Production
- **وضعیت:** هنوز روی سرور زنده اجرا نشده‌اند (توابع `app_page_contract`، `app_diagnose_page_payload` و `app_page_payload_violations` فعلاً در دیتابیس وجود ندارند).
- **اقدام لازم:** به ترتیب اجرا کنید:
  1. `supabase/migrations/20261219_01_payload_contract.sql`
  2. `supabase/migrations/20261219_02_save_page_native_extras.sql` (نسخه اصلاح‌شده)

## ۲. به‌روزرسانی بکاپ صفحات
- **وضعیت:** فایل `backup/app_pages_backup_2026-12-19.json` قدیمی است؛ صفحات `55، 89، 90، 91، 92، 93` در سرور زنده وجود دارند ولی در این بکاپ نیستند.
- **اقدام لازم:** پس از استقرار، با `tools/backup-pages.js` بکاپ جدید بگیرید.

## ۳. اجرای تست‌های نیازمند `npm install` (PGlite / jsdom / fake-indexeddb)
- **وضعیت:** در محیط آفلاین قابل نصب و اجرا نبودند.
- **اقدام لازم:** روی سیستم دارای اینترنت اجرا کنید:
  ```bash
  cd tests && npm ci && bash run-all.sh
  ```

## ۴. تست End-to-End ورود، ثبت‌نام و ذخیره هم‌زمان از دو دستگاه
- **وضعیت:** نیاز به حساب آزمایشی و مرورگر واقعی دارد.
- **اقدام لازم:** پس از اعمال Migration 01 و 02، سناریوهای ورود، ویرایش، ذخیره، Refresh، قطع و وصل اینترنت و تعارض نسخه بین دو تب/دستگاه را بررسی کنید.

## ۵. مدیریت فایل‌های غیرعمومی در Web Root
- **اقدام لازم:** در هاست Production، پوشه‌های `backup/`، `supabase/`، `tests/` و `tools/` را خارج از web root نگه دارید یا دسترسی HTTP به آن‌ها را مسدود کنید.

## ۶. قرارداد محدودیت‌های پروفایل (`app_save_profile`)
- **وضعیت:** همچنان توسط `book_private.validate_profile(p_profile)` اعتبارسنجی می‌شود و به `app_payload_contract` منتقل نشده است.
