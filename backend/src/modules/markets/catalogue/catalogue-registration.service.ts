import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { CatalogueKind, CatalogueRegistration, CatalogueRegistrationDocument } from './catalogue-registration.schema';

export interface RegistrationView { kind: CatalogueKind; concept_id: string; market_id: string; local_code: string | null; /** FP-A-54: absent/null = no Rx override (rows predating A-54 carry none). */ requires_prescription?: boolean | null; status: 'active' | 'retired'; effective_from: Date }

/** Pure: is the concept offered in the market at `at`? A retired row or one not yet effective says no; no row says no (never a Saudi default). */
export function isOffered(rows: readonly RegistrationView[], kind: CatalogueKind, conceptId: string, market: string, at: Date = new Date()): boolean {
  return rows.some((r) => r.kind === kind && r.concept_id === conceptId && r.market_id === market && r.status === 'active' && r.effective_from.getTime() <= at.getTime());
}

@Injectable()
export class CatalogueRegistrationService {
  constructor(@InjectModel(CatalogueRegistration.name) private readonly regs: Model<CatalogueRegistrationDocument>) {}

  /** Concept ids a market offers for one kind (what a market-scoped catalogue read filters by). */
  async offeredConceptIds(kind: CatalogueKind, market: string, at: Date = new Date()): Promise<string[]> {
    const rows = await this.regs.find({ kind, market_id: market, status: 'active', effective_from: { $lte: at } }, { concept_id: 1 }).lean<Array<{ concept_id: string }>>();
    return rows.map((r) => r.concept_id);
  }

  async register(kind: CatalogueKind, conceptId: string, market: string, opts: { local_code?: string | null; requires_prescription?: boolean | null; effective_from?: Date; created_by?: string } = {}): Promise<void> {
    await this.regs.updateOne(
      { kind, concept_id: conceptId, market_id: market },
      { $set: { status: 'active', ...(opts.local_code !== undefined ? { local_code: opts.local_code } : {}), ...(opts.requires_prescription !== undefined ? { requires_prescription: opts.requires_prescription } : {}) }, $setOnInsert: { effective_from: opts.effective_from ?? new Date(), created_by: opts.created_by ?? null } },
      { upsert: true },
    );
  }

  /**
   * FP-A-54: the Rx overrides one market holds for the given medicine concepts (concept_id → this market's
   * classification). Only active, already-effective rows with a boolean override answer; every other concept
   * is absent from the map and keeps its global flag (see catalogue-rx.ts for the resolution rule).
   */
  async rxOverrides(market: string, conceptIds: readonly string[], at: Date = new Date()): Promise<Map<string, boolean>> {
    const out = new Map<string, boolean>();
    const ids = [...new Set(conceptIds.map(String).filter(Boolean))];
    if (!market || !ids.length) return out;
    const rows = await this.regs.find(
      { kind: 'medicine', market_id: market, concept_id: { $in: ids }, status: 'active', effective_from: { $lte: at }, requires_prescription: { $type: 'bool' } },
      { concept_id: 1, requires_prescription: 1 },
    ).lean<Array<{ concept_id: string; requires_prescription: boolean }>>();
    for (const r of rows) out.set(String(r.concept_id), r.requires_prescription === true);
    return out;
  }

  async retire(kind: CatalogueKind, conceptId: string, market: string): Promise<boolean> {
    const r = await this.regs.updateOne({ kind, concept_id: conceptId, market_id: market }, { $set: { status: 'retired' } });
    return r.modifiedCount > 0;
  }
}
