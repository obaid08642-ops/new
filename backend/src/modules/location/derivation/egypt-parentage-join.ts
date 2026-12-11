/**
 * EG-11: official parentage join for Egypt villages.
 *
 * EG-6 parentage was proximity only (nearest seed city inside the GeoNames
 * admin1 governorate) because GeoNames Egypt rows carry no admin2/admin3
 * code. This module is the pure logic that replaces it with an official
 * assignment: point-in-polygon against the OCHA COD-AB Egypt boundaries
 * (dataset source CAPMAS; SALB — see location-attribution.ts for licence),
 * admin2 (markaz/qism) and admin3, stamped per row with p-codes and the
 * CAPMAS source ids (adm*_srcid).
 *
 * What "parentage" means here, precisely:
 * - The OFFICIAL parent is the COD-AB adm1/adm2/adm3 unit containing the
 *   village point. That is what parent_method='cod_ab_adm2_point_in_polygon'
 *   asserts, and the official_* fields carry it.
 * - parent_code remains a seed-tree city (the picker grouping), because the
 *   seed tree has 258 cities while COD-AB has 403 adm2 units (urban qisms
 *   included) — there is no 1:1 row to hang villages under. The grouping
 *   city is the adm2-name-matched seed city inside the official governorate
 *   when that match is unambiguous (parent_grouping=
 *   'official_adm2_city_match'); otherwise the nearest seed city inside the
 *   OFFICIAL governorate ('nearest_city_in_official_governorate'). The
 *   grouping is never presented as the official assignment.
 * - governorate_code follows the official adm1 when joined (GeoNames admin1
 *   is stale in places — e.g. Luxor villages still coded Qena); the GeoNames
 *   value is preserved in geonames_governorate_code when it differed.
 * - No polygon hit => the row is left EXACTLY as EG-6 stamped it (nearest
 *   city, far rows still held). Parentage is never guessed to fill a gap.
 *
 * Pure, no I/O: the generator script (scripts/geo/join-egypt-villages-codab.ts)
 * feeds it the downloaded GeoJSON; the spec feeds it fixtures.
 */

export type LngLat = [number, number];
/** GeoJSON Polygon coordinates: [outer ring, ...holes], each ring LngLat[]. */
export type PolygonCoords = LngLat[][];
/** GeoJSON MultiPolygon coordinates. */
export type MultiPolygonCoords = PolygonCoords[];

export interface CodAbUnit {
  adm1_pcode: string;
  adm1_name: string;
  adm2_pcode?: string;
  adm2_name?: string;
  adm2_srcid?: string;
  adm3_pcode?: string;
  adm3_name?: string;
  adm3_srcid?: string;
}

export interface CodAbFeature {
  properties: CodAbUnit;
  geometry: { type: string; coordinates: unknown };
}

export interface SeedCity {
  code: string;
  name_en: string;
  /** Region (governorate) code, e.g. 'eg-mnf'. */
  parent_code: string;
  coordinates?: { lat: number; lng: number } | null;
}

/** COD-AB adm1 name -> seed region code. COD-AB spellings kept verbatim
 *  ('Assiut', 'North Sinia' [sic]) so a source rename fails loudly. */
export const COD_AB_ADM1_TO_REGION: Record<string, string> = {
  Cairo: 'eg-cai', Alexandria: 'eg-alx', 'Port Said': 'eg-pts', Suez: 'eg-suz',
  Damietta: 'eg-dmt', Dakahlia: 'eg-dqh', Sharqia: 'eg-shr', Qalyubia: 'eg-qal',
  'Kafr El Sheikh': 'eg-kfs', Gharbia: 'eg-ghr', Monufia: 'eg-mnf', Beheira: 'eg-beh',
  Ismailia: 'eg-ism', Giza: 'eg-giz', 'Beni Suef': 'eg-bns', Fayoum: 'eg-fym',
  Minya: 'eg-min', Assiut: 'eg-ast', Sohag: 'eg-soh', Qena: 'eg-qen',
  Aswan: 'eg-asn', Luxor: 'eg-lux', 'Red Sea': 'eg-bhr', 'New Valley': 'eg-wad',
  Matrouh: 'eg-mtr', 'North Sinia': 'eg-sin-n', 'South Sinia': 'eg-sin-s',
  // "Hala'ib Triangle" (adm1 pcode XHT) is deliberately unmapped: it is not
  // one of the 27 governorates in the seed tree, so a hit there must surface
  // as unmapped, never be silently assigned to Red Sea.
};

function ringContains(ring: LngLat[], lng: number, lat: number): boolean {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const [xi, yi] = ring[i];
    const [xj, yj] = ring[j];
    if (yi > lat !== yj > lat && lng < ((xj - xi) * (lat - yi)) / (yj - yi) + xi) {
      inside = !inside;
    }
  }
  return inside;
}

export function polygonContains(poly: PolygonCoords, lng: number, lat: number): boolean {
  if (!poly.length || !ringContains(poly[0], lng, lat)) return false;
  return !poly.slice(1).some((hole) => ringContains(hole, lng, lat));
}

export function geometryContains(
  geometry: { type: string; coordinates: unknown },
  lng: number,
  lat: number,
): boolean {
  if (geometry.type === 'Polygon') {
    return polygonContains(geometry.coordinates as PolygonCoords, lng, lat);
  }
  if (geometry.type === 'MultiPolygon') {
    return (geometry.coordinates as MultiPolygonCoords).some((p) =>
      polygonContains(p, lng, lat),
    );
  }
  return false;
}

interface IndexedFeature {
  feature: CodAbFeature;
  bbox: [number, number, number, number];
}

/** 1-degree grid index over feature bboxes; point lookup then exact PIP. */
export class CodAbIndex {
  private grid = new Map<string, IndexedFeature[]>();
  readonly size: number;

  constructor(features: CodAbFeature[]) {
    this.size = features.length;
    for (const feature of features) {
      const polys: PolygonCoords[] =
        feature.geometry.type === 'MultiPolygon'
          ? (feature.geometry.coordinates as MultiPolygonCoords)
          : feature.geometry.type === 'Polygon'
            ? [feature.geometry.coordinates as PolygonCoords]
            : [];
      let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
      for (const poly of polys)
        for (const ring of poly)
          for (const [x, y] of ring) {
            if (x < minX) minX = x;
            if (x > maxX) maxX = x;
            if (y < minY) minY = y;
            if (y > maxY) maxY = y;
          }
      if (!Number.isFinite(minX)) continue;
      const entry: IndexedFeature = { feature, bbox: [minX, minY, maxX, maxY] };
      for (let gx = Math.floor(minX); gx <= Math.floor(maxX); gx++)
        for (let gy = Math.floor(minY); gy <= Math.floor(maxY); gy++) {
          const key = `${gx},${gy}`;
          const cell = this.grid.get(key);
          if (cell) cell.push(entry);
          else this.grid.set(key, [entry]);
        }
    }
  }

  /** Every unit containing the point (0, 1, or — on overlaps — more). */
  lookup(lng: number, lat: number): CodAbUnit[] {
    const cell = this.grid.get(`${Math.floor(lng)},${Math.floor(lat)}`) ?? [];
    const hits: CodAbUnit[] = [];
    for (const { feature, bbox } of cell) {
      if (lng < bbox[0] || lng > bbox[2] || lat < bbox[1] || lat > bbox[3]) continue;
      if (geometryContains(feature.geometry, lng, lat)) hits.push(feature.properties);
    }
    return hits;
  }
}

export function normalizePlaceNameEn(raw: string): string {
  return raw
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\b(al|el|city|markaz|qism|kesm|district|center|centre)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export const haversineKm = (aLat: number, aLng: number, bLat: number, bLng: number): number => {
  const p1 = (aLat * Math.PI) / 180;
  const p2 = (bLat * Math.PI) / 180;
  const dp = ((bLat - aLat) * Math.PI) / 180;
  const dl = ((bLng - aLng) * Math.PI) / 180;
  const x = Math.sin(dp / 2) ** 2 + Math.cos(p1) * Math.cos(p2) * Math.sin(dl / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(x));
};

export type ParentGrouping =
  | 'official_adm2_city_match'
  | 'nearest_city_in_official_governorate'
  | 'nearest_city_same_governorate';

export interface VillageParentageInput {
  code: string;
  parent_code: string;
  governorate_code: string;
  parent_distance_km: number;
  parent_review: string;
  coordinates: { lat: number; lng: number };
}

export interface ResolvedParentage {
  parent_code: string;
  governorate_code: string;
  geonames_governorate_code?: string;
  parent_method: 'cod_ab_adm2_point_in_polygon' | 'nearest_city_same_governorate';
  parent_grouping: ParentGrouping;
  parent_distance_km: number | null;
  parent_review: string;
  official_adm1_pcode?: string;
  official_adm2_pcode?: string;
  official_adm2_name?: string;
  official_adm2_srcid?: string;
  official_adm3_pcode?: string;
  official_adm3_name_ar?: string;
  official_adm3_srcid?: string;
  /** Machine-readable outcome for the derivation report. */
  outcome:
    | 'official_adm2_city_match'
    | 'official_nearest_city_grouping'
    | 'no_polygon_hit'
    | 'multiple_polygon_hits'
    | 'unmapped_adm1';
}

/**
 * Resolve one village. `adm2Hits`/`adm3Hits` are the COD-AB units containing
 * the point. Anything other than exactly one adm2 hit (or an adm1 with no
 * seed region) leaves the EG-6 stamp untouched — held stays held.
 */
export function resolveVillageParentage(
  village: VillageParentageInput,
  adm2Hits: CodAbUnit[],
  adm3Hits: CodAbUnit[],
  cities: SeedCity[],
): ResolvedParentage {
  const unchanged = (outcome: ResolvedParentage['outcome']): ResolvedParentage => ({
    parent_code: village.parent_code,
    governorate_code: village.governorate_code,
    parent_method: 'nearest_city_same_governorate',
    parent_grouping: 'nearest_city_same_governorate',
    parent_distance_km: village.parent_distance_km,
    parent_review: village.parent_review,
    outcome,
  });

  if (adm2Hits.length === 0) return unchanged('no_polygon_hit');
  if (adm2Hits.length > 1) return unchanged('multiple_polygon_hits');
  const adm2 = adm2Hits[0];
  const region = COD_AB_ADM1_TO_REGION[adm2.adm1_name];
  if (!region) return unchanged('unmapped_adm1');

  const { lat, lng } = village.coordinates;
  const inRegion = cities.filter((c) => c.parent_code === region);
  // The seed tree splits a markaz capital into a city row and a
  // '<name> Center' (مركز) row. COD-AB plain adm2 name = the markaz, so the
  // Center row is its counterpart; a Kesm/Qism-prefixed adm2 is the urban
  // section, whose counterpart is the plain city row.
  const adm2Name = adm2.adm2_name ?? '';
  const isQism = /^(kesm|qism|first|second)\b/i.test(adm2Name.trim());
  const wanted = normalizePlaceNameEn(adm2Name.replace(/^(first|second)\s+/i, ''));
  const nameMatches = inRegion.filter((c) => normalizePlaceNameEn(c.name_en) === wanted);
  const preferred = nameMatches.filter((c) =>
    isQism ? !/ Center$/.test(c.name_en) : / Center$/.test(c.name_en),
  );
  const cityMatch =
    preferred.length === 1 ? preferred[0] : nameMatches.length === 1 ? nameMatches[0] : null;

  let parent: SeedCity | null = cityMatch;
  let grouping: ParentGrouping = 'official_adm2_city_match';
  if (!parent) {
    grouping = 'nearest_city_in_official_governorate';
    let best = Infinity;
    for (const c of inRegion) {
      if (!c.coordinates) continue;
      const d = haversineKm(lat, lng, c.coordinates.lat, c.coordinates.lng);
      if (d < best) {
        best = d;
        parent = c;
      }
    }
  }
  if (!parent) return unchanged('unmapped_adm1'); // region with no seed city: never guess

  const adm3 = adm3Hits.length === 1 ? adm3Hits[0] : undefined;
  return {
    parent_code: parent.code,
    governorate_code: region,
    ...(region !== village.governorate_code
      ? { geonames_governorate_code: village.governorate_code }
      : {}),
    parent_method: 'cod_ab_adm2_point_in_polygon',
    parent_grouping: grouping,
    parent_distance_km: parent.coordinates
      ? Math.round(haversineKm(lat, lng, parent.coordinates.lat, parent.coordinates.lng) * 10) / 10
      : null,
    // An official assignment exists, so the EG-6 far-from-nearest-city hold
    // no longer applies — distance to the grouping city is not the parentage.
    parent_review: 'ok',
    official_adm1_pcode: adm2.adm1_pcode,
    official_adm2_pcode: adm2.adm2_pcode,
    official_adm2_name: adm2.adm2_name?.trim(),
    official_adm2_srcid: adm2.adm2_srcid,
    ...(adm3
      ? {
          official_adm3_pcode: adm3.adm3_pcode,
          official_adm3_name_ar: adm3.adm3_name?.trim(),
          official_adm3_srcid: adm3.adm3_srcid,
        }
      : {}),
    outcome: cityMatch ? 'official_adm2_city_match' : 'official_nearest_city_grouping',
  };
}
