/**
 * Page-level JSON-LD builders that do not belong to the entity library in
 * `structured-data.ts`. Every builder here is live: the previous product /
 * physician / clinic / procedure builders were removed in the SEO Phase 6
 * pass — they had no callers, and the product one emitted a `@type` of
 * "MedicalDrug", which is not a schema.org type (the product page builds its
 * own Product + Drug blocks inline, from the catalogue's real fields).
 */
export function faqJsonLd(faqs: { q: string; a: string }[]) {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: faqs.map(f => ({ '@type': 'Question', name: f.q, acceptedAnswer: { '@type': 'Answer', text: f.a } })),
  };
}

/** HowTo from the catalogue's own steps; the title comes from the page's language. */
export function howToJsonLd(p: any, title: string) {
  const steps: string[] = Array.isArray(p.how_to_use) ? p.how_to_use : (p.how_to_use ? String(p.how_to_use).split('\n') : []);
  if (!steps.length) return null;
  return {
    '@context': 'https://schema.org',
    '@type': 'HowTo',
    name: title,
    step: steps.filter(Boolean).map((t: string) => ({ '@type': 'HowToStep', text: String(t).trim() })),
  };
}
