import { currentMarketContext } from '../market-context';

/**
 * FP-A-54: the per-market prescription classification of a medicine concept.
 *
 * `medicines.requires_prescription` is a GLOBAL concept flag, baked with the catalogue import (the launch market's
 * classification). A medicine that is Rx in one market and OTC in another cannot be expressed by that flag alone, so the
 * registration layer (blueprint section 6: what is true in ONE market lives on the registration) carries an optional
 * override, and the medicine-selling reads resolve registration-first:
 *
 *   effective = the market's override when the request has a market, the concept is registered there, the row is
 *               active and effective, and its override is a boolean — otherwise the concept flag, unchanged.
 *
 * Context-less reads (jobs, seeds, internal tooling) never see an override: they keep the concept flag exactly as
 * before. No classification data is created here — override rows are written per market from that market's verified
 * regulator source (see CatalogueRegistrationService.register).
 */

/** Pure: an override wins only when it is a real boolean; null/absent keeps the concept flag. */
export function effectiveRequiresPrescription(conceptFlag: unknown, override: boolean | null | undefined): boolean {
  return typeof override === 'boolean' ? override : conceptFlag === true;
}

/** The minimum of a database handle this needs (a mongoose connection's `db` or a native Db). */
export interface RegistrationReader {
  collection(name: string): { find(filter: any, options?: any): { toArray(): Promise<any[]> } };
}

/**
 * The overrides one market holds for the given medicine concepts, read raw from `catalogue_registrations`
 * (for the selling paths that work on a raw connection and hold no registration service). Only active,
 * already-effective rows with a boolean override answer; a retired or not-yet-effective row is no override.
 */
export async function rxOverridesByConcept(
  db: RegistrationReader,
  marketId: string,
  conceptIds: readonly string[],
  at: Date = new Date(),
): Promise<Map<string, boolean>> {
  const out = new Map<string, boolean>();
  const ids = [...new Set(conceptIds.map(String).filter(Boolean))];
  if (!marketId || !ids.length) return out;
  const rows = await db.collection('catalogue_registrations')
    .find(
      { kind: 'medicine', market_id: marketId, concept_id: { $in: ids }, status: 'active', effective_from: { $lte: at }, requires_prescription: { $type: 'bool' } },
      { projection: { _id: 0, concept_id: 1, requires_prescription: 1 } },
    )
    .toArray();
  for (const r of rows) out.set(String(r.concept_id), r.requires_prescription === true);
  return out;
}

/**
 * The overrides for the CURRENT request's market, or null when there is no request market context —
 * the caller's signal to keep the concept flag untouched (context-less reads are unchanged by A-54).
 */
export async function requestRxOverrides(
  db: RegistrationReader,
  conceptIds: readonly string[],
  at: Date = new Date(),
): Promise<Map<string, boolean> | null> {
  const ctx = currentMarketContext();
  if (!ctx) return null;
  return rxOverridesByConcept(db, ctx.market_id, conceptIds, at);
}
