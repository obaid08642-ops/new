# فحوصات ما قبل النشر الآلية — مرحلة 2 (2026-12-16)

`python3 tools/ops/deploy_preflight.py --root . [--env-file PATH]
[--workers N] [--origin-locked] [--release-sha SHA] [--strict]`

قراءة فقط وبلا أسرار: لا يطبع قيمة بيئة أبدًا (أسماء وحالات فقط)، لا
يتصل بسيرفر/قاعدة/شبكة، لا يكتب شيئًا. يكمل `phase2_preflight.py`
(دليل النصف القابل للبناء) و`licence_slots.py` (خانات فارغة fail-closed).

يغطي: مفاتيح إنتاج مطلوبة غير placeholder، شكل `ADMIN_PASSKEY_EMAIL`،
`NODE_ENV=production`، إيقاف Swagger، `SCHEDULER=off` للعمال الإضافيين،
حدّ `TRUST_PROXY_HOPS` ‏0..4 وحارس `TRUST_CF_IP_COUNTRY`، مهام backfill
‏dry-run افتراضيًا وعدّ 106 مجموعة ونوع medicine، nginx
‏X-Forwarded-For وعدم ثقة real_ip من 0.0.0.0/0، وجود مهمة D-1 ومطابقة
دبوس الإصدار، وجود runbook تدوير الأسرار. مهمة ops
‏`59-d1-preflight` تشغّله على السيرفر قبل أي APPLY/نشر.
