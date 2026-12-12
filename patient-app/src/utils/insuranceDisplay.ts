/**
 * Display-only insurance block the backend attaches to public doctor /
 * facility DTOs (`insurance_display`, common/insurance-display.ts, #3034):
 * insurers + plan families the provider contracts with, shown to help the
 * patient choose. It never guarantees coverage — the screen that lists
 * insurers must carry the disclaimer (`consult.doc.insuranceDisplayOnly`)
 * whenever this returns a non-empty list.
 */
export interface InsuranceDisplayBlock {
  display_only?: boolean;
  coverage_guaranteed?: boolean;
  disclaimer_key?: string;
  accepted_insurance?: unknown[];
  insurance_contracts?: Array<{ company_id?: unknown; classes?: unknown[] }>;
}

export interface InsuranceDisplayRow {
  company: string;
  classes: string[];
}

const str = (v: unknown): string => (typeof v === 'string' ? v.trim() : '');

/**
 * Rows to draw: active contracts first (company + its plan families), then
 * any flat accepted insurer not already listed. Malformed entries are
 * dropped, duplicates collapse, and an absent/empty block yields [] so the
 * screen draws nothing (no invented insurers, no orphan disclaimer).
 */
export function insuranceDisplayRows(block: unknown): InsuranceDisplayRow[] {
  if (!block || typeof block !== 'object') return [];
  const b = block as InsuranceDisplayBlock;
  const rows: InsuranceDisplayRow[] = [];
  const seen = new Set<string>();
  if (Array.isArray(b.insurance_contracts)) {
    for (const raw of b.insurance_contracts) {
      if (!raw || typeof raw !== 'object') continue;
      const company = str(raw.company_id);
      if (!company || seen.has(company)) continue;
      seen.add(company);
      const classes = Array.isArray(raw.classes)
        ? [...new Set(raw.classes.map(str).filter(Boolean))].slice(0, 20)
        : [];
      rows.push({ company, classes });
      if (rows.length >= 60) return rows;
    }
  }
  if (Array.isArray(b.accepted_insurance)) {
    for (const raw of b.accepted_insurance) {
      const company = str(raw);
      if (!company || seen.has(company)) continue;
      seen.add(company);
      rows.push({ company, classes: [] });
      if (rows.length >= 60) break;
    }
  }
  return rows;
}
