import { describe, expect, it } from "vitest";
import { CATALOGUE_CSV_HEADER, catalogueCsv, catalogueItemCsv, type MerchantFeedItem } from "@/lib/merchant-feed";

const item = (o: Partial<MerchantFeedItem> = {}): MerchantFeedItem => ({
  id: "1001", slug: "panadol-500", title: "Panadol 500mg", description: "Pain relief", price: 12.5, currency: "SAR",
  available: true, image: "p/a.webp", brand: "GSK", gtin: "6281000000012", category: "Pain > Analgesics", ...o,
});

const HEADER = CATALOGUE_CSV_HEADER.join(",");

describe("Public catalogue CSV extract (seo.md 10.3)", () => {
  it("writes the header and a full row with the localized canonical link and the site price", () => {
    const csv = catalogueCsv("en", [item()]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(HEADER);
    expect(lines[1]).toBe(
      "1001,Panadol 500mg,Pain relief,https://nabd.plus/en/p/panadol-500,12.50,SAR,in_stock,GSK,6281000000012,Pain > Analgesics,https://cdn.nabd.plus/p/a.webp",
    );
    expect(csv.endsWith("\r\n")).toBe(true);
  });

  it("quotes fields carrying commas, quotes or newlines (RFC 4180) instead of breaking the row", () => {
    const row = catalogueItemCsv("en", item({ title: 'Cream, "extra" care', description: "line one\nline two" }))!;
    expect(row).toContain('"Cream, ""extra"" care"');
    expect(row).toContain('"line one\nline two"');
    expect(row.split("\n")).toHaveLength(2); // the only newline is the quoted one inside the description
  });

  it("leaves fields the catalogue does not hold empty — no invented GTIN, stock image or description", () => {
    const row = catalogueItemCsv("ar", item({ gtin: null, image: null, description: null, brand: null, category: null }))!;
    const fields = row.split(",");
    expect(fields).toHaveLength(CATALOGUE_CSV_HEADER.length);
    expect(fields[2]).toBe(""); // description: empty, not the title copied over
    expect(fields[7]).toBe(""); // brand
    expect(fields[8]).toBe(""); // gtin: blank, never a fabricated identifier
    expect(fields[10]).toBe(""); // image_link: blank, never a stock photo
    expect(row).toContain("https://nabd.plus/ar/p/panadol-500");
  });

  it("says out_of_stock when unavailable and drops a row with no price or no title", () => {
    expect(catalogueItemCsv("en", item({ available: false }))).toContain("out_of_stock");
    expect(catalogueItemCsv("en", item({ price: 0 }))).toBeNull();
    expect(catalogueItemCsv("en", item({ title: "" }))).toBeNull();
  });

  it("neutralizes spreadsheet formulas in catalogue text (SEC-5 F3)", () => {
    const row = catalogueItemCsv("en", item({ title: "=2+5+cmd|' /C calc'!A0", description: "@SUM(1+1)", brand: "-2+3" }))!;
    expect(row).toContain("'=2+5");
    expect(row).toContain("'@SUM(1+1)");
    expect(row).toContain("'-2+3");
    expect(row).not.toMatch(/(^|,)=/);
  });

  it("an empty catalogue is a header-only file, never an error or an invented row", () => {
    expect(catalogueCsv("en", [])).toBe(`${HEADER}\r\n`);
    expect(catalogueCsv("en", [item({ price: 0 })])).toBe(`${HEADER}\r\n`);
  });
});
