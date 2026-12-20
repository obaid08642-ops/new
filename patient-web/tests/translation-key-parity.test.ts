import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";

type Dictionary = Record<string, unknown>;
const languageFiles = ["ar", "en", "ur", "hi", "bn", "fil"] as const;

function flatten(value: unknown, prefix = ""): string[] {
  if (value === null || typeof value !== "object" || Array.isArray(value)) return [prefix];
  return Object.entries(value as Dictionary).flatMap(([key, child]) => flatten(child, prefix ? `${prefix}.${key}` : key));
}

function keysFor(locale: (typeof languageFiles)[number]) {
  const raw = readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8");
  return flatten(JSON.parse(raw)).sort();
}

function valuesFor(locale: (typeof languageFiles)[number]): Record<string, unknown> {
  const raw = readFileSync(resolve(process.cwd(), `messages/${locale}.json`), "utf8");
  const out: Record<string, unknown> = {};
  const walk = (value: unknown, prefix = ""): void => {
    if (value === null || typeof value !== "object" || Array.isArray(value)) {
      out[prefix] = value;
      return;
    }
    for (const [key, child] of Object.entries(value as Dictionary)) {
      walk(child, prefix ? `${prefix}.${key}` : key);
    }
  };
  walk(JSON.parse(raw));
  return out;
}

/**
 * Top-level ICU argument names of a message: `{count, plural, one {# item}
 * other {# items}}` -> ["count"]. Nested branch text (and `#`) is not an
 * argument; Arabic legitimately adds zero/two/few/many branches, so branch
 * sets are NOT compared — only the arguments the caller must supply.
 */
function icuArgs(message: unknown): string[] {
  if (typeof message !== "string") return [];
  const args: string[] = [];
  let depth = 0;
  for (let i = 0; i < message.length; i += 1) {
    if (message[i] === "{") {
      if (depth === 0) {
        const match = /^\{\s*(\w+)\s*(?:,|\})/.exec(message.slice(i));
        if (match) args.push(match[1]);
      }
      depth += 1;
    } else if (message[i] === "}") {
      depth -= 1;
    }
  }
  return args.sort();
}

describe("six-locale translation contract", () => {
  it("keeps the complete message-key tree aligned with Arabic", () => {
    const arabicKeys = keysFor("ar");
    for (const locale of languageFiles.slice(1)) expect(keysFor(locale)).toEqual(arabicKeys);
  });

  it("includes the settings session-disclosure key in every language", () => {
    for (const locale of languageFiles) expect(keysFor(locale)).toContain("Settings.sessionsSummary");
  });

  it("keeps ICU argument names aligned with English in every language", () => {
    // A renamed argument (`{count}` -> `{n}` in one locale) throws at render
    // time in that language only, while key parity above still passes.
    const english = valuesFor("en");
    for (const locale of languageFiles) {
      if (locale === "en") continue;
      const values = valuesFor(locale);
      const mismatched = Object.keys(english)
        .filter(
          (key) =>
            JSON.stringify(icuArgs(values[key])) !==
            JSON.stringify(icuArgs(english[key])),
        )
        .sort();
      expect(mismatched, `${locale} ICU arguments`).toEqual([]);
    }
  });
});
