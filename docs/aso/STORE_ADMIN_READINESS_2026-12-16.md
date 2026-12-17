# مرحلة 7 — متاجر/أدمن (جاهزية ثابتة، 2026-12-16)

- `store-listings-2026-12-16.json`: قوائم مريض+مزوّد عربي/إنجليزي
  (title/subtitle/short/full/keywords) ضمن حدود Apple/Play، بلا ادعاءات
  مخترعة (تأمين عرض-فقط مصرّح به، منصة ربط لا مقدم علاج). تكمل
  `docs/aso/listings.md` الموجود (patient فقط، 6 لغات) ولا تستبدله.
- `tools/ops/store_readiness.py`: فحص ثابت (هوية app.json،
  associatedDomains الأربعة، حدود النصوص، أبعاد أيقونات PNG، مسارات
  AASA/assetlinks). `python3 tools/ops/store_readiness.py --root .`
- `screenshots-2026-12-16/patient-1..5.svg`: قوالب بمقاس iPhone 6.7"
  (1290×2796) بألوان الهوية؛ الخانة الوسطى للقطة جهاز حقيقية — لا لقطة
  واجهة مخترعة. PNG الثنائي والرفع عند المالك.
- AASA/assetlinks: Team ID موجود في وثائق الريبو (APP_LINKS.md)؛ ضبط
  APPLE_TEAM_ID إنتاجيًا عند المالك وإلا 503 fail-closed. بصمة Android
  من Play Console فقط، غير موجودة ولا تُخترع. مضيفا app.nabd.plus و
  app.nabdahplus.com بلا server block في nginx الريبو — DNS/Cloudflare
  عند المالك أو حذف من app.json.
- أدمن: عربي فقط بقرار مالك؛ التشغيل الحي (passkey/منح أدوار/اعتماد
  مقدمين) عند المالك بعد النشر.
- متبقٍ عند المالك/بشري: حسابات متاجر ورفع فعلي، مراجعة ترجمات
  bn/hi/ur/fil أصلية، safe-area على أجهزة نتوء حقيقية، 4 صور Nabd
  Doctor الثنائية.
