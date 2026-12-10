import { describe, expect, it } from "vitest";
import { breadcrumbList, catalogueDataset, labTest, medicalWebPage, physician, service } from "./structured-data";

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
