# أدوات تنفيذ — قرارات وإثبات حي (2026-12-13)

بعد دمج #3086–#3089 أصبحت القائمة فارغة، والباقي تنفيذ عند
المالك/المحامي/النشر. الأداتان هنا كود فعلي مختبر يجعل خطوتين من
هذا التنفيذ قابلتين للقياس بدل التقدير، ولا يدّعيان أي إثبات حي.

## 1) متتبع إجابات القرارات

```bash
python3 tools/ops/decisions_tracker.py
python3 tools/ops/decisions_tracker.py --json
python3 tools/ops/decisions_tracker.py --strict   # بوابة إطلاق
```

يقرأ `docs/decisions/OWNER_LAWYER_DECISIONS_2026-12-13.md` (54 صفًا:
مالك 20 / محامي 16 / محاسب 7 / مراجع 5 / بيانات 6؛ 28 صفًا موقفًا
للإطلاق ⛔) ويعدّ المجاب وغير المجاب لكل قسم، ويسمّي كل صف موقف
بلا إجابة. الخلية الفارغة لا تُحسب موافقة أبدًا. `--strict` يخرج
برمز 1 طالما بقي صف موقف واحد بلا إجابة. الأداة قراءة فقط ولا
تعدّل الملف.

## 2) فاحص الإثبات الحي للأسطح العامة

```bash
python3 tools/ops/live_proof_check.py --base-url https://HOST
python3 tools/ops/live_proof_check.py --base-url https://HOST \
    --allow-503-wellknown   # قبل وضع قيم الإنتاج فقط
```

يفحص أربع أسطح على الأصل المنشور فعليًا (حالة + شكل جسم، مع زمن
كل طلب بالملي ثانية): `/robots.txt` (سطر Sitemap)، `/sitemap.xml`
(urlset/sitemapindex)، `/.well-known/apple-app-site-association`
(JSON فيه applinks.details غير فارغة)،
`/.well-known/assetlinks.json` (قائمة relation+target). قبل وضع
`APPLE_TEAM_ID` وبصمة Play يردّ مسارا well-known بـ503 مغلقين
بالتصميم؛ `--allow-503-wellknown` يسمي ذلك `EXPECTED-503` ولا
يحسبه نجاحًا أبدًا. بلا بيانات اعتماد وبلا أي كتابة: طلب GET واحد
لكل سطح. نجاح الأداة يثبت الأسطح الأربعة فقط، ولا يثبت فهرسة أو
استشهاد AI أو حضور متجر — تلك جلسة المالك (مرحلة 6، 0/13 حتى تقاس).

## ما لم يتغير

لا كود فلوس (التجميد قائم)، لا تعديل patient-app (ميزانية الحزمة
لم تُمس)، لا workflow (باتش apt عند المالك)، ومصر مسودة حتى
بوابات المحامي. المدموج ≠ الحي.
