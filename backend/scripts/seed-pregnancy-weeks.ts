// @ts-nocheck
/**
 * Owner order 2026-12-13: seed the replacement pregnancy week catalogue (weeks 3-40) into `pregnancy_weeks`.
 * Idempotent upsert by week; safe to re-run. Rows are written UNPUBLISHED by default, because the new images
 * must exist on the CDN first and the Arabic texts still need clinical review. Pass --publish only after the
 * upload: the script then HEAD-checks every image_url and refuses to publish a week whose image does not
 * answer 200, so patients never see a broken picture. --dry-run prints the plan and writes nothing.
 * Run: npx ts-node scripts/seed-pregnancy-weeks.ts [--dry-run] [--publish]
 */
import mongoose from 'mongoose';
import { randomUUID } from 'crypto';
import { PREGNANCY_WEEK_SEED } from '../src/modules/maternity/pregnancy-weeks.seed';

const MONGO_URI = process.env.MONGO_URI || 'mongodb://localhost:27017/nabdah';
const dryRun = process.argv.includes('--dry-run');
const publish = process.argv.includes('--publish');

async function imageAnswers(url) {
  try {
    const res = await fetch(url, { method: 'HEAD' });
    return res.ok;
  } catch {
    return false;
  }
}

async function main() {
  console.log(`pregnancy weeks seed: ${PREGNANCY_WEEK_SEED.length} rows (weeks 3-40), publish=${publish}, dryRun=${dryRun}`);
  const rows = [];
  for (const row of PREGNANCY_WEEK_SEED) {
    let published = false;
    if (publish) {
      published = await imageAnswers(row.image_url);
      if (!published) console.warn(`week ${row.week}: image does not answer yet (${row.image_url}); seeding unpublished`);
    }
    rows.push({ ...row, published });
  }
  if (dryRun) {
    for (const row of rows) console.log(row.week, row.published ? 'publish' : 'draft', row.image_url, row.size_ar);
    return;
  }
  await mongoose.connect(MONGO_URI);
  const col = mongoose.connection.collection('pregnancy_weeks');
  const now = new Date();
  for (const row of rows) {
    await col.updateOne(
      { week: row.week },
      {
        $set: { size_ar: row.size_ar, development_ar: row.development_ar, image_url: row.image_url, published: row.published, updatedAt: now, ...(row.published ? { published_at: now } : {}) },
        $setOnInsert: { id: randomUUID(), week: row.week, createdAt: now },
      },
      { upsert: true },
    );
  }
  console.log(`seeded ${rows.length} weeks, ${rows.filter((r) => r.published).length} published`);
  await mongoose.disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
