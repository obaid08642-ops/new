/**
 * Owner model (2026-12-11): insurance on a provider profile is DISPLAY ONLY.
 * The profile shows the insurers and plan families (classes) the provider
 * says they contract with, so a patient can choose a doctor who accepts
 * their insurance. There is no insurer integration behind the display, the
 * platform is neither insurer nor provider, and showing an insurer never
 * guarantees that a given visit, service or claim will be covered — that
 * decision is the insurer's, under the patient's own policy.
 *
 * Every public surface that lists accepted insurance carries this shape so
 * the disclaimer travels with the data (`display_only` /
 * `coverage_guaranteed: false` / `disclaimer_key` for the clients' i18n),
 * instead of each screen inventing — or forgetting — its own wording.
 */

export interface InsurerName {
  name_ar: string | null;
  name_en: string | null;
}

export interface InsuranceContractDisplay {
  company_id: string;
  /** Catalogue names for company_id when resolved (see resolveInsurerNames); absent when unresolved. */
  name_ar?: string | null;
  name_en?: string | null;
  /** Plan families / classes the provider contracts for with this insurer. */
  classes: string[];
}

export interface InsuranceDisplay {
  display_only: true;
  coverage_guaranteed: false;
  disclaimer_key: 'insuranceDisplayOnly';
  /** Insurer ids/names as stored on the profile (the provider's own list). */
  accepted_insurance: string[];
  /** Active insurer + plan-family contracts only; inactive ones never show. */
  insurance_contracts: InsuranceContractDisplay[];
  /** Resolved catalogue names by stored key, for flat accepted_insurance entries; absent when nothing resolved. */
  insurer_names?: Record<string, InsurerName>;
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/** The display-only insurance block for a provider/facility profile row. */
export function insuranceDisplayOf(
  profile: Record<string, unknown> | null | undefined,
  names?: Map<string, InsurerName>,
): InsuranceDisplay {
  const accepted = Array.isArray(profile?.accepted_insurance)
    ? [...new Set((profile.accepted_insurance as unknown[]).map(str).filter(Boolean))].slice(0, 60)
    : [];
  const contracts: InsuranceContractDisplay[] = [];
  const seen = new Set<string>();
  if (Array.isArray(profile?.insurance_class_contracts)) {
    for (const raw of profile.insurance_class_contracts as Array<Record<string, unknown>>) {
      if (!raw || typeof raw !== 'object' || raw.active === false) continue;
      const companyId = str(raw.company_id) || str(raw.company) || str(raw.insurer_id);
      if (!companyId || seen.has(companyId)) continue;
      seen.add(companyId);
      const classes = Array.isArray(raw.classes)
        ? [...new Set((raw.classes as unknown[]).map(str).filter(Boolean))].slice(0, 20)
        : [];
      const name = names?.get(companyId);
      contracts.push(name ? { company_id: companyId, name_ar: name.name_ar, name_en: name.name_en, classes } : { company_id: companyId, classes });
      if (contracts.length >= 60) break;
    }
  }
  // A contracted insurer is by definition accepted; keep the flat list a
  // superset so older clients that only read accepted_insurance stay true.
  for (const c of contracts) {
    if (!accepted.includes(c.company_id) && accepted.length < 60) accepted.push(c.company_id);
  }
  const block: InsuranceDisplay = {
    display_only: true,
    coverage_guaranteed: false,
    disclaimer_key: 'insuranceDisplayOnly',
    accepted_insurance: accepted,
    insurance_contracts: contracts,
  };
  if (names?.size) {
    const insurerNames: Record<string, InsurerName> = {};
    for (const key of accepted) {
      const name = names.get(key);
      if (name) insurerNames[key] = name;
    }
    if (Object.keys(insurerNames).length) block.insurer_names = insurerNames;
  }
  return block;
}

/** Every stored insurer key a display block carries (flat list + contracts). */
export function insurerKeysOf(block: InsuranceDisplay | null | undefined): string[] {
  if (!block) return [];
  return [...new Set([
    ...(Array.isArray(block.accepted_insurance) ? block.accepted_insurance : []),
    ...(Array.isArray(block.insurance_contracts) ? block.insurance_contracts.map((c) => c?.company_id) : []),
  ].map(str).filter(Boolean))];
}

/**
 * Resolve stored insurer keys to catalogue names. A stored key is whatever
 * the provider's profile holds — a catalogue id, a code slug ('bupa'), or a
 * name — so all three match, as in insuranceCompanyFilter. An exact id match
 * wins outright (ids are unique across markets). A code/name match that
 * yields more than one distinct name pair (e.g. the same code seeded in two
 * markets for different companies) is ambiguous and stays unresolved: the
 * client then falls back to the stored key rather than showing another
 * market's insurer name. Name lookup only — a deactivated catalogue row
 * still names the insurer the provider displays; whether it displays at all
 * is the contract's active flag, decided above.
 */
export function resolveInsurerNames(
  keys: string[],
  catalogue: Array<Record<string, unknown>>,
): Map<string, InsurerName> {
  const out = new Map<string, InsurerName>();
  const rows = (Array.isArray(catalogue) ? catalogue : []).filter((r) => r && typeof r === 'object');
  const nameOf = (r: Record<string, unknown>): InsurerName => ({
    name_ar: str(r.name_ar) || null,
    name_en: str(r.name_en) || str(r.name) || null,
  });
  for (const rawKey of keys) {
    const key = str(rawKey);
    if (!key || out.has(key)) continue;
    const byId = rows.filter((r) => str(r.id) === key);
    const matched = byId.length
      ? byId
      : rows.filter((r) => str(r.code).toLowerCase() === key.toLowerCase() || str(r.name_ar) === key || str(r.name_en) === key);
    const distinct = new Map<string, InsurerName>();
    for (const r of matched) {
      const name = nameOf(r);
      if (name.name_ar || name.name_en) distinct.set(`${name.name_ar ?? ''}|${name.name_en ?? ''}`, name);
    }
    if (distinct.size === 1) out.set(key, [...distinct.values()][0]);
  }
  return out;
}

/** A copy of the block with resolved names attached; unchanged when nothing resolved. */
export function withInsurerNames(block: InsuranceDisplay, names: Map<string, InsurerName>): InsuranceDisplay {
  if (!block || !names?.size) return block;
  const insurerNames: Record<string, InsurerName> = { ...(block.insurer_names ?? {}) };
  for (const key of insurerKeysOf(block)) {
    const name = names.get(key);
    if (name) insurerNames[key] = name;
  }
  if (!Object.keys(insurerNames).length) return block;
  return {
    ...block,
    insurance_contracts: (block.insurance_contracts ?? []).map((c) => {
      const name = names.get(c.company_id);
      return name ? { ...c, name_ar: name.name_ar, name_en: name.name_en } : c;
    }),
    insurer_names: insurerNames,
  };
}

/**
 * Mongo fragment matching providers who DISPLAY this insurer (and, when a
 * plan family is given, that class). Display matching only — it never
 * asserts eligibility or coverage for any patient or service.
 */
export function insuranceDisplayFilter(insurance?: string, insuranceClass?: string): Record<string, unknown> | null {
  const company = str(insurance);
  if (!company) return null;
  const cls = str(insuranceClass);
  if (cls) {
    return {
      insurance_class_contracts: {
        $elemMatch: { company_id: company, classes: cls, active: { $ne: false } },
      },
    };
  }
  return {
    $or: [
      { accepted_insurance: company },
      { insurance_class_contracts: { $elemMatch: { company_id: company, active: { $ne: false } } } },
    ],
  };
}
