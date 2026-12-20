import { describe, expect, it } from "vitest";
import { breadcrumbList, catalogueDataset, hospital, labTest, medicalClinic, medicalWebPage, offerRange, openingHoursSpecification, pharmacy, physician, service } from "./structured-data";

describe("structured-data builders (real data only)", () => {
  it("builds a MedicalWebPage with locale and canonical url", () => {
    const data = medicalWebPage({ title: "Doctors", locale: "en", path: "/consultations/doctors" });
    expect(data["@type"]).toBe("MedicalWebPage");
    expect(data.url).toBe("https://nabd.plus/en/consultations/doctors");
    expect(data.inLanguage).toBe("en");
  });
  it("builds a BreadcrumbList in order", () => {
    const data = breadcrumbList([
      { name: "Home", locale: "en", path: "" },
      { name: "Doctors", locale: "en", path: "/consultations/doctors" },
    ]);
    expect((data.itemListElement as Array<{ position: number }>).map((i) => i.position)).toEqual([1, 2]);
  });
  it("never fabricates price or availability", () => {
    const data = physician({ name: "Dr X", locale: "ar", path: "/consultations/doctors/dr-x" });
    expect(JSON.stringify(data)).not.toMatch(/price|availability|offer/i);
  });
  it("omits optional fields when absent", () => {
    const data = service({ name: "Lab", locale: "en", path: "/diagnostics/labs/lab-1" });
    expect(data.provider).toBeUndefined();
  });
  it("uses a valid MedicalSpecialty value for lab tests", () => {
    const data = labTest({ name: "CBC", locale: "en", path: "/diagnostics/labs/cbc", sampleType: "blood" });
    // schema.org/MedicalSpecialty has no "MedicalPathology" member; LaboratoryScience is the
    // enumeration value for chemical/hematological/microscopic diagnostic analyses.
    expect(data.relevantSpecialty).toBe("LaboratoryScience");
    const bare = labTest({ name: "CBC", locale: "en", path: "/diagnostics/labs/cbc" });
    expect(bare.relevantSpecialty).toBeUndefined();
  });
  it("emits a physician priceRange only from real positive fees", () => {
    const priced = physician({ name: "Dr X", locale: "en", path: "/doctor/dr-x", fees: [200, null, 150, 0] });
    expect(priced.priceRange).toBe("SAR 150-200");
    const single = physician({ name: "Dr X", locale: "en", path: "/doctor/dr-x", fees: [200] });
    expect(single.priceRange).toBe("SAR 200");
    for (const fees of [undefined, [], [null, 0, -5]]) {
      expect(physician({ name: "Dr X", locale: "en", path: "/doctor/dr-x", fees })).not.toHaveProperty("priceRange");
    }
  });
  it("emits place telephone, geo and opening hours only from the record's own facts", () => {
    const hours = [
      { day: "sat", open: "09:00", close: "13:00", open_evening: "17:00", close_evening: "21:00" },
      { day: "fri", closed: true },
      { day: "noday", open: "09:00", close: "10:00" },
      { day: "sun", open: "9am", close: "10:00" },
    ];
    const fac = hospital({ name: "H", locale: "en", path: "/facility/h", city: "Riyadh", streetAddress: "King Fahd Rd", telephone: "+966 11 000 0000", geo: { lat: 24.7, lng: 46.7 }, openingHours: hours });
    expect(fac.telephone).toBe("+966 11 000 0000");
    expect(fac.geo).toEqual({ "@type": "GeoCoordinates", latitude: 24.7, longitude: 46.7 });
    expect(fac.openingHoursSpecification).toEqual([
      { "@type": "OpeningHoursSpecification", dayOfWeek: "https://schema.org/Saturday", opens: "09:00", closes: "13:00" },
      { "@type": "OpeningHoursSpecification", dayOfWeek: "https://schema.org/Saturday", opens: "17:00", closes: "21:00" },
    ]);
    expect((fac.address as Record<string, unknown>).streetAddress).toBe("King Fahd Rd");
    const bare = medicalClinic({ name: "C", locale: "en", path: "/facility/c", city: "Jeddah", geo: { lat: 0, lng: 0 }, openingHours: [{ day: "fri", closed: true }] });
    expect(bare).not.toHaveProperty("telephone");
    expect(bare).not.toHaveProperty("geo");
    expect(bare).not.toHaveProperty("openingHoursSpecification");
    const ph = pharmacy({ name: "P", locale: "en", path: "/pharmacy/p", city: "Dammam", telephone: "  ", openingHours: [] });
    expect(ph).not.toHaveProperty("telephone");
    expect(ph).not.toHaveProperty("geo");
    const pinned = pharmacy({ name: "P", locale: "en", path: "/pharmacy/p", city: "Jeddah", geo: { lat: 21.5433, lng: 39.1728 } });
    expect(pinned.geo).toEqual({ "@type": "GeoCoordinates", latitude: 21.5433, longitude: 39.1728 });
    expect(ph).not.toHaveProperty("openingHoursSpecification");
    expect(openingHoursSpecification(null)).toEqual([]);
  });
  it("ranges only real priced offers into an AggregateOffer", () => {
    expect(offerRange([{ price: 80, currency: "SAR" }, { price: 120 }, { price: undefined }, { price: 0 }]))
      .toEqual({ low: 80, high: 120, currency: "SAR", count: 2 });
    expect(offerRange([])).toBeUndefined();
    expect(offerRange(undefined)).toBeUndefined();
    const priced = service({ name: "MRI", locale: "en", path: "/diagnostics/radiology/1", offers: offerRange([{ price: 500 }]) });
    expect(priced.offers).toEqual({ "@type": "AggregateOffer", lowPrice: 500, highPrice: 500, priceCurrency: "SAR", offerCount: 1 });
    const unpriced = service({ name: "MRI", locale: "en", path: "/diagnostics/radiology/1", offers: null });
    expect(unpriced).not.toHaveProperty("offers");
  });
  it("describes the catalogue dataset with evidenced properties only", () => {
    const data = catalogueDataset({
      name: "Catalogue", description: "Public catalogue", locale: "en", path: "/c",
      distributions: [{ format: "application/xml", url: "https://nabd.plus/feeds/google-merchant/en" }],
    });
    expect(data["@type"]).toBe("Dataset");
    const distribution = (data.distribution as Array<Record<string, unknown>>)[0];
    expect(distribution["@type"]).toBe("DataDownload");
    expect(distribution.contentUrl).toBe("https://nabd.plus/feeds/google-merchant/en");
    // A live catalogue has no honest single date and no published license — never emitted.
    expect(data).not.toHaveProperty("datePublished");
    expect(data).not.toHaveProperty("dateModified");
    expect(data).not.toHaveProperty("license");
    expect(data).not.toHaveProperty("temporalCoverage");
  });
});
