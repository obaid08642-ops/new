/**
 * Display-only insurance block the backend attaches to public doctor /
 * facility DTOs (`insurance_display`, common/insurance-display.ts, #3034):
 * insurers + plan families the provider contracts with, shown to help the
 * patient choose. It never guarantees coverage — the screen that lists
 * insurers must carry the disclaimer (`consult.doc.insuranceDisplayOnly`)
 * whenever this returns a non-empty list.
 *
 * The stored insurer key is an id, a code slug, or a name; the backend
 * resolves it to catalogue names (`name_ar`/`name_en` on contracts,
 * `insurer_names` for the flat list) so the patient reads «بوبا العربية» /
 * "Bupa Arabia", never the raw key. An unresolved readable key (a slug or a
 * name the catalogue does not know) still shows as stored; an unresolved
 * opaque id (uuid / ObjectId) is dropped rather than drawn as gibberish —
 * the disclaimer still shows whenever insurance is claimed.
 */
export interface InsuranceDisplayBlock {
  display_only?: boolean;
  coverage_guaranteed?: boolean;
  disclaimer_key?: string;
  accepted_insurance?: unknown[];
  insurance_contracts?: Array<{ company_id?: unknown; name_ar?: unknown; name_en?: unknown; classes?: unknown[] }>;
  insurer_names?: Record<string, { name_ar?: unknown; name_en?: unknown } | null | undefined>;
}

export interface InsuranceDisplayRow {
  /** Stable row identity: the stored insurer key. */
  key: string;
  /** Name to draw: catalogue name in the reader's language when resolved. */
  company: string;
  classes: string[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

const OPAQUE_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$|^[0-9a-f]{24}$/i;

/** Arabic readers get name_ar; every other locale name_en first (as facility names do), each falling back to the other. */
function displayName(
  key: string,
  nameAr: unknown,
  nameEn: unknown,
  locale: string | undefined,
): string {
  const ar = str(nameAr);
  const en = str(nameEn);
  const resolved = locale?.toLowerCase().startsWith('ar') ? ar || en : en || ar;
  if (resolved) return resolved;
  return OPAQUE_ID.test(key) ? '' : key;
}

/**
 * Rows to draw: active contracts first (company + its plan families), then
 * any flat accepted insurer not already listed. Malformed entries are
 * dropped, duplicates collapse (by stored key and by drawn name, so the
 * same insurer stored once by id and once by code draws once), and an
 * absent/empty block yields [] so the screen draws nothing (no invented
 * insurers, no orphan disclaimer).
 */
export function insuranceDisplayRows(block: unknown, locale?: string): InsuranceDisplayRow[] {
  if (!block || typeof block !== 'object') return [];
  const b = block as InsuranceDisplayBlock;
  const rows: InsuranceDisplayRow[] = [];
  const seenKeys = new Set<string>();
  const seenNames = new Set<string>();
  const push = (key: string, company: string, classes: string[]): boolean => {
    if (!company || seenKeys.has(key) || seenNames.has(company.toLowerCase())) return false;
    seenKeys.add(key);
    seenNames.add(company.toLowerCase());
    rows.push({ key, company, classes });
    return rows.length >= 60;
  };
  if (Array.isArray(b.insurance_contracts)) {
    for (const raw of b.insurance_contracts) {
      if (!raw || typeof raw !== 'object') continue;
      const key = str(raw.company_id);
      if (!key) continue;
      const classes = Array.isArray(raw.classes)
        ? [...new Set(raw.classes.map(str).filter(Boolean))].slice(0, 20)
        : [];
      if (push(key, displayName(key, raw.name_ar, raw.name_en, locale), classes)) return rows;
    }
  }
  if (Array.isArray(b.accepted_insurance)) {
    for (const raw of b.accepted_insurance) {
      const key = str(raw);
      if (!key) continue;
      const name = b.insurer_names?.[key];
      if (push(key, displayName(key, name?.name_ar, name?.name_en, locale), [])) break;
    }
  }
  return rows;
}
