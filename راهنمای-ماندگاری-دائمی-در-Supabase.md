# راهنمای ماندگاری دائمی داده‌ها در Supabase

این بسته طوری تنظیم شده است که تمام صفحات و پروفایل‌ها به‌صورت دائمی در پایگاه داده **Supabase** (`qlpnwgiidmwykpabrxps`) ذخیره و نگهداری شوند، مگر اینکه خود کاربر آن‌ها را تغییر دهد یا حذف کند — و حتی در صورت تغییر یا حذف، تاریخچهٔ تغییرناپذیر نسخه‌ها باقی بماند.

## تغییرات انجام‌شده در این بسته

1. **Migration جدید `supabase/migrations/20261224_03_permanent_persistence_guard.sql`:**
   - **تاریخچهٔ دائمی و تغییرناپذیر (Append-only):** ایجاد جدول‌های `public.app_pages_history` و `public.app_profiles_history` همراه با تریگرهای خودکار `INSERT / UPDATE / DELETE` روی `app_pages` و `app_profiles` و ثبت اولیهٔ وضعیت فعلی (`SEED`).
   - **جلوگیری از حذف تصادفی/عمومی:** بستن کامل دسترسی‌های مستقیم `INSERT / UPDATE / DELETE / TRUNCATE` برای `anon` و `authenticated` روی جداول اصلی و تاریخچه (تمام نوشتن‌های مجاز فقط از طریق RPCهای امن `app_save_page` و `app_save_profile` انجام می‌شوند).
   - **محافظ در برابر `TRUNCATE`:** تریگر `BEFORE TRUNCATE` روی جداول اصلی و تاریخچه که از خالی‌شدن ناخواستهٔ کل جدول جلوگیری می‌کند (`APP_TRUNCATE_BLOCKED`).
   - **تابع بازیابی نسخه:** `public.app_restore_page_from_history(page_id, history_id)` (مخصوص مدیر/`service_role`) برای برگرداندن هر صفحهٔ تغییرکرده یا حذف‌شده.
   - **تابع بررسی سلامت:** `public.app_persistence_status()` برای اطمینان از فعال‌بودن همهٔ قفل‌ها و تریگرها.

2. **حذف محدودیت ۹۵ صفحه در `cloud.js`:**
   - دریافت فهرست صفحات در `searchPages()` از `.limit(95)` به صفحه‌بندی پویا (دسته‌های ۵۰۰تایی) تغییر کرد تا در صورت افزایش تعداد صفحات، هیچ صفحه‌ای از همگام‌سازی و جست‌وجو جا نماند.

3. **به‌روزرسانی نسخهٔ کش مرورگر در `index.html`:**
   - ارجاع به `cloud.js?v=delta-cache-7-persist` تغییر کرد تا مرورگر بلافاصله نسخهٔ اصلاح‌شده را بارگذاری کند.

## مراحل فعال‌سازی در Supabase (اجرای دستی در SQL Editor)

چون در این محیط دسترسی مستقیم به پنل Supabase شما وجود ندارد، در **Supabase Dashboard → SQL Editor** سه فایل زیر را دقیقاً به همین ترتیب اجرا کنید:

1. `supabase/migrations/20261219_01_payload_contract.sql`
2. `supabase/migrations/20261219_02_save_page_native_extras.sql`
3. `supabase/migrations/20261224_03_permanent_persistence_guard.sql`

پس از اجرا، برای تأیید وضعیت دستور زیر را در SQL Editor بزنید:

```sql
select public.app_persistence_status();
```

مقدارهای `pages_rls_enabled`، `profiles_rls_enabled`، `history_triggers_active` و `truncate_guards_active` باید همگی `true` باشند.

## نکات مهم دربارهٔ «ماندگاری همیشگی»

- **تأیید ذخیره در ویرایشگر:** در `index.html` ویرایش‌های کاربر تا زمانی که روی دکمهٔ **«تأیید» (Confirm)** کلیک نکند و وضعیت همگام‌شده نمایش داده نشود، در سرور ثبت نهایی نمی‌شوند (و هنگام بستن تب یا خروج هشدار داده می‌شود).
- **توقف خودکار در پلن رایگان Supabase:** پروژه‌های Free Tier پس از ۷ روز عدم فعالیت به‌طور خودکار Pause می‌شوند (داده پاک نمی‌شود، اما سایت تا Resume یا درخواست دوره‌ای در دسترس نخواهد بود). برای سرویس‌دهی بی‌وقفه، از پلن Pro استفاده کنید یا یک درخواست سبک دوره‌ای (`healthcheck`) داشته باشید.
- **بازیابی یک صفحهٔ حذف یا تغییریافته:**
  ```sql
  -- پیدا کردن شناسهٔ آخرین نسخه در تاریخچه:
  select history_id, version, operation, recorded_at
  from public.app_pages_history
  where page_id = 17
  order by history_id desc
  limit 10;

  -- بازیابی:
  select public.app_restore_page_from_history(17, <history_id>);
  ```
- **پشتیبان تازه:** فایل `backup/app_pages_backup_2026-12-19.json` قدیمی است؛ پس از اجرای Migrationها با `tools/backup-pages.js` بکاپ جدید بگیرید و آن را خارج از مسیر عمومی وب نگه دارید.
- **امنیت هاست:** پوشه‌های `backup/`، `supabase/`، `tests/` و `tools/` را در public web root قرار ندهید یا دسترسی HTTP به آن‌ها را مسدود کنید.

## خودکارسازی فعال‌نگه‌داشتن و بکاپ خارج از Supabase (اضافه‌شده در نسخهٔ ۲)

- **ورک‌فلوی خودکار `.github/workflows/supabase-keepalive-and-backup.yml`:**
  - هر **۳ روز یک‌بار** اجرا می‌شود (مانع از توقف/Pause شدن پروژهٔ Free Tier پس از ۷ روز بی‌فعالیتی).
  - از کل صفحات `app_pages` یک بکاپ فقط-خواندنی JSON می‌گیرد (`tools/backup-pages.js`) و آن را به یک فایل SQL قابل بازیابی (`secure-backups/latest_restore.sql`) تبدیل می‌کند.
  - بکاپ را تا ۹۰ روز در Artifacts نگه می‌دارد و اگر مخزن **Private** باشد و متغیر `COMMIT_BACKUPS=true` را در تنظیمات مخزن GitHub بگذارید، آخرین نسخهٔ JSON و SQL را داخل خود مخزن خصوصی هم ذخیره می‌کند تا بیرون از Supabase هم برای همیشه بماند.
- **اسکریپت بازیابی سریع `tools/restore-backup-to-sql.js`:**
  - اگر روزی نیاز به انتقال یا بازیابی روی یک پروژهٔ تازهٔ Supabase بود:
    ```bash
    node tools/restore-backup-to-sql.js backup.json restore.sql
    ```
  - سپس `restore.sql` را در SQL Editor پروژهٔ جدید اجرا کنید تا همهٔ صفحات با ایمنی کامل (`where public.app_pages.version < excluded.version`) برگردند.
