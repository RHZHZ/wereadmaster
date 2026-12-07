import { describe, expect, it } from "vitest";
import type { ReadingPersona, ReadingPersonaPaletteGroup } from "./types";
import { getPersonaVisual, PERSONA_VISUAL_CODES, type ReadingPersonaVisualCode } from "./persona-visuals";

const expectedBaseByCode: Record<ReadingPersonaVisualCode, ReadingPersonaPaletteGroup> = {
  INTJ: "NT",
  INTP: "NT",
  ENTJ: "NT",
  ENTP: "NT",
  INFJ: "NF",
  INFP: "NF",
  ENFJ: "NF",
  ENFP: "NF",
  ISTJ: "SJ",
  ISFJ: "SJ",
  ESTJ: "SJ",
  ESFJ: "SJ",
  ISTP: "SP",
  ISFP: "SP",
  ESTP: "SP",
  ESFP: "SP"
};

function buildPersona(code?: string, paletteGroup?: ReadingPersonaPaletteGroup): ReadingPersona {
  return {
    status: "complete",
    code,
    paletteGroup,
    basisNotice: "基于本周期阅读记录生成的阅读风格隐喻，不代表真实心理人格。",
    dimensions: [],
    evidence: []
  };
}

describe("persona visual mapping", () => {
  it("maps all 16 reading persona codes to distinct characters and their original props", () => {
    expect(PERSONA_VISUAL_CODES).toHaveLength(16);
    const characterSources = new Set<string>();

    PERSONA_VISUAL_CODES.forEach((code) => {
      const visual = getPersonaVisual(buildPersona(code));
      const expectedBase = expectedBaseByCode[code];

      expect(visual.code).toBe(code);
      expect(visual.baseKey).toBe(expectedBase);
      expect(visual.assetSrc).toContain(`persona-character-${code.toLowerCase()}`);
      expect(visual.propAssetSrc).toContain(`persona-prop-${code.toLowerCase()}`);
      expect(visual.propLabel).not.toHaveLength(0);
      expect(visual.typeLabel).not.toHaveLength(0);
      characterSources.add(visual.assetSrc);
    });
    expect(characterSources.size).toBe(16);
  });

  it("normalizes codes and keeps the fixed group when stored metadata disagrees", () => {
    const visual = getPersonaVisual(buildPersona("  infj  ", "NT"));

    expect(visual.code).toBe("INFJ");
    expect(visual.baseKey).toBe("NF");
    expect(visual.propAssetSrc).toContain("persona-prop-infj");
  });

  it.each(["unknown", "__proto__", 42, null])("uses a safe default for an unsupported code %s and group", (code) => {
    const persona = { ...buildPersona(), code, paletteGroup: "__proto__" } as unknown as ReadingPersona;
    const visual = getPersonaVisual(persona);

    expect(visual.code).toBeUndefined();
    expect(visual.baseKey).toBe("NT");
    expect(visual.propAssetSrc).toBeUndefined();
  });

  it.each([
    ["NT", "INTJ"],
    ["NF", "INFJ"],
    ["SJ", "ISTJ"],
    ["SP", "ISTP"]
  ] as const)("falls back to the %s representative when the code is unavailable", (group, code) => {
    const visual = getPersonaVisual(buildPersona(undefined, group));

    expect(visual.code).toBeUndefined();
    expect(visual.baseKey).toBe(group);
    expect(visual.assetSrc).toBe(getPersonaVisual(buildPersona(code)).assetSrc);
    expect(visual.propAssetSrc).toBeUndefined();
  });
});
