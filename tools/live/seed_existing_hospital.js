// Live-gate test data: ONE already-approved hospital account, as it existed
// before A11 (owner+lawyer decisions 2026-12-13) closed hospital/clinic to
// NEW registrations. A11 leaves existing closed-type accounts untouched, and
// the facility journeys (j_facility, j_consult_filters_b, j_provider_side_b,
// j_jobs) exercise those existing-account surfaces — they can no longer
// register a hospital through the wizard (400 provider_type_not_open), and
// no admin endpoint creates a facility account, so the pre-A11 account is
// seeded directly, in the exact state wizard-submit + admin-approve left it:
// users row (role hospital, the login credential), provider_accounts row
// (approved, same id), provider_profiles row (active, public, licence
// verified, Saudi VAT declaration registered — C5).
// Identity comes from the environment (the journey generates a unique one
// per run, so parallel shards never collide):
//   LIVE_HOSPITAL_EMAIL, LIVE_HOSPITAL_PASSWORD, LIVE_HOSPITAL_PHONE
// TEST DATABASE ONLY: refuses any DB_NAME without "test" or "live".
//   node tools/live/seed_existing_hospital.js   (uses backend/node_modules; MONGO_URL, DB_NAME like the app)
const path = require('path');
const req = (m) => require(path.resolve(__dirname, '../../backend/node_modules', m));
const mongoose = req('mongoose');
const bcrypt = req('bcryptjs');
const { randomUUID } = require('crypto');

function requiredEnv(name) {
  const value = process.env[name];
  if (!value) throw new Error(`${name} is not set (the journey supplies a unique identity per run)`);
  return value;
}

(async () => {
  const dbName = process.env.DB_NAME || 'nabd_live';
  if (!/test|live/i.test(dbName)) throw new Error(`refused: DB_NAME "${dbName}" is not a test database`);
  const email = requiredEnv('LIVE_HOSPITAL_EMAIL').toLowerCase().trim();
  const password = requiredEnv('LIVE_HOSPITAL_PASSWORD');
  const phone = requiredEnv('LIVE_HOSPITAL_PHONE');
  await mongoose.connect(process.env.MONGO_URL || 'mongodb://127.0.0.1:27017/?replicaSet=rs0&directConnection=true', { dbName });
  const db = mongoose.connection.db;
  const now = new Date();
  const id = randomUUID();
  const nameAr = 'مستشفى الاختبار الحي';
  const nameEn = 'Live Test Hospital';
  await db.collection('users').insertOne({
    id, full_name: `مسؤول hospital`, email, phone, role: 'hospital',
    active: true, is_verified: true, market_id: 'SA',
    password_hash: await bcrypt.hash(password, 12), token_version: 0,
    createdAt: now, updatedAt: now,
  });
  await db.collection('provider_accounts').insertOne({
    id, user_id: id, email, phone_e164: phone, provider_type: 'hospital',
    display_name_ar: nameAr, display_name_en: nameEn, legal_name: nameAr,
    status: 'approved', email_verified: true, email_verified_at: now,
    approved_at: now, failed_login_attempts: 0, market_id: 'SA',
    status_history: [
      { from: null, to: 'pending_admin_approval', by_user_id: id, by_role: 'provider', at: now, note: 'onboarding submitted (pre-A11 existing account, seeded)' },
      { from: 'pending_admin_approval', to: 'approved', by_user_id: 'live-gate-seed', by_role: 'admin', at: now, note: 'مستندات مكتملة' },
    ],
    onboarding_progress: { source: 'provider_onboarding', profile_id: id, submitted_at: now },
    createdAt: now, updatedAt: now,
  });
  await db.collection('provider_profiles').insertOne({
    id, user_id: id, account_id: id, type: 'hospital', provider_type: 'hospital',
    status: 'active', name_ar: nameAr, name_en: nameEn,
    display_name_ar: nameAr, display_name_en: nameEn, legal_name: nameAr,
    city: 'الرياض', district: 'العليا', address: 'شارع التحلية 7',
    location: { lat: 24.7, lng: 46.7 }, geo: { lat: 24.7, lng: 46.7 },
    license_number: '1010123456', cr_number: '1010123456',
    license_expiry_date: new Date('2035-01-01'), license_verified: true,
    license_status: 'verified',
    // C5: the Saudi VAT-registration declaration approval requires.
    vat_registration_status: 'registered', vat_number: '300000000000003', tax_number: '300000000000003',
    public_eligibility: true, indexing_eligibility: true,
    medical_review_status: 'approved', approved_at: now, market_id: 'SA',
    onboarding_step: 3, onboarding_completed: true,
    working_hours: [
      { day: 'sunday', open: '09:00', close: '17:00', open_evening: null, close_evening: null, closed: false },
      { day: 'monday', open: '09:00', close: '17:00', open_evening: null, close_evening: null, closed: false },
    ],
    languages: ['ar', 'en'], accepts_cash: true, accepts_insurance: false,
    commission_cash_pct: 10, commission_rate: 10, commission_insurance_pct: 8,
    createdAt: now, updatedAt: now,
  });
  console.log(JSON.stringify({ id, email }));
  await mongoose.disconnect();
})().catch((e) => { console.error(e); process.exit(1); });
