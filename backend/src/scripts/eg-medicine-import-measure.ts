/**
 * Phase 1 item 17 — EG medicine importer measurement (no DB, no network).
 *
 *   ts-node src/scripts/eg-medicine-import-measure.ts [--rows=30000] [--seed=17]
 *       [--defect-rate=0.05] [--obf=<obf.jsonl>]
 *
 * Plans a synthetic batch at target scale and prints counts, quarantine
 * reasons, category spread, plan size and wall time — the numbers that say
 * whether the real load (after the item-36 licence) is a 24–48h exercise or
 * a surprise. With --obf=<file.jsonl> (one OBF record per line, read from a
 * local file the operator supplies) it also measures the barcode join rate
 * against the planned catalogue. It never writes to a database, never
 * fetches, and refuses a real catalogue file: real rows need the licence
 * attestation path in planEgMedicineImport, driven by catalogue-apply.
 */
import * as fs from 'fs';
import { planEgMedicineImport, diffEgImportPlan } from '../modules/medicines/eg-import/eg-medicine-import';
import { generateSyntheticEgRows } from '../modules/medicines/eg-import/eg-synthetic';
import { measureObfJoin, type ObfRecord } from '../modules/medicines/eg-import/obf-measure';

const arg = (argv: string[], name: string): string | undefined =>
  argv.find((a) => a.startsWith(`--${name}=`))?.split('=').slice(1).join('=');

export function runMeasure(argv: string[]): Record<string, unknown> {
  const rows = Number(arg(argv, 'rows') ?? 30000);
  const seed = Number(arg(argv, 'seed') ?? 17);
  const defectRate = Number(arg(argv, 'defect-rate') ?? 0.05);
  if (!Number.isInteger(rows) || rows < 0 || rows > 200000) throw new Error('--rows must be an integer in [0, 200000]');
  if (!(defectRate >= 0 && defectRate <= 1)) throw new Error('--defect-rate must be in [0, 1]');

  const t0 = process.hrtime.bigint();
  const source = generateSyntheticEgRows(rows, { seed, defectRate });
  const t1 = process.hrtime.bigint();
  const plan = planEgMedicineImport(source, { synthetic: true, now: new Date('2026-12-12T00:00:00.000Z') });
  const t2 = process.hrtime.bigint();
  const replan = planEgMedicineImport(source, { synthetic: true, now: new Date('2026-12-12T00:00:00.000Z') });
  const diff = diffEgImportPlan(replan, plan.concepts.map((c) => ({ ...c })));
  const t3 = process.hrtime.bigint();
  const ms = (a: bigint, b: bigint) => Math.round(Number(b - a) / 1e6);

  const report: Record<string, unknown> = {
    synthetic: true,
    rows,
    seed,
    defectRate,
    plan: plan.report,
    registrations: plan.registrations.length,
    planBytes: Buffer.byteLength(JSON.stringify({ concepts: plan.concepts, registrations: plan.registrations })),
    conceptBytesAvg: plan.concepts.length
      ? Math.round(Buffer.byteLength(JSON.stringify(plan.concepts)) / plan.concepts.length)
      : 0,
    idempotentReplan: { inserts: diff.inserts.length, updates: diff.updates.length, unchanged: diff.unchanged },
    timingMs: { generate: ms(t0, t1), plan: ms(t1, t2), replanAndDiff: ms(t2, t3) },
  };

  const obfPath = arg(argv, 'obf');
  if (obfPath) {
    const records: ObfRecord[] = fs
      .readFileSync(obfPath, 'utf8')
      .split(/\r?\n/)
      .filter((l) => l.trim())
      .map((l) => JSON.parse(l) as ObfRecord);
    report.obfJoin = measureObfJoin(plan.concepts.map((c) => c.barcode), records);
  }
  return report;
}

if (require.main === module) {
  try {
    console.log(JSON.stringify(runMeasure(process.argv.slice(2)), null, 2));
  } catch (e) {
    console.error(e instanceof Error ? e.message : String(e));
    process.exit(1);
  }
}
