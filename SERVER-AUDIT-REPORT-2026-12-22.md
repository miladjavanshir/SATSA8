# گزارش ممیزی واقعی سمت سرور Supabase (`qlpnwgiidmwykpabrxps`)

**تاریخ بررسی:** ۲۲ دسامبر ۲۰۲۶  
**منبع:** ۴ فایل CSV خروجی مستقیم از SQL Editor پروژه Production

## ۱. خلاصه یافته‌ها

| بخش | وضعیت | نتیجه |
|---|---|---|
| **امضا و نوع خروجی `app_save_page`** | **اصلاح شد (بحرانی)** | نسخه قبلی Migration 02 از `(uuid, int, jsonb, int)` با خروجی `public.app_pages` استفاده می‌کرد، اما تابع زنده `(uuid, integer, jsonb, bigint)` با خروجی `jsonb` است. اجرای نسخه قبلی باعث ایجاد تابع هم‌نامِ تکراری (overload) و خطای `PGRST203` در PostgREST می‌شد. |
| **منطق تجاری و هم‌زمانی `app_save_page`** | **اصلاح و حفظ شد** | نسخه اصلاح‌شده Migration 02 اکنون موارد حیاتی تابع زنده را حفظ می‌کند: `SET search_path TO ''`، `APP_ACCOUNT_MISMATCH`، خودادعایی صفحه در اولین ذخیره (`app_claim_company_page`)، `APP_BASE_VERSION_REQUIRED`، قفل تراکنش `pg_advisory_xact_lock(173253, p_page_id)`، بازبینی `FOR SHARE`، خطای `APP_VERSION_CONFLICT` با کد `P0001` و `ON CONFLICT (page_id) DO UPDATE`. |
| **امنیت `app_claim_company_page`** | **تأیید شد (امن)** | بررسی سرور-سمت تأیید ایمیل (`email_confirmed_at IS NOT NULL`)، تطابق دقیق دامنه ایمیل (`split_part(lower(account_email),'@',2) <> domain`)، جلوگیری از مالکیت دوگانه و قفل‌گذاری `advisory_xact_lock` فعال است. |
| **امنیت `app_save_profile`** | **تأیید شد (امن)** | بررسی `auth.uid() = p_user_id`، نسخه پایه، قفل تراکنش و `ON CONFLICT (user_id) DO UPDATE` فعال است. |
| **دسترسی‌ها (Grants)** | **تأیید شد (امن)** | فقط `authenticated`، `postgres` و `service_role` مجوز `EXECUTE` دارند؛ `anon` و `PUBLIC` مسدودند. |
| **قوانین RLS** | **تأیید شد (امن)** | هیچ Policy مستقیمی برای `INSERT/UPDATE/DELETE` وجود ندارد. `app_profiles` و `app_company_memberships` فقط توسط خود کاربر قابل خواندن‌اند. |
| **وضعیت استقرار Migration 01 و 02** | **هنوز اعمال نشده** | توابع `app_page_contract`، `app_diagnose_page_payload` و `app_page_payload_violations` هنوز روی سرور زنده وجود ندارند. |
| **مارکرهای Legacy و وضعیت بکاپ** | **نیازمند بکاپ جدید** | در دیتابیس زنده، **۱۲ صفحه** مارکر Legacy دارند (`appContactExtras1:` در صفحات `11, 46, 49, 92` و `appPageMeta1:` در صفحات `55, 69, 89, 90, 91, 92, 93, 94, 95`). همچنین صفحات **`55, 89, 90, 91, 92, 93`** که در بکاپ قدیمی `2026-12-19` نبودند، اکنون روی سرور زنده وجود دارند. |

## ۲. ترتیب امن استقرار روی Supabase Production

1. اجرای `supabase/migrations/20261219_01_payload_contract.sql` در SQL Editor.
2. اجرای نسخه اصلاح‌شده `supabase/migrations/20261219_02_save_page_native_extras.sql` در SQL Editor (به‌صورت خودکار نسخه اصلی را در `public.app_function_backup` ذخیره می‌کند).
3. گرفتن بکاپ تازه از کل صفحات زنده با `tools/backup-pages.js` (برای به‌روز شدن صفحات جدید مثل `55` و `89–93`).
4. در صورت نیاز به بازگشت فوری: اجرای `supabase/migrations/20261219_90_rollback_save_page.sql`.
