import { afterEach, describe, expect, it, vi } from "vitest";
import {
  drawPersonaLayers,
  getPersonaLayerMetadata,
  loadDecorativeCanvasImage,
  PERSONA_LAYOUTS,
  placePersonaLayer,
  type VisualLayerMetadata,
  type VisualRect
} from "./persona-layout";
import { getPersonaVisual, PERSONA_VISUAL_CODES } from "./persona-visuals";

function visibleRect(source: VisualLayerMetadata, placed: VisualRect): VisualRect {
  const scale = placed.width / source.width;
  return {
    x: placed.x + source.bounds.x * scale,
    y: placed.y + source.bounds.y * scale,
    width: source.bounds.width * scale,
    height: source.bounds.height * scale
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("shared persona layout", () => {
  it("contains the visible subject of all 16 personas in every report frame without stretching", () => {
    for (const code of PERSONA_VISUAL_CODES) {
      const visual = getPersonaVisual({ status: "complete", code, basisNotice: "", dimensions: [], evidence: [] });
      const layers = getPersonaLayerMetadata(visual);
      for (const layout of Object.values(PERSONA_LAYOUTS)) {
        for (const key of ["base", "prop"] as const) {
          const source = layers[key]!;
          const frame = layout[key];
          const rect = placePersonaLayer(source, frame, layout.width, layout.height);
          const visible = visibleRect(source, rect);
          expect(rect.width / rect.height).toBeCloseTo(source.width / source.height);
          expect(visible.x).toBeGreaterThanOrEqual(frame.x * layout.width - 0.001);
          expect(visible.y).toBeGreaterThanOrEqual(frame.y * layout.height - 0.001);
          expect(visible.x + visible.width).toBeLessThanOrEqual((frame.x + frame.width) * layout.width + 0.001);
          expect(visible.y + visible.height).toBeLessThanOrEqual((frame.y + frame.height) * layout.height + 0.001);
        }
      }
    }
  });

  it.each([
    ["NT", "INTJ"], ["NF", "INFJ"], ["SJ", "ISTJ"], ["SP", "ISTP"]
  ] as const)("uses the same subject bounds for the %s fallback and its representative", (group, code) => {
    const fallback = getPersonaVisual({ status: "complete", paletteGroup: group, basisNotice: "", dimensions: [], evidence: [] });
    const representative = getPersonaVisual({ status: "complete", code, basisNotice: "", dimensions: [], evidence: [] });
    expect(getPersonaLayerMetadata(fallback).base).toEqual(getPersonaLayerMetadata(representative).base);
    expect(getPersonaLayerMetadata(fallback).prop).toBeUndefined();
  });

  it("uses the same placement for Canvas and skips missing layers", () => {
    const visual = getPersonaVisual({ status: "complete", code: "INTJ", basisNotice: "", dimensions: [], evidence: [] });
    const drawImage = vi.fn();
    const context = { drawImage } as unknown as CanvasRenderingContext2D;
    const personaImage = {} as CanvasImageSource;
    const target = { x: 114, y: 352, width: 392, height: 274 };
    drawPersonaLayers(context, visual, { personaImage }, target, "wide");
    const rect = placePersonaLayer(getPersonaLayerMetadata(visual).base, PERSONA_LAYOUTS.wide.base, target.width, target.height);
    expect(drawImage).toHaveBeenCalledTimes(1);
    expect(drawImage).toHaveBeenCalledWith(personaImage, target.x + rect.x, target.y + rect.y, rect.width, rect.height);
    drawPersonaLayers(context, visual, {}, target, "wide");
    expect(drawImage).toHaveBeenCalledTimes(1);
  });
});

describe("optional report decoration loading", () => {
  it("returns no image when a source is absent or loading fails", async () => {
    vi.stubGlobal("Image", class {
      onerror?: () => void;
      set src(_value: string) { queueMicrotask(() => this.onerror?.()); }
    });
    await expect(loadDecorativeCanvasImage()).resolves.toBeUndefined();
    await expect(loadDecorativeCanvasImage("missing.webp")).resolves.toBeUndefined();
  });

  it("stops waiting for a stalled image after the decoration timeout", async () => {
    vi.useFakeTimers();
    vi.stubGlobal("Image", class { src = ""; });
    const pending = loadDecorativeCanvasImage("stalled.webp");
    await vi.advanceTimersByTimeAsync(10000);
    await expect(pending).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
