import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';

export const CATALOGUE_KINDS = ['medicine', 'lab_test', 'radiology_service', 'nursing_service', 'specialty'] as const;
export type CatalogueKind = (typeof CATALOGUE_KINDS)[number];

/**
 * A GLOBAL concept (a medicine, a lab test, a specialty...) registered in ONE market (blueprint section 6): the concept row keeps what is true
 * everywhere (names, ingredient, parameters), this row says "this market offers it" plus the local code and status.
 * Selling prices stay on the provider offering; the regulator REFERENCE price (SFDA for SA, EDA for EG) lives here
 * per market with its currency/source, because one concept has a different official price in each market.
 * Rows are never deleted; a market withdrawing a concept sets `status: 'retired'`.
 */
@Schema({ collection: 'catalogue_registrations', timestamps: true })
export class CatalogueRegistration {
  @Prop({ type: String, required: true, enum: CATALOGUE_KINDS }) kind: CatalogueKind;
  @Prop({ required: true }) concept_id: string;
  @Prop({ required: true }) market_id: string;
  /** The market's own code (regulator registration number, local test code), if it has one. */
  @Prop({ type: String, default: null }) local_code: string | null;
  /**
   * FP-A-54 (medicines only): this market's OWN prescription classification of the concept, when it differs from the concept's
   * global `requires_prescription` flag. null (the default, and every pre-A-54 row) = no override: the concept flag governs.
   * A boolean = this market's regulator classifies it so, and the medicine-selling reads honour it for this market only.
   * Rows are written only from a market's verified classification source — never inferred from another market's data.
   */
  @Prop({ type: Boolean, default: null }) requires_prescription: boolean | null;
  /** Regulator registration number in this market (EDA registration for EG medicines), if issued. */
  @Prop({ type: String, default: null }) registration_number: string | null;
  /** Official reference price in this market (EDA price for EG), major units; null until sourced — never copied from another market. */
  @Prop({ type: Number, default: null }) reference_price: number | null;
  @Prop({ type: String, default: null }) reference_price_currency: string | null;
  @Prop({ type: String, default: null }) reference_price_source: string | null;
  @Prop({ type: Date, default: null }) reference_price_updated_at: Date | null;
  @Prop({ type: String, required: true, enum: ['active', 'retired'], default: 'active' }) status: 'active' | 'retired';
  @Prop({ required: true }) effective_from: Date;
  @Prop({ type: String, default: null }) created_by: string | null;
}
export type CatalogueRegistrationDocument = CatalogueRegistration & Document;
export const CatalogueRegistrationSchema = SchemaFactory.createForClass(CatalogueRegistration);
CatalogueRegistrationSchema.index({ kind: 1, concept_id: 1, market_id: 1 }, { unique: true });
CatalogueRegistrationSchema.index({ market_id: 1, kind: 1, status: 1 });
