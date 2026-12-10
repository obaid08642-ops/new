import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { Document } from 'mongoose';
import { v4 as uuid } from 'uuid';
import { buildSlug } from '../common/slug.util';

@Schema({ timestamps: true, collection: 'medicines' })
export class Medicine {
  // Written by the services but previously undeclared: strict mode silently dropped these (tools/audit/schemadrift.js).
  @Prop() deleted_at?: Date;
  @Prop() updated_by?: string;
  @Prop({ default: () => uuid() }) id: string;
  @Prop({ unique: true, sparse: true, index: true }) slug?: string;
  @Prop({ required: true, index: 'text' }) name_ar: string;
  // F8: an editor's change to a published item waits here until an approver publishes or discards it.
  @Prop({ type: Object, default: null }) pending_revision?: { changes: Record<string, unknown>; submitted_by: string; submitted_at: Date } | null;
  @Prop({ index: 'text' }) name_en?: string;
  @Prop({ index: 'text' }) active_ingredient?: string;
  @Prop() manufacturer?: string;
  @Prop({ default: 'medications', index: true }) category: string; // medications|skincare|...
  @Prop({ default: 0 }) price: number;
  @Prop() sfda_price?: number;
  @Prop() sfda_price_source?: string;
  @Prop() sfda_price_updated_at?: Date;
  @Prop() image?: string;
  @Prop() description_ar?: string;
  @Prop() description_en?: string;
  @Prop({ default: false }) requires_prescription: boolean;
  // Verification status (Rule: unverified entries are still operational)
  @Prop({ default: false }) verified: boolean; // admin approved
  // Public-discovery governance is deliberately separate from operational verification.
  // Existing records are fail-closed until an explicit reviewed publication decision.
  @Prop({ default: false, index: true }) public_eligibility: boolean;
  @Prop({ default: false, index: true }) indexing_eligibility: boolean;
  @Prop({ type: String, enum: ['pending', 'approved', 'rejected', 'suspended'], default: 'pending', index: true })
  medical_review_status: string;
  @Prop() last_reviewed?: Date;
  @Prop() provenance?: string;
  /** ur/hi/bn/tl translation maps; `tl` is the internal Filipino/Tagalog key. */
  @Prop({ type: Object, default: {} }) translations: Record<string, Record<string, unknown>>;
  @Prop({ default: 'master' }) source: string; // 'master' | 'patient' | 'doctor' | 'pharmacy'
  @Prop() created_by_user_id?: string;
  @Prop() created_by_role?: string;
  @Prop() approved_by?: string;
  @Prop() approved_at?: Date;
  @Prop() rejected_reason?: string;
  @Prop({ default: 0 }) usage_count: number; // how many times referenced
  @Prop() category_pos?: number; // place inside its top-level category (1 = best), set by the ranking job: the "All" list round-robins on it
  @Prop({ default: 0 }) orders_count: number; // delivered orders that contain this product ("Most ordered"); +1 per order, never per unit
  @Prop({ default: 0, index: true }) rank_score: number; // the ranking's composite score, copied here by ProductRankingService so every list can sort by it
  @Prop({ index: true }) barcode?: string; // EAN13 / UPC / GTIN
  // ============ MEDICAL INFO (production-ready medicine details) ============
  @Prop() dosage_ar?: string;
  @Prop() dosage_en?: string;
  @Prop({ default: [] }) warnings_ar: string[];
  @Prop({ default: [] }) warnings_en: string[];
  @Prop({ default: [] }) side_effects_ar: string[];
  @Prop({ default: [] }) side_effects_en: string[];
  @Prop({ default: [] }) interactions: string[]; // active ingredients that interact
  @Prop({ default: [] }) contraindications_ar: string[];
  @Prop({ default: [] }) contraindications_en: string[];
  @Prop() form?: string; // tablet | syrup | injection | cream
  @Prop() strength?: string; // 500mg, 5mg/5ml ...
  @Prop({ default: false }) cold_chain: boolean; // needs refrigeration
  @Prop({ default: false }) controlled: boolean; // narcotics
  // ============ ER-4: MEDICINE KNOWLEDGE BASE (multilingual, 20k+ products) ============
  @Prop({ index: 'text' }) generic_name?: string; // الاسم العلمي
  @Prop({ default: [] }) images: string[]; // multiple product images
  @Prop({ default: [] }) indications_ar: string[]; // دواعي الاستعمال
  @Prop({ default: [] }) indications_en: string[];
  @Prop() usage_instructions_ar?: string; // إرشادات الاستخدام
  @Prop() usage_instructions_en?: string;
  @Prop() pregnancy_info_ar?: string; // معلومات الحمل
  @Prop() pregnancy_info_en?: string;
  @Prop() breastfeeding_info_ar?: string; // الرضاعة
  @Prop() breastfeeding_info_en?: string;
  @Prop() storage_conditions_ar?: string; // شروط التخزين
  @Prop() storage_conditions_en?: string;
  @Prop({ default: [], index: true }) alternatives: string[]; // بدائل (medicine ids or names)
  @Prop({ default: [] }) related_product_ids: string[]; // منتجات مرتبطة
  @Prop({ index: true }) sub_category?: string; // فئة فرعية
  @Prop({ index: true }) sub_sub_category?: string; // فئة فرعية ثانية
  @Prop({ default: [] }) categories: string[]; // multi-category membership
  // ============ CATALOG COMPLETENESS (Phase 3/5 fields) ============
  @Prop() package_size?: string; // حجم العبوة — "30 قرص"، "100 مل"
  @Prop() old_price?: number; // السعر قبل الخصم — الخصم يُحسب ديناميكياً
  @Prop({ default: false, index: true }) online_exclusive?: boolean; // حصري أونلاين — استلام من الصيدلية فقط
  @Prop({ default: [] }) precautions_ar: string[]; // احتياطات الاستخدام
  @Prop({ default: [] }) precautions_en: string[];
  @Prop() more_info_ar?: string; // معلومات إضافية
  @Prop() more_info_en?: string;
  // Individual image slots (alongside images[] gallery) — R2 URLs
  @Prop() image_1?: string;
  @Prop() image_2?: string;
  @Prop() image_3?: string;
  @Prop() image_4?: string;
  @Prop() image_5?: string;
  @Prop() seo_description_ar?: string; // override meta description (auto-generated when absent)
  @Prop() seo_description_en?: string;
  // ============ INSURANCE ============
  @Prop({ default: [] }) covered_by_insurance: string[]; // insurance company ids
  // ============ GLOBAL AGGREGATES (denormalized for fast list rendering) ============
  @Prop({ default: 0 }) aggregate_stock: number; // total qty across pharmacies
  @Prop({ default: 0 }) pharmacies_count: number; // pharmacies with stock>0
  @Prop({ default: 'none', enum: ['none', 'availability_may_be_limited', 'admin_flagged_shortage', 'discontinued'], index: true })
  availability_status: string;
  @Prop() shortage_notes?: string;
  @Prop({ default: false, index: true }) is_deleted: boolean;
  @Prop({ default: 1 }) version: number;
  // ============ CATALOG v14 (canonical retail catalog identity) ============
  @Prop({ unique: true, sparse: true, index: true }) sku?: number; // canonical retail SKU (unique per product)
  @Prop({ index: true, sparse: true }) source_product_id?: number; // original productId in the source catalog export
  @Prop({ default: false, index: true }) available_online: boolean; // sold/shipped online
  @Prop() country_of_origin?: string;
  @Prop({ default: false }) translation_conflict: boolean; // source flagged a translation inconsistency
  @Prop() review_reason?: string;
  // ============ VARIANTS (owner decision D, issue 1556) ============
  // One product with a picker: records that differ only by lens power, colour or shade share a variant_group, set by
  // scripts/migrations/2026-10-catalogue-variant-groups.ts from the English name (variant-grouping.ts). Never deleted.
  @Prop({ index: true, sparse: true }) variant_group?: string;
  @Prop({ type: Object, default: undefined }) variant?: { kind: string; power?: number; colour?: string; shade?: string; position: number; source: string };
}
export type MedicineDocument = Medicine & Document;
export const MedicineSchema = SchemaFactory.createForClass(Medicine);

// Per-locale public URL slugs — every locale resolves its own slug without
// mixing languages. Sparse so pre-v14 documents (no localized slugs) are exempt.
for (const lang of ['ar', 'en', 'ur', 'hi', 'bn', 'tl']) {
  MedicineSchema.index({ [`translations.${lang}.slug`]: 1 }, { unique: true, sparse: true });
}

// Issue 1548: the public catalogue reads (`/c` listing and search, `/public/products/search`, product by id). Every one
// filters on the public flags and sorts, and without these Mongo fetched every public product and sorted them in memory
// (explain: SORT over ~19k documents for 48 rows). Equality first, then the sort keys of each order the page offers
// (popularity, price both ways, newest), so the first page is read in index order and stops at the limit.
const PUBLIC_KEYS = { public_eligibility: 1, medical_review_status: 1 } as const;
MedicineSchema.index({ ...PUBLIC_KEYS, usage_count: -1, rating: -1, _id: 1 }, { name: 'public_popularity' });
MedicineSchema.index({ ...PUBLIC_KEYS, price: 1, _id: 1 }, { name: 'public_price_asc' });
MedicineSchema.index({ ...PUBLIC_KEYS, price: -1, _id: 1 }, { name: 'public_price_desc' });
MedicineSchema.index({ ...PUBLIC_KEYS, createdAt: -1, _id: 1 }, { name: 'public_newest' });
// "Most ordered": delivered-order count first (orders.service adds 1 per delivered order), the id breaks ties. Expand-only.
MedicineSchema.index({ ...PUBLIC_KEYS, orders_count: -1, _id: 1 }, { name: 'public_most_ordered' });
// 2026-10-27, `GET /public/categories/:locale/items` took 1.1-1.8 s for ONE row. The public filter is `publicMedicineFilter()`: public_eligibility,
// medical_review_status AND `is_deleted: { $ne: true }`. The covering indexes below did not hold `is_deleted`, so Mongo fetched every one of the ~21k
// documents (about 20 KB each) to test it: explain (21k documents) examined 21000 documents with the old index and 0 with `is_deleted` in it, for the
// page and for the count. `is_deleted` therefore sits right after the two flags in every index that serves the public filter.
const PUBLIC_LIVE = { ...PUBLIC_KEYS, is_deleted: 1 } as const;
// 2026-11-16 (run 133, task 96r): `MedicinesService.filtered` (the pharmacy screens' price / newest / most-ordered orders) filters with the public gate INCLUDING `is_deleted: { $ne: true }` and sorts
// by the key plus `id`. The indexes `public_price_asc/desc`, `public_newest` and `public_most_ordered` above hold neither `is_deleted` nor `id` (they end in `_id`), so the planner scanned the whole index,
// FETCHED every one of the ~21k documents (~20 KB each) to test is_deleted and sorted them in memory: 108 slow queries in one minute, 9-11 s each, the daytime OOM kills.
// These hold the sort key, then `id`, and `is_deleted` LAST: the page is read in index order (is_deleted is tested on the index entry, so no document is fetched and no sort is needed) and the scan
// stops at the limit. (`is_deleted` must not come before the sort key: `$ne: true` is two ranges, which would need a merge sort.) The four old ones can be dropped once these are built.
const PUBLIC_SORTED_TAIL = { id: 1, is_deleted: 1 } as const;
MedicineSchema.index({ ...PUBLIC_KEYS, price: 1, ...PUBLIC_SORTED_TAIL }, { name: 'public_live_price_asc_v2' });
MedicineSchema.index({ ...PUBLIC_KEYS, price: -1, ...PUBLIC_SORTED_TAIL }, { name: 'public_live_price_desc_v2' });
MedicineSchema.index({ ...PUBLIC_KEYS, createdAt: -1, ...PUBLIC_SORTED_TAIL }, { name: 'public_live_newest_v2' });
MedicineSchema.index({ ...PUBLIC_KEYS, orders_count: -1, ...PUBLIC_SORTED_TAIL }, { name: 'public_live_most_ordered_v2' });
const POPULAR_FIELDS = { rank_score: -1, requires_prescription: 1, availability_status: 1, image_1: 1, image: 1, usage_count: -1, category_pos: 1, _id: 1 } as const;
// "All": the sort reads only these fields (popularPage in product-ranking.service.ts), the plain and the round-robin order alike (category_pos), so the
// database answers from the index and never loads a document to sort or to count.
MedicineSchema.index({ ...PUBLIC_LIVE, ...POPULAR_FIELDS }, { name: 'public_popular_covering_v2' });
// A category page, the category tree and the counts: the category (and sub-category) lead, in Arabic (the root) and in English. Other languages
// read the same shape from their translations and are served from the response cache (see seo-search.module.ts).
MedicineSchema.index({ ...PUBLIC_LIVE, category: 1, sub_category: 1, ...POPULAR_FIELDS }, { name: 'public_category_covering_v2' });
// The private list (GET /medicines, the app's) adds `verified: true` to the public gate (MedicinesService.buildQuery). The two indexes above do not hold `verified`, so that filter made the
// database load every document it matched (translations in six languages, ~20 KB each) before the sort. These two carry it right after the gate, so the same page is answered from the index.
MedicineSchema.index({ ...PUBLIC_LIVE, verified: 1, ...POPULAR_FIELDS }, { name: 'public_verified_popular_covering_v1' });
MedicineSchema.index({ ...PUBLIC_LIVE, verified: 1, category: 1, sub_category: 1, ...POPULAR_FIELDS }, { name: 'public_verified_category_covering_v1' });
// Run 113 (2026-11-10): the public filter lists (`GET /medicines/filters`) asked for the distinct manufacturers and forms of the whole public catalogue. No index held those fields, so each
// `distinct` loaded all ~21,000 documents (about 20 KB each, 6 to 8 s, several in parallel on a cache miss) into mongod, whose memory grew past its container limit. With the field in the
// index (after the same public flags) the answer comes from the index keys alone and no document is read.
MedicineSchema.index({ ...PUBLIC_LIVE, manufacturer: 1 }, { name: 'public_manufacturer_covering_v1' });
MedicineSchema.index({ ...PUBLIC_LIVE, form: 1 }, { name: 'public_form_covering_v1' });
// 2026-11-16 (run 131, task 96r): mongod was OOM-killed again and again; the slowest operations were all from the worker's ranking job (every 30 minutes: ProductRankingService.recomputeAll),
// which read every one of the ~21,000 documents (about 20 KB each, whole leaflets) three times: a COLLSCAN for the products created in the last days, a category scan + sort for
// refreshCategoryPositions, and the products with a score. These indexes hold exactly the fields those queries read, so each is answered from the index and no document is loaded.
export const RANKING_CATEGORY_POSITION_INDEX = { category: 1, category_pos: 1, availability_status: 1, image_1: 1, image: 1, usage_count: -1, requires_prescription: 1, rank_score: 1, _id: 1 } as const;
MedicineSchema.index(RANKING_CATEGORY_POSITION_INDEX, { name: 'ranking_category_positions_covering_v1' });
MedicineSchema.index({ source: 1, createdAt: -1 }, { name: 'ranking_recent_by_source_v1' });
MedicineSchema.index({ rank_score: 1, id: 1 }, { name: 'ranking_scored_ids_v1' });
// The hourly price sweep (price-alerts.service.ts sweep) lists the id and price of every public, non-prescription, non-controlled, active, not discontinued medicine: ~21,000 whole documents
// were loaded each hour. Every predicate and both fields are in this index (a `$ne` is tested on the index keys), and the query asks for `_id: 0`, so no document is read.
export const PRICE_SWEEP_INDEX = { public_eligibility: 1, medical_review_status: 1, is_deleted: 1, requires_prescription: 1, controlled: 1, active: 1, availability_status: 1, id: 1, price: 1 } as const;
MedicineSchema.index(PRICE_SWEEP_INDEX, { name: 'price_sweep_covering_v1' });
MedicineSchema.index({ ...PUBLIC_LIVE, 'translations.en.main_category': 1, 'translations.en.sub_category': 1, ...POPULAR_FIELDS }, { name: 'public_category_en_covering_v2' });
// 2026-11-16: the category tree (`buildCategoryTree`) of Urdu, Hindi, Bengali and Tagalog grouped by `translations.<lang>.main_category / sub_category`, which had no index: each cold build fetched all ~21k
// documents (~20 KB each). The group needs only the public gate and these two fields, so these small indexes cover it (explain: 0 documents; category-tree-explain.spec.ts).
for (const lang of ['ur', 'hi', 'bn', 'tl'] as const) {
  MedicineSchema.index({ ...PUBLIC_LIVE, [`translations.${lang}.main_category`]: 1, [`translations.${lang}.sub_category`]: 1 }, { name: `public_category_${lang}_tree_v1` });
}
// 2026-12-10 (visibility S1): the category tree also reports each category's Arabic canonical name
// (`ar_name`/`sub_ar_names`, the hreflang join key), grouping by the Arabic pair next to the
// locale pair. Without these, that group fetched all ~21k documents on every cold tree build.
// (The tree_v1 indexes above are covered by these and can be dropped once these are built.)
for (const lang of ['en', 'ur', 'hi', 'bn', 'tl'] as const) {
  MedicineSchema.index(
    { ...PUBLIC_LIVE, [`translations.${lang}.main_category`]: 1, [`translations.${lang}.sub_category`]: 1, category: 1, sub_category: 1 },
    { name: `public_category_${lang}_ar_pair_v1` },
  );
}
// The product id (a uuid string, not _id) is how the product page's related reads, the cart and orders find a product.
MedicineSchema.index({ id: 1 }, { name: 'id_1' });

MedicineSchema.pre('save', function (next) {
  if (this.isModified('name_ar') || this.isModified('name_en') || !this.slug) {
    const name = this.name_ar || this.name_en || 'item';
    this.slug = buildSlug(name, this.id);
  }
  next();
});
