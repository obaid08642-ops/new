# مرحلة 6 — حزمة الإثبات الحي (13 بندًا، جلسة مالك واحدة بعد النشر)

- `tools/seo/live_proof.py`: سكربت واحد، قراءة GET فقط. آليًا: sitemap،
  robots/حظر البوتات، bot-fetch حي (11 زاحفًا × عينة sitemap)، structured
  data، أسطح llms/well-known/AASA/assetlinks، IndexNow key، count-pull
  (مع --api)، merchant/ai-catalog. يدويًا بخطوة مالك دقيقة داخل التقرير:
  GSC، Bing، CWV ميداني، Cloudflare AI Crawl Control، استشهاد AI
  (120 سؤالًا)، سجلات زواحف/تحليلات.
- لا ادعاء: البنود اليدوية تخرج MANUAL لا PASS أبدًا. يرفض أي base غير
  https حي (exit 2). الإثبات الحي نفسه 0/13 حتى جلسة المالك بعد النشر.
- بوابة محلية: `python3 tools/seo/live_proof.py --self-test` على fixture
  محلي + `python3 -m unittest tools/seo/test_live_proof.py`.

## فحص ثابت لأسطح SEO على main 41450fbffb (2026-12-16)
- `tools/seo/` على main: README.md، ai-prompt-set.json/.mjs (+test)،
  bot-fetch-audit.mjs (+test)، catalog_qa.ts، count-pull.mjs (+test)،
  derive-keywords.mjs (+test)، product-feed.ts، verify-discovery.mjs
  (13 ملفًا، قائمة مجلد مجلوبة من main نفسها).
- أسطح well-known (AASA/assetlinks) موجودة على main وتجيب 503 fail-closed
  بلا قيم بيئة إنتاج (docs/deeplinks/APP_LINKS.md).
- شرطا ما قبل الجلسة (خارج هذه الحزمة، نشر/مالك): backfill أدوية S4 +
  باتشات workflows. تأمين §H-1 قرار/تراخيص، لا سطح كود محلي متبقٍ.
