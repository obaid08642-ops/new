#!/usr/bin/env node
'use strict';
/**
 * Live-gate setup: publish the site's legal policies straight into the
 * database (test data, test database only).
 *
 *   node tools/live/seed_legal_db.js [--dry-run]   (uses backend/node_modules; MONGO_URL, DB_NAME like the app)
 *
 * Why a second seeder next to seed_legal.py: the API path publishes through
 * `PUT /admin/admin/legal/policy/:key`, which is @StepUp() (backend/src/modules/legal/legal.module.ts)
 * and therefore needs an enrolled admin passkey + a ceremony. That makes the
 * API seed the WRONG tool to CREATE the policy the journeys need: on the
 * #2946 proof run the seed's PUTs 403'd (step_up_enrolment_required), no
 * `provider_agreement` row ever existed, and every provider journey then
 * failed at `POST /legal/accept/provider_agreement` with 400
 * `policy_not_found` — 39 journeys, identical on the pre-fix and fix heads
 * (public run 47855216829 vs 47820744103). The database is the setup layer
 * that cannot be refused by the feature under test — the same direct-seed
 * precedent as seed_admin.js, which writes the gate users straight to Mongo.
 *
 * This script writes exactly the rows the API path would (upsertPolicy's
 * insert literal: key, market_id SA, titles, version 1.0, content from
 * docs/legal, requires_acceptance, applies_to) and leaves any already
 * published row alone. seed_legal.py still runs after it in run_gate.sh as
 * the verifier/fallback: its GETs find the content and skip the PUTs, and it
 * PUTs (via the step-up ceremony) anything still missing.
 *
 * Idempotent: a row the launch-market filter would already find (market_id
 * SA, or no market_id at all — the pre-A-48 legacy shape) with real content
 * is left as it is.
 */
const path = require('path');
const fs = require('fs');
const req = (m) => require(path.resolve(__dirname, '../../backend/node_modules', m));

// backend/src/modules/markets/sa-market.seed.ts: SA_MARKET_ID = 'SA'.
// The gate serves the launch market, and LegalService.requestMarket() falls
// back to it for context-less reads.
const MARKET_ID = 'SA';

// key, docs/legal file, applies_to, requires_acceptance, title_ar, title_en
// — the same table as tools/live/seed_legal.py (POLICIES + SITE_POLICIES).
const POLICIES = [
  ['telehealth_consent', '04_TELEHEALTH_CONSENT.ar.md', ['patient'], true, 'الموافقة على الاستشارة الطبية عن بُعد', 'Telehealth consent'],
  ['refund_policy', '05_CANCELLATION_REFUND.ar.md', ['all'], false, 'سياسة الإلغاء والاسترداد', 'Cancellation and refund policy'],
  ['patient_terms', '01_PATIENT_TERMS.ar.md', ['patient'], false, 'شروط الاستخدام', 'Terms of use'],
  ['privacy_policy', '02_PRIVACY_POLICY.ar.md', ['all'], false, 'سياسة الخصوصية', 'Privacy policy'],
  ['provider_agreement', '03_PROVIDER_AGREEMENT.ar.md', ['provider'], false, 'اتفاقية المزود', 'Provider agreement'],
];

/** The official text of docs/legal without its title and header lines — the same read seed_legal.py does. */
function legalText(name) {
  const lines = fs.readFileSync(path.resolve(__dirname, '../../docs/legal', name), 'utf8').split('\n');
  const body = lines.filter((ln) => !ln.startsWith('# ') && !ln.startsWith('**الإصدار:**'));
  return `${body.join('\n').trim()}\n`;
}

function rowFor([key, file, appliesTo, requiresAcceptance, titleAr, titleEn]) {
  const now = new Date();
  const contentAr = legalText(file);
  if (!contentAr.trim()) throw new Error(`legal text empty: docs/legal/${file}`);
  return {
    key,
    market_id: MARKET_ID,
    title_ar: titleAr,
    title_en: titleEn,
    version: '1.0',
    effective_date: now,
    last_updated: now,
    change_log: [{ version: '1.0', date: now, note: 'live gate seed (docs/legal 1.0)', by: 'live-gate-seed' }],
    content_ar: contentAr,
    content_en: '',
    requires_acceptance: requiresAcceptance,
    applies_to: appliesTo,
  };
}

async function main() {
  const rows = POLICIES.map(rowFor);
  if (process.argv.includes('--dry-run')) {
    console.log(JSON.stringify(rows, null, 2));
    return;
  }
  const mongoose = req('mongoose');
  await mongoose.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', { dbName: process.env.DB_NAME || 'nabd_live' });
  const policies = mongoose.connection.db.collection('legal_policies');
  for (const row of rows) {
    // The launch-market filter (LegalService.marketFilter, SA): a row stamped
    // SA, or a legacy row with no market_id, is the row the journeys read.
    const existing = await policies.findOne({ key: row.key, $or: [{ market_id: MARKET_ID }, { market_id: { $exists: false } }] });
    if (existing && String(existing.content_ar || '').trim()) {
      console.log(`legal db seed: ${row.key} already published (version ${existing.version})`);
      continue;
    }
    if (existing) {
      await policies.updateOne({ _id: existing._id }, { $set: { ...row, market_id: existing.market_id ?? MARKET_ID } });
      console.log(`legal db seed: ${row.key} -> content filled on existing row`);
    } else {
      await policies.insertOne(row);
      console.log(`legal db seed: ${row.key} -> inserted (version 1.0, market ${MARKET_ID})`);
    }
  }
  await mongoose.disconnect();
}

main().catch((e) => { console.error(`seed_legal_db: ${e.message || e}`); process.exit(1); });
