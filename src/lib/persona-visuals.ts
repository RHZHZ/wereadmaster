import type {
  ReadingPersona,
  ReadingPersonaAccentTone,
  ReadingPersonaPaletteGroup
} from "./types";
import personaCharacterEnfj from "../assets/visuals/paper-study/persona-character-enfj.webp";
import personaCharacterEnfp from "../assets/visuals/paper-study/persona-character-enfp.webp";
import personaCharacterEntj from "../assets/visuals/paper-study/persona-character-entj.webp";
import personaCharacterEntp from "../assets/visuals/paper-study/persona-character-entp.webp";
import personaCharacterEsfj from "../assets/visuals/paper-study/persona-character-esfj.webp";
import personaCharacterEsfp from "../assets/visuals/paper-study/persona-character-esfp.webp";
import personaCharacterEstj from "../assets/visuals/paper-study/persona-character-estj.webp";
import personaCharacterEstp from "../assets/visuals/paper-study/persona-character-estp.webp";
import personaCharacterInfj from "../assets/visuals/paper-study/persona-character-infj.webp";
import personaCharacterInfp from "../assets/visuals/paper-study/persona-character-infp.webp";
import personaCharacterIntj from "../assets/visuals/paper-study/persona-character-intj.webp";
import personaCharacterIntp from "../assets/visuals/paper-study/persona-character-intp.webp";
import personaCharacterIsfj from "../assets/visuals/paper-study/persona-character-isfj.webp";
import personaCharacterIsfp from "../assets/visuals/paper-study/persona-character-isfp.webp";
import personaCharacterIstj from "../assets/visuals/paper-study/persona-character-istj.webp";
import personaCharacterIstp from "../assets/visuals/paper-study/persona-character-istp.webp";
import personaPropEnfj from "../assets/visuals/paper-study/persona-prop-enfj.webp";
import personaPropEnfp from "../assets/visuals/paper-study/persona-prop-enfp.webp";
import personaPropEntj from "../assets/visuals/paper-study/persona-prop-entj.webp";
import personaPropEntp from "../assets/visuals/paper-study/persona-prop-entp.webp";
import personaPropEsfj from "../assets/visuals/paper-study/persona-prop-esfj.webp";
import personaPropEsfp from "../assets/visuals/paper-study/persona-prop-esfp.webp";
import personaPropEstj from "../assets/visuals/paper-study/persona-prop-estj.webp";
import personaPropEstp from "../assets/visuals/paper-study/persona-prop-estp.webp";
import personaPropInfj from "../assets/visuals/paper-study/persona-prop-infj.webp";
import personaPropInfp from "../assets/visuals/paper-study/persona-prop-infp.webp";
import personaPropIntj from "../assets/visuals/paper-study/persona-prop-intj.webp";
import personaPropIntp from "../assets/visuals/paper-study/persona-prop-intp.webp";
import personaPropIsfj from "../assets/visuals/paper-study/persona-prop-isfj.webp";
import personaPropIsfp from "../assets/visuals/paper-study/persona-prop-isfp.webp";
import personaPropIstj from "../assets/visuals/paper-study/persona-prop-istj.webp";
import personaPropIstp from "../assets/visuals/paper-study/persona-prop-istp.webp";

export type ReadingPersonaVisualCode =
  | "INTJ"
  | "INTP"
  | "ENTJ"
  | "ENTP"
  | "INFJ"
  | "INFP"
  | "ENFJ"
  | "ENFP"
  | "ISTJ"
  | "ISFJ"
  | "ESTJ"
  | "ESFJ"
  | "ISTP"
  | "ISFP"
  | "ESTP"
  | "ESFP";

export type PersonaVisual = {
  ariaLabel: string;
  assetSrc: string;
  baseKey: ReadingPersonaPaletteGroup;
  baseLabel: string;
  code?: ReadingPersonaVisualCode;
  propAssetSrc?: string;
  propLabel: string;
  shape: "archive" | "map" | "tool" | "spark";
  tone: ReadingPersonaAccentTone;
  typeLabel: string;
};

export type PersonaVisualPalette = {
  accent: string;
  accentSoft: string;
  accentMid: string;
  accentDeep: string;
  surface: string;
};

type PersonaVisualBase = Pick<PersonaVisual, "assetSrc" | "baseKey" | "baseLabel" | "propLabel" | "shape" | "tone" | "typeLabel"> & {
  ariaBase: string;
};

type PersonaVisualPatch = Pick<PersonaVisual, "assetSrc" | "propAssetSrc" | "propLabel" | "shape" | "typeLabel"> & {
  paletteGroup: ReadingPersonaPaletteGroup;
};

export const PERSONA_VISUAL_CODES: ReadingPersonaVisualCode[] = [
  "INTJ",
  "INTP",
  "ENTJ",
  "ENTP",
  "INFJ",
  "INFP",
  "ENFJ",
  "ENFP",
  "ISTJ",
  "ISFJ",
  "ESTJ",
  "ESFJ",
  "ISTP",
  "ISFP",
  "ESTP",
  "ESFP"
];

const paletteFallbacks: Record<ReadingPersonaPaletteGroup, PersonaVisualBase> = {
  NT: {
    ariaBase: "知识建筑师画像，带有结构图纸和冷静蓝绿背景",
    assetSrc: personaCharacterIntj,
    baseKey: "NT",
    baseLabel: "知识建筑师",
    propLabel: "结构图纸",
    shape: "archive",
    tone: "bluegreen",
    typeLabel: "分析型阅读"
  },
  NF: {
    ariaBase: "历史共情者画像，带有档案地图和玫瑰色背景",
    assetSrc: personaCharacterInfj,
    baseKey: "NF",
    baseLabel: "历史共情者",
    propLabel: "档案地图",
    shape: "map",
    tone: "rose",
    typeLabel: "共情型阅读"
  },
  SJ: {
    ariaBase: "秩序型读者画像，带有笔记索引和松绿色背景",
    assetSrc: personaCharacterIstj,
    baseKey: "SJ",
    baseLabel: "秩序型读者",
    propLabel: "笔记索引",
    shape: "archive",
    tone: "moss",
    typeLabel: "秩序型阅读"
  },
  SP: {
    ariaBase: "行动派读者画像，带有工具箱和琥珀色背景",
    assetSrc: personaCharacterIstp,
    baseKey: "SP",
    baseLabel: "行动派读者",
    propLabel: "工具箱",
    shape: "tool",
    tone: "amber",
    typeLabel: "实践型阅读"
  }
};

const codeVisuals: Record<ReadingPersonaVisualCode, PersonaVisualPatch> = {
  INTJ: { paletteGroup: "NT", assetSrc: personaCharacterIntj, propAssetSrc: personaPropIntj, propLabel: "结构图纸", shape: "archive", typeLabel: "结构规划型" },
  INTP: { paletteGroup: "NT", assetSrc: personaCharacterIntp, propAssetSrc: personaPropIntp, propLabel: "概念碎片", shape: "spark", typeLabel: "概念探索型" },
  ENTJ: { paletteGroup: "NT", assetSrc: personaCharacterEntj, propAssetSrc: personaPropEntj, propLabel: "路线图", shape: "map", typeLabel: "路线推进型" },
  ENTP: { paletteGroup: "NT", assetSrc: personaCharacterEntp, propAssetSrc: personaPropEntp, propLabel: "观点卡片", shape: "spark", typeLabel: "观点碰撞型" },
  INFJ: { paletteGroup: "NF", assetSrc: personaCharacterInfj, propAssetSrc: personaPropInfj, propLabel: "档案地图", shape: "map", typeLabel: "历史共情型" },
  INFP: { paletteGroup: "NF", assetSrc: personaCharacterInfp, propAssetSrc: personaPropInfp, propLabel: "故事书页", shape: "archive", typeLabel: "故事漫游型" },
  ENFJ: { paletteGroup: "NF", assetSrc: personaCharacterEnfj, propAssetSrc: personaPropEnfj, propLabel: "连接线索", shape: "spark", typeLabel: "关系理解型" },
  ENFP: { paletteGroup: "NF", assetSrc: personaCharacterEnfp, propAssetSrc: personaPropEnfp, propLabel: "灵感便签", shape: "spark", typeLabel: "灵感发散型" },
  ISTJ: { paletteGroup: "SJ", assetSrc: personaCharacterIstj, propAssetSrc: personaPropIstj, propLabel: "笔记索引", shape: "archive", typeLabel: "笔记秩序型" },
  ISFJ: { paletteGroup: "SJ", assetSrc: personaCharacterIsfj, propAssetSrc: personaPropIsfj, propLabel: "温故书签", shape: "archive", typeLabel: "温故积累型" },
  ESTJ: { paletteGroup: "SJ", assetSrc: personaCharacterEstj, propAssetSrc: personaPropEstj, propLabel: "执行清单", shape: "tool", typeLabel: "清单推进型" },
  ESFJ: { paletteGroup: "SJ", assetSrc: personaCharacterEsfj, propAssetSrc: personaPropEsfj, propLabel: "生活札记", shape: "map", typeLabel: "经验整理型" },
  ISTP: { paletteGroup: "SP", assetSrc: personaCharacterIstp, propAssetSrc: personaPropIstp, propLabel: "工具箱", shape: "tool", typeLabel: "工具拆解型" },
  ISFP: { paletteGroup: "SP", assetSrc: personaCharacterIsfp, propAssetSrc: personaPropIsfp, propLabel: "审美拼贴", shape: "map", typeLabel: "体验拼贴型" },
  ESTP: { paletteGroup: "SP", assetSrc: personaCharacterEstp, propAssetSrc: personaPropEstp, propLabel: "行动标记", shape: "tool", typeLabel: "现场行动型" },
  ESFP: { paletteGroup: "SP", assetSrc: personaCharacterEsfp, propAssetSrc: personaPropEsfp, propLabel: "体验卡片", shape: "spark", typeLabel: "体验捕捉型" }
};

const tonePalettes: Record<ReadingPersonaAccentTone, PersonaVisualPalette> = {
  bluegreen: {
    accent: "#217d83",
    accentSoft: "rgba(33, 125, 131, 0.10)",
    accentMid: "rgba(33, 125, 131, 0.18)",
    accentDeep: "#184d55",
    surface: "#eff7f4"
  },
  rose: {
    accent: "#ad627e",
    accentSoft: "rgba(173, 98, 126, 0.10)",
    accentMid: "rgba(173, 98, 126, 0.20)",
    accentDeep: "#71364e",
    surface: "#f8f0f2"
  },
  moss: {
    accent: "#527b54",
    accentSoft: "rgba(82, 123, 84, 0.10)",
    accentMid: "rgba(82, 123, 84, 0.20)",
    accentDeep: "#36533b",
    surface: "#f0f5ef"
  },
  amber: {
    accent: "#a4752f",
    accentSoft: "rgba(202, 163, 93, 0.10)",
    accentMid: "rgba(202, 163, 93, 0.24)",
    accentDeep: "#6b4a1d",
    surface: "#f8f3ea"
  }
};

export function getPersonaVisual(persona: ReadingPersona): PersonaVisual {
  const code = normalizePersonaVisualCode(persona.code);
  const codePatch = code ? codeVisuals[code] : undefined;
  const group = persona.paletteGroup;
  const paletteGroup = codePatch?.paletteGroup ?? (group && Object.prototype.hasOwnProperty.call(paletteFallbacks, group) ? group : "NT");
  const fallback = paletteFallbacks[paletteGroup];
  const label = persona.label ?? fallback.baseLabel;
  const propLabel = codePatch?.propLabel ?? fallback.propLabel;

  return {
    ariaLabel: `${persona.displayTitle ?? label}画像，${propLabel}作为阅读风格隐喻`,
    assetSrc: codePatch?.assetSrc ?? fallback.assetSrc,
    baseKey: fallback.baseKey,
    baseLabel: fallback.baseLabel,
    code,
    propAssetSrc: codePatch?.propAssetSrc,
    propLabel,
    shape: codePatch?.shape ?? fallback.shape,
    tone: persona.accentTone ?? fallback.tone,
    typeLabel: codePatch?.typeLabel ?? fallback.typeLabel
  };
}

export function getPersonaVisualPalette(
  tone: ReadingPersonaAccentTone = "bluegreen"
): PersonaVisualPalette {
  return tonePalettes[tone] ?? tonePalettes.bluegreen;
}

function normalizePersonaVisualCode(code?: string): ReadingPersonaVisualCode | undefined {
  const normalized = typeof code === "string" ? code.trim().toUpperCase() : undefined;
  if (!normalized) {
    return undefined;
  }

  return PERSONA_VISUAL_CODES.includes(normalized as ReadingPersonaVisualCode)
    ? normalized as ReadingPersonaVisualCode
    : undefined;
}
