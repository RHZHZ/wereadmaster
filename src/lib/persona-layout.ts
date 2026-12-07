import metadata from "../assets/visuals/paper-study/layer-metadata.json";
import type { PersonaVisual } from "./persona-visuals";

export type VisualRect = { x: number; y: number; width: number; height: number };
export type VisualLayerMetadata = {
  width: number;
  height: number;
  bounds: VisualRect;
};

export const PERSONA_STYLE_VERSION = metadata.styleVersion;

// Frames describe the visible subject, not the transparent source canvas.
export const PERSONA_LAYOUTS = {
  avatar: {
    width: 320, height: 320,
    base: { x: 0.14, y: 0.04, width: 0.56, height: 0.89 },
    prop: { x: 0.48, y: 0.62, width: 0.45, height: 0.34 }
  },
  poster: {
    width: 410, height: 584,
    base: { x: 0.16, y: 0.45, width: 0.64, height: 0.49 },
    prop: { x: 0.60, y: 0.77, width: 0.32, height: 0.19 }
  },
  wide: {
    width: 392, height: 274,
    base: { x: 0.20, y: 0.08, width: 0.53, height: 0.85 },
    prop: { x: 0.60, y: 0.64, width: 0.33, height: 0.29 }
  },
  story: {
    width: 456, height: 500,
    base: { x: 0.18, y: 0.10, width: 0.60, height: 0.82 },
    prop: { x: 0.60, y: 0.66, width: 0.33, height: 0.27 }
  },
  lifetime: {
    width: 430, height: 322,
    base: { x: 0.20, y: 0.08, width: 0.53, height: 0.85 },
    prop: { x: 0.60, y: 0.64, width: 0.33, height: 0.29 }
  }
} as const;

export type PersonaLayoutVariant = keyof typeof PERSONA_LAYOUTS;
export type PersonaCanvasImages = {
  personaImage?: CanvasImageSource;
  propImage?: CanvasImageSource;
};

export function getPersonaLayerMetadata(visual: Pick<PersonaVisual, "baseKey" | "code">) {
  return {
    base: (visual.code ? metadata.character[visual.code] : metadata.base[visual.baseKey]) as VisualLayerMetadata,
    prop: visual.code ? metadata.prop[visual.code] as VisualLayerMetadata : undefined
  };
}

// Shared by the React adapter and every Canvas report template.
export function placePersonaLayer(
  source: VisualLayerMetadata,
  frame: VisualRect,
  width: number,
  height: number
): VisualRect {
  const bounds = source.bounds;
  const scale = Math.min(frame.width * width / bounds.width, frame.height * height / bounds.height);
  return {
    x: frame.x * width + (frame.width * width - bounds.width * scale) / 2 - bounds.x * scale,
    y: frame.y * height + (frame.height * height - bounds.height * scale) / 2 - bounds.y * scale,
    width: source.width * scale,
    height: source.height * scale
  };
}

export function drawPersonaLayers(
  context: CanvasRenderingContext2D,
  visual: Pick<PersonaVisual, "baseKey" | "code">,
  images: PersonaCanvasImages,
  target: VisualRect,
  variant: PersonaLayoutVariant
) {
  const layout = PERSONA_LAYOUTS[variant];
  const layers = getPersonaLayerMetadata(visual);
  const draw = (image: CanvasImageSource | undefined, source: VisualLayerMetadata | undefined, frame: VisualRect) => {
    if (!image || !source) return;
    const rect = placePersonaLayer(source, frame, target.width, target.height);
    context.drawImage(image, target.x + rect.x, target.y + rect.y, rect.width, rect.height);
  };
  draw(images.personaImage, layers.base, layout.base);
  draw(images.propImage, layers.prop, layout.prop);
}

// Decoration may be omitted on failure; report text and metrics remain exportable.
export function loadDecorativeCanvasImage(src?: string): Promise<HTMLImageElement | undefined> {
  if (!src) return Promise.resolve(undefined);
  return new Promise((resolve) => {
    const image = new Image();
    const finish = (result?: HTMLImageElement) => {
      clearTimeout(timer);
      image.onload = null;
      image.onerror = null;
      resolve(result);
    };
    const timer = setTimeout(() => finish(), 10000);
    image.onload = () => finish(image);
    image.onerror = () => finish();
    image.src = src;
  });
}
