import { Injectable, BadRequestException, NotFoundException, UnprocessableEntityException } from '@nestjs/common';
import { escapeRegex } from '../../common/slug.util';
import { insuranceDisplayOf } from '../../common/insurance-display';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { randomBytes } from 'crypto';
import { CATALOG_COLLECTIONS } from '../catalogs/catalog-collections';
import { publicMedicineFilter } from '../medicines/public-medicine-filter';
import { readQuoteVatRate } from '../../common/quote';
import { platformVatOf } from '../../common/tax-registration';
import { DEFAULT_CURRENCY } from '../../common/market-defaults';
import { currentMarketContext } from '../markets/market-context';
import { applyCatalogueMarketScope, applyStampedMarketFilter, catalogueListGate, catalogueListMarketId, resolveCatalogueContextScopeFromDb, resolveCatalogueSelectorScopeFromDb, CATALOGUE_LAUNCH_MARKET } from '../markets/catalogue/catalogue-market-scope';

export interface ProductFeedQuery {
  page?: number;
  limit?: number;
  category?: string;
  search?: string;
  requires_prescription?: boolean;
  locale?: string;
  /** Explicit market selector (?market=EG): served markets only, else an empty feed. */
  market?: string;
}

export interface ServiceFeedQuery {
  service_type?: 'doctor' | 'facility' | 'all';
  specialty?: string;
  city?: string;
  insurance?: string;
  locale?: string;
  /** Explicit market selector (?market=EG): served markets only, else an empty feed. */
  market?: string;
}

export interface CheckoutSessionItem {
  type: 'medicine' | 'consultation';
  id: string;
  quantity?: number;
  slot?: string;
}

export interface CreateCheckoutSessionDto {
  items: CheckoutSessionItem[];
  patient_phone?: string;
  locale?: string;
  source_agent?: string;
}

@Injectable()
export class AiCommerceService {
  constructor(@InjectConnection() private readonly connection: Connection) {}

  /**
   * Generates real-time Schema.org Product feed for AI agents and commerce crawlers.
   */
  async getProductFeed(query: ProductFeedQuery) {
    const page = Math.max(1, Number(query.page) || 1);
    const limit = Math.min(50, Math.max(1, Number(query.limit) || 20));
    const skip = (page - 1) * limit;
    const locale = query.locale || 'ar';

    // Market selector (was unscoped: the Saudi catalogue answered every
    // market, priced in SAR on the launch origin): explicit ?market=, else
    // the request market; an unserved or unknown selector closes the feed
    // empty — never the launch catalogue. Same gate as the service feed.
    const gate = await catalogueListGate(this.connection as never, query.market);
    if (gate.state === 'closed') {
      return { feed_type: 'ai_product_catalog', spec_version: '1.0.0', total_items: 0, page, limit, total_pages: 0, items: [] };
    }
    const listMarket = catalogueListMarketId(gate);
    // Medicines are global concepts; what a market offers is the
    // registration layer. Scope the read to the list market's registered
    // medicines (empty non-launch set = offers nothing, never inherits the
    // Saudi catalogue; empty launch set = not configured, legacy unscoped
    // so correct-market rows never vanish).
    const scope = gate.state === 'market'
      ? await resolveCatalogueSelectorScopeFromDb(this.connection as never, 'medicine', listMarket)
      : await resolveCatalogueContextScopeFromDb(this.connection as never, 'medicine');

    // A public feed for AI agents: medically approved, public items only.
    const filter: Record<string, any> = applyCatalogueMarketScope({ ...publicMedicineFilter() }, scope);

    if (query.category) {
      filter.category = query.category;
    }
    if (query.requires_prescription !== undefined) {
      filter.requires_prescription = Boolean(query.requires_prescription);
    }
    if (query.search) {
      filter.$or = [
        { name_ar: { $regex: escapeRegex(String(query.search)), $options: 'i' } },
        { name_en: { $regex: escapeRegex(String(query.search)), $options: 'i' } },
        { slug: { $regex: escapeRegex(String(query.search)), $options: 'i' } },
      ];
    }

    const medCol = this.connection.collection(CATALOG_COLLECTIONS.medicines);
    const [total, items] = await Promise.all([
      medCol.countDocuments(filter),
      medCol.find(filter).skip(skip).limit(limit).toArray(),
    ]);

    const formattedProducts = items.map((item) => {
      const name = locale === 'en' ? (item.name_en || item.name_ar) : (item.name_ar || item.name_en);
      const slug = item.slug || item.id;
      const price = Number(item.price) || 0;

      return {
        '@context': 'https://schema.org',
        '@type': 'Product',
        name,
        description: locale === 'en' ? item.description_en : item.description_ar,
        sku: item.sku ? String(item.sku) : item.id,
        image: item.image || item.image_1 ? `https://api.nabd.plus/uploads/${item.image || item.image_1}` : undefined,
        activeIngredient: item.active_ingredient,
        isPrescriptionRequired: Boolean(item.requires_prescription),
        offers: {
          '@type': 'Offer',
          // The catalogue price is denominated in the launch market's
          // currency; it is only claimed there. Another market's feed never
          // relabels a SAR price as its own — no price claim until that
          // market has its own priced registrations.
          ...(listMarket === CATALOGUE_LAUNCH_MARKET ? { price, priceCurrency: DEFAULT_CURRENCY } : {}),
          availability: 'https://schema.org/InStock',
          priceValidUntil: new Date(Date.now() + 86400000 * 30).toISOString().split('T')[0],
          seller: {
            '@type': 'Pharmacy',
            name: 'Nabd Plus Pharmacy Network',
          },
        },
        // The launch origin is only advertised on the launch market's feed
        // (same rule as the service feed's doctor/facility urls).
        ...(listMarket === CATALOGUE_LAUNCH_MARKET ? { url: `https://nabd.plus/${locale}/p/${slug}` } : {}),
        deepLink: `nabdplus://p/${slug}`,
      };
    });

    return {
      feed_type: 'ai_product_catalog',
      spec_version: '1.0.0',
      total_items: total,
      page,
      limit,
      total_pages: Math.ceil(total / limit),
      items: formattedProducts,
    };
  }

  /**
   * Generates real-time Schema.org Service feed for doctors and facilities.
   */
  async getServiceFeed(query: ServiceFeedQuery) {
    const locale = query.locale || 'ar';
    const city = query.city || 'الرياض';
    // Market selector (was unscoped: Saudi doctors/facilities answered every
    // market): explicit ?market=, else the request market; an unserved or
    // unknown selector closes the feed empty — never the launch catalogue.
    const gate = await catalogueListGate(this.connection as never, query.market);
    if (gate.state === 'closed') {
      return { feed_type: 'ai_service_catalog', spec_version: '1.0.0', total_items: 0, city, items: [] };
    }
    const listMarket = catalogueListMarketId(gate);
    const ctx = currentMarketContext();
    // Price currency is only claimed when it is known: the launch market's
    // SAR, or the request context's currency when the selector names the
    // context market. A SAR price is never relabelled for another market.
    const priceCurrency = listMarket === CATALOGUE_LAUNCH_MARKET
      ? DEFAULT_CURRENCY
      : ctx && ctx.market_id === listMarket ? ctx.currency : null;

    const [docCol, facCol] = [
      this.connection.collection('provider_profiles'),
      this.connection.collection('facilities'),
    ];

    // Only providers the public pages show (entity-graph PUBLIC_DOCTOR / PUBLIC_FACILITY): an unreviewed,
    // suspended or hidden provider is never listed (13-web#6, issue 791).
    const docFilter: Record<string, any> = applyStampedMarketFilter({ type: 'doctor', status: 'active', public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } }, listMarket);
    if (query.specialty) docFilter.specialty = { $eq: String(query.specialty) };
    if (query.city) docFilter.city = { $regex: escapeRegex(String(query.city)), $options: 'i' };

    const facFilter: Record<string, any> = applyStampedMarketFilter({ is_active: true, public_eligibility: true, medical_review_status: 'approved', is_deleted: { $ne: true } }, listMarket);
    if (query.city) facFilter.city = { $regex: escapeRegex(String(query.city)), $options: 'i' };

    const [doctors, facilities] = await Promise.all([
      docCol.find(docFilter).limit(20).toArray(),
      facCol.find(facFilter).limit(20).toArray(),
    ]);

    const formattedServices: any[] = [];

    for (const doc of doctors) {
      const slug = doc.slug || doc.id;
      // The price and the insurers are the doctor's own; none is invented when the profile has none.
      const price = typeof doc.price_clinic === 'number' && doc.price_clinic > 0 ? doc.price_clinic : undefined;
      formattedServices.push({
        '@context': 'https://schema.org',
        '@type': 'MedicalBusiness',
        serviceType: 'Doctor Consultation',
        kind: 'doctor',
        id: doc.id,
        slug,
        name: locale === 'en' ? (doc.name_en || doc.name_ar) : (doc.name_ar || doc.name_en),
        specialty: doc.specialty,
        city: doc.city,
        ...(price !== undefined && priceCurrency ? { priceRange: `${price} ${priceCurrency}`, ...(priceCurrency === DEFAULT_CURRENCY ? { price_sar: price } : { price_amount: price, price_currency: priceCurrency }) } : {}),
        // Display-only insurance (owner 2026-12-11, A6/B13): bare insurer ids in an AI feed read
        // as a coverage promise, so the block travels with them — display_only,
        // coverage_guaranteed: false, plan families; the flat list is the block's own.
        ...(() => {
          const block = insuranceDisplayOf(doc);
          return { acceptedInsurance: block.accepted_insurance, insurance_display: block };
        })(),
        ...(listMarket === CATALOGUE_LAUNCH_MARKET ? { url: `https://nabd.plus/${locale}/doctor/${slug}` } : {}),
        deepLink: `nabdplus://doctor/${slug}`,
      });
    }

    for (const fac of facilities) {
      const slug = fac.slug || fac.id;
      formattedServices.push({
        '@context': 'https://schema.org',
        '@type': 'Hospital',
        serviceType: 'Healthcare Facility',
        kind: 'facility',
        id: fac.id,
        slug,
        name: locale === 'en' ? (fac.name_en || fac.name_ar) : (fac.name_ar || fac.name_en),
        facilityType: fac.type,
        city: fac.city,
        district: fac.district,
        ...(() => {
          const block = insuranceDisplayOf(fac);
          return { acceptedInsurance: block.accepted_insurance, insurance_display: block };
        })(),
        ...(listMarket === CATALOGUE_LAUNCH_MARKET ? { url: `https://nabd.plus/${locale}/facility/${slug}` } : {}),
        deepLink: `nabdplus://facility/${slug}`,
      });
    }

    return {
      feed_type: 'ai_service_catalog',
      spec_version: '1.0.0',
      total_items: formattedServices.length,
      city,
      items: formattedServices,
    };
  }

  /**
   * Creates a secure, time-limited AI Checkout Session token.
   * Enforces strict SFDA regulations (blocks checkout if Rx required without human doctor verification).
   */
  async createCheckoutSession(dto: CreateCheckoutSessionDto) {
    if (!dto.items || !dto.items.length) {
      throw new BadRequestException('Checkout session requires at least one item');
    }

    const locale = dto.locale || 'ar';
    let subtotal = 0;
    let hasPrescriptionItem = false;
    const validatedItems: any[] = [];

    const medCol = this.connection.collection(CATALOG_COLLECTIONS.medicines);
    const docCol = this.connection.collection('provider_profiles');

    // A-29 (D-8): every referenced medicine and doctor is read in ONE query per
    // collection before the loop — validation used to run a findOne per item.
    // The eligibility filters are the per-item reads' own, and the per-item
    // match keeps their branch order (id, then slug, then sku), so the row an
    // item resolves to — and the item that 404s — is unchanged.
    const medIds = [...new Set(dto.items.filter((i: any) => i.type === 'medicine').map((i: any) => i.id))];
    const docIds = [...new Set(dto.items.filter((i: any) => i.type === 'consultation').map((i: any) => i.id))];
    const meds: any[] = medIds.length
      ? await medCol.find({
          $or: [{ id: { $in: medIds } }, { slug: { $in: medIds } }, { sku: { $in: medIds.map((x: any) => Number(x) || -1) } }],
          is_deleted: { $ne: true },
          public_eligibility: true,
          medical_review_status: 'approved',
        }).toArray()
      : [];
    const doctors: any[] = docIds.length
      ? await docCol.find({
          $or: [{ id: { $in: docIds } }, { slug: { $in: docIds } }],
          type: 'doctor',
          status: 'active',
          public_eligibility: true,
          medical_review_status: 'approved',
        }).toArray()
      : [];
    const medFor = (id: string) =>
      meds.find((m: any) => m.id === id) || meds.find((m: any) => m.slug === id) || meds.find((m: any) => m.sku === (Number(id) || -1));
    const docFor = (id: string) =>
      doctors.find((d: any) => d.id === id) || doctors.find((d: any) => d.slug === id);

    for (const item of dto.items) {
      if (item.type === 'medicine') {
        // item.id is DTO-validated as a string; the batched read above pins the
        // same branches, so query operators can never be injected into the filter.
        // Only public, medically reviewed medicines can be sold here.
        const med = medFor(item.id);
        if (!med) throw new NotFoundException(`Medicine '${item.id}' not found`);

        // F-3b: clamp both ways — the DTO caps quantity at 100, and the service
        // enforces the same bound for any caller that bypasses DTO validation.
        const qty = Math.min(100, Math.max(1, Number(item.quantity) || 1));
        // The record's own price; never an invented default.
        const unitPrice = Number(med.price);
        if (!Number.isFinite(unitPrice) || unitPrice <= 0) throw new UnprocessableEntityException(`price_unavailable: medicine '${item.id}'`);
        const lineTotal = Number((unitPrice * qty).toFixed(2));
        subtotal += lineTotal;

        if (med.requires_prescription) {
          hasPrescriptionItem = true;
        }

        validatedItems.push({
          type: 'medicine',
          id: med.id,
          sku: med.sku,
          name: locale === 'en' ? (med.name_en || med.name_ar) : (med.name_ar || med.name_en),
          unit_price: unitPrice,
          quantity: qty,
          line_total: lineTotal,
          requires_prescription: Boolean(med.requires_prescription),
        });
      } else if (item.type === 'consultation') {
        const doc = docFor(item.id);
        if (!doc) throw new NotFoundException(`Doctor '${item.id}' not found`);

        // The doctor's own clinic consultation price; never a flat default.
        const fee = Number(doc.price_clinic);
        if (!Number.isFinite(fee) || fee <= 0) throw new UnprocessableEntityException(`price_unavailable: doctor '${item.id}'`);
        subtotal += fee;

        validatedItems.push({
          type: 'consultation',
          id: doc.id,
          name: locale === 'en' ? (doc.name_en || doc.name_ar) : (doc.name_ar || doc.name_en),
          specialty: doc.specialty,
          unit_price: fee,
          quantity: 1,
          line_total: fee,
          slot: item.slot || 'Next Available',
        });
      }
    }

    const subtotalFormatted = Number(subtotal.toFixed(2));
    // VAT model A (owner, 2026-11-01): the price of the items carries no platform VAT; only a delivery-fee line would (`platformVatOf`),
    // and it is inside the price, not added on top. null rate = the platform has no VAT number: no VAT at all.
    const vatRate = await readQuoteVatRate(this.connection).catch(() => null);
    const vatAmount = vatRate === null ? 0 : platformVatOf(validatedItems.map((i: any) => ({ key: i.type, amount: i.line_total })), vatRate, subtotalFormatted);
    const totalSar = subtotalFormatted;

    const sessionId = `ai_chk_${randomBytes(16).toString('hex')}`;
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000); // 30 minutes validity

    const sessionRecord = {
      session_id: sessionId,
      source_agent: dto.source_agent || 'external_ai_agent',
      patient_phone: dto.patient_phone || null,
      items: validatedItems,
      pricing: {
        currency: DEFAULT_CURRENCY,
        subtotal: subtotalFormatted,
        vat_amount: vatAmount,
        vat_rate: vatRate,
        tax_registered: vatRate !== null,
        total_sar: totalSar,
      },
      requires_prescription: hasPrescriptionItem,
      status: 'pending_patient_approval',
      expires_at: expiresAt,
      createdAt: new Date(),
    };

    const sessionCol = this.connection.collection('ai_checkout_sessions');
    await sessionCol.insertOne(sessionRecord);

    return {
      session_id: sessionId,
      status: 'pending_patient_approval',
      expires_at: expiresAt.toISOString(),
      requires_prescription: hasPrescriptionItem,
      prescription_notice: hasPrescriptionItem
        ? 'One or more items require an SFDA-verified prescription. The patient must upload a valid prescription before order dispatch.'
        : null,
      pricing: {
        currency: DEFAULT_CURRENCY,
        subtotal: subtotalFormatted,
        vat_amount: vatAmount,
        vat_rate: vatRate,
        tax_registered: vatRate !== null,
        total_sar: totalSar,
      },
      items_count: validatedItems.length,
      items: validatedItems,
      // SEC-6 (DS-02): no checkout_url/deep_link — those targets never existed. The controller
      // tombstones this flow with 410 until a redeem surface is built.
      checkout_url: null,
      deep_link: null,
      governance: {
        human_approval_required: true,
        prescription_enforcement: 'strict_sfda_compliant',
      },
    };
  }
}
