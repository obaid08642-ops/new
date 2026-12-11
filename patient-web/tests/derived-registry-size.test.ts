import { statSync } from "fs";
import path from "path";
import { describe, expect, it } from "vitest";

/**
 * Derived-registry size tripwire (Egypt programme 1.4, independent part).
 *
 * `lib/seo/keywords/derived.json` is a committed generated file. Today it
 * carries only the in-repo catalogue classes: measured 609,000 bytes /
 * 500 records on main 39a26f4a (2026-12-10). At catalogue scale the
 * committed-file model breaks — the audit estimates runtime-class derivation
 * (medicines etc.) at tens of MB per market, with giant regeneration diffs
 * and a full JSON.parse in every guard run — so derivation of runtime
 * classes must move to CI/build generation (or sharding) BEFORE those
 * records land in this file. That move is a contract decision
 * (docs/seo/KEYWORD_DATA_MODEL.md); this guard only makes sure it cannot be
 * skipped silently: if the committed file grows past the tripwire, CI fails
 * and the decision has to be taken explicitly instead of the file quietly
 * ballooning.
 *
 * The tripwire is ~3.4x the measured size: generous headroom for in-repo
 * class growth, far below catalogue scale. Raising it is the contract
 * decision above, not a routine fix for a red CI.
 */
const DERIVED_JSON_MAX_BYTES = 2 * 1024 * 1024; // 2 MiB tripwire; measured 609,000 B at introduction

describe("derived registry size tripwire (Egypt 1.4)", () => {
  it("committed derived.json stays below the catalogue-scale tripwire", () => {
    const file = path.join(
      path.resolve(import.meta.dirname, ".."),
      "lib",
      "seo",
      "keywords",
      "derived.json",
    );
    const { size } = statSync(file);
    expect(
      size,
      `derived.json is ${size} bytes, over the ${DERIVED_JSON_MAX_BYTES}-byte tripwire: ` +
        "runtime-class derivation must move to CI/build generation (or sharding) " +
        "before more records are committed — see docs/seo/KEYWORD_DATA_MODEL.md",
    ).toBeLessThanOrEqual(DERIVED_JSON_MAX_BYTES);
  });
});
