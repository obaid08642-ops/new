import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { RETIRED_USER_ROLES, UserRole } from '../common/enums';
import { v4 as uuid } from 'uuid';

@Schema({ timestamps: true, collection: 'users' })
export class User {
  // Written by the services but previously undeclared: strict mode silently dropped these (tools/audit/schemadrift.js).
  @Prop({ type: [String], default: undefined }) tour_progress?: string[];
  @Prop({ default: () => uuid(), index: true }) id: string; // indexed: JwtAuthGuard reads token_version by id on every request (F09)
  @Prop() full_name: string;
  @Prop({ unique: true, sparse: true }) phone: string;
  @Prop({ unique: true, sparse: true }) email?: string;
  // Sign-in with X / Snapchat: the provider's stable account id (neither gives a verified email we can trust as identity).
  @Prop({ unique: true, sparse: true }) social_x_id?: string;
  @Prop({ unique: true, sparse: true }) social_snapchat_id?: string;
  @Prop() password_hash?: string;
  @Prop({ type: String, enum: [...Object.values(UserRole), ...RETIRED_USER_ROLES], default: UserRole.PATIENT }) role: UserRole;
  @Prop({ default: true }) active: boolean;
  /** Restricted identity allowed to complete onboarding but not provider operations. */
  @Prop({ default: false, index: true }) onboarding_only?: boolean;
  @Prop({ default: false }) is_guest: boolean;
  @Prop() last_active_at?: Date; // 21.8: a guest's latest use (refresh), so inactivity is measured from use, not from creation
  @Prop() deleted_at?: Date;
  /** PDPL erasure audit: why and when the account was anonymised (10.1). */
  @Prop() deletion_reason?: string;
  /** Restricted identity; declared so PDPL erasure can $unset it (10.1 / schemadrift). */
  @Prop() national_id?: string;
  @Prop() medical_record_number?: string;
  @Prop() avatar?: string;
  @Prop() city?: string;
  @Prop() district?: string;
  @Prop({ type: { lat: Number, lng: Number }, _id: false }) location?: { lat: number; lng: number };
  @Prop({ default: 'ar' }) preferred_lang: string;
  /**
   * EG-4/EG-8: the account's market (ISO2 market id, e.g. 'SA'/'EG'), stamped at
   * creation from the EG-1 resolution (account-market-stamp.ts), re-stamped when
   * the signed-in user picks a country (PUT /config/market/choice), and read server-side
   * by AccountMarketGuard as the resolver's `account` candidate
   * (choice > account > trusted IP > Egypt default). NO default on purpose: legacy
   * accounts stay `undefined` and fall through to IP/default exactly as before;
   * inventing 'SA' here would pin every existing account against the Egypt default.
   */
  @Prop() market_id?: string;
  /** Immutable registration-consent evidence; policy id and version are contract fields.
   *  `accepted` is declared in BOTH the @Prop type and the TS type on purpose: Mongoose
   *  casts from the decorator, so a TS-only field is silently stripped on write and a
   *  refusal ends up stored identically to an acceptance. No default, so consents
   *  written before this field existed stay `undefined` rather than claiming a decision. */
  @Prop({ type: [{ policy_id: String, version: String, accepted_at: Date, accepted: Boolean }], _id: false, default: [] })
  legal_consents?: { policy_id: string; version: string; accepted_at: Date; accepted: boolean }[];
  /**
   * P17-17.6: banner-grade purpose choices (analytics/marketing). No default:
   * rows written before this field existed stay `undefined` (legacy allow —
   * ingestion keeps flowing until the user makes an explicit choice).
   */
  // B2 (2026-12-13): health-data processing and cross-border transfer are
  // SEPARATE purposes from analytics/marketing — each is its own explicit
  // choice, never bundled into terms/privacy acceptance or each other.
  @Prop({ type: { analytics: Boolean, marketing: Boolean, health_processing: Boolean, cross_border_transfer: Boolean, updated_at: Date }, _id: false, required: false })
  consent_choices?: { analytics?: boolean; marketing?: boolean; health_processing?: boolean; cross_border_transfer?: boolean; updated_at?: Date };
  /** Opaque patient-facing identifier; never expose Mongo or account ids to clients. */
  @Prop({ unique: true, sparse: true, index: true }) health_id?: string;
  @Prop({ default: [] }) device_tokens: string[]; // Native push tokens (FCM/APNs/Expo)
  @Prop() last_login_at?: Date;
  // --- staff / sub-user fields (hospital/clinic) ---
  @Prop({ type: String, ref: 'ProviderProfile', default: null, index: true })
  parent_provider_account_id?: string;
  @Prop({ type: String, ref: 'ProviderBranch', default: null, index: true })
  assigned_branch_id?: string;
  @Prop() department?: string;
  @Prop({ type: [String], default: [] }) permissions?: string[];
  @Prop({ type: Object }) schedule?: any;
  @Prop({ default: false }) suspended?: boolean;
  /** Set when a facility ends the membership (soft removal): the user, their history and the audit trail stay. */
  @Prop() removed_from_facility_at?: Date;
  @Prop({ default: false }) verified?: boolean;
  /**
   * Session version for instant revocation (F09). The JWT carries `tv`; the
   * guard rejects tokens whose tv differs from this value. Bumped on ban,
   * suspend, password change and role change — old tokens 401 immediately.
   */
  @Prop({ default: 0, index: true }) token_version: number;
  // Doctor-specific (when role=DOCTOR under a hospital/clinic)
  @Prop() specialty?: string;
  @Prop() degree?: string;
  @Prop() years_experience?: number;
  @Prop() license_number?: string;
  @Prop({ default: 0 }) consultation_fee?: number;
}
export type UserDocument = User & Document;
export const UserSchema = SchemaFactory.createForClass(User);
