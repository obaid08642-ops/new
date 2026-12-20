import { parseDisabled } from './moduleSwitches';
import { visibleResults, type SearchResult } from './searchResults';

/**
 * Global search follows the module switches: GET /search is not module-governed on the backend, so its
 * grouped answer can carry rows of a switched-off module. Those rows are not drawn — the tap would land
 * on the route gate's "service unavailable" overlay (same class as the health hub / header menu gates).
 */

const row = (type: string, id = '1'): SearchResult => ({ id, type, name: `${type}-${id}` });
const ALL: SearchResult[] = [
  row('دواء'),
  row('دكتور'),
  row('تخصص', 'dentistry'),
  row('تحليل'),
  row('أشعة'),
  row('تمريض'),
  row('مقال'),
];
const types = (rows: SearchResult[]) => rows.map((r) => r.type);

describe('visibleResults', () => {
  it('keeps every row when no module is switched off', () => {
    expect(visibleResults(ALL, parseDisabled(null))).toBe(ALL);
    expect(types(visibleResults(ALL, parseDisabled({ modules: { pharmacy: true } })))).toEqual(types(ALL));
  });

  it('drops the rows of each switched-off module and keeps the rest', () => {
    expect(types(visibleResults(ALL, parseDisabled({ modules: { pharmacy: false } })))).not.toContain('دواء');
    // a specialty opens /search?view=doctors, which the consultations switch governs
    const noConsult = types(visibleResults(ALL, parseDisabled({ modules: { consultations: false } })));
    expect(noConsult).not.toContain('دكتور');
    expect(noConsult).not.toContain('تخصص');
    const noLabs = types(visibleResults(ALL, parseDisabled({ modules: { labs_radiology: false } })));
    expect(noLabs).not.toContain('تحليل');
    expect(noLabs).not.toContain('أشعة');
    expect(types(visibleResults(ALL, parseDisabled({ modules: { nursing: false } })))).not.toContain('تمريض');
    expect(types(visibleResults(ALL, parseDisabled({ modules: { articles: false } })))).not.toContain('مقال');
  });

  it('with several modules off only the still-on rows remain, in the API order', () => {
    const off = parseDisabled({ modules: { pharmacy: false, consultations: false, labs_radiology: false, articles: false } });
    expect(types(visibleResults(ALL, off))).toEqual(['تمريض']);
  });

  it('keeps a row that opens nowhere, as before', () => {
    const odd = [row('غير معروف')];
    expect(visibleResults(odd, parseDisabled({ modules: { pharmacy: false } }))).toEqual(odd);
  });
});
