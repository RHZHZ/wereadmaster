import { useEffect, useLayoutEffect, useRef, useState } from "react";
import type { PersonaVisual } from "../lib/persona-visuals";
import {
  getPersonaLayerMetadata,
  PERSONA_LAYOUTS,
  PERSONA_STYLE_VERSION,
  placePersonaLayer,
  type PersonaLayoutVariant,
  type VisualLayerMetadata,
  type VisualRect
} from "../lib/persona-layout";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

type PersonaIllustrationProps = {
  className?: string;
  visual: PersonaVisual;
  variant?: PersonaLayoutVariant;
};

export function PersonaIllustration({ className, visual, variant = "avatar" }: PersonaIllustrationProps) {
  const layout = PERSONA_LAYOUTS[variant];
  const hostRef = useRef<HTMLSpanElement>(null);
  const [size, setSize] = useState<{ width: number; height: number }>();
  useBrowserLayoutEffect(() => {
    const host = hostRef.current;
    if (!host) return;
    const updateSize = () => {
      const { width, height } = host.getBoundingClientRect();
      if (width <= 0 || height <= 0) return;
      setSize((previous) => previous?.width === width && previous.height === height ? previous : { width, height });
    };
    updateSize();
    if (typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver(updateSize);
    observer.observe(host);
    return () => observer.disconnect();
  }, []);
  const width = size?.width ?? layout.width;
  const height = size?.height ?? layout.height;
  const layers = getPersonaLayerMetadata(visual);
  const layer = (src: string, source: VisualLayerMetadata, frame: VisualRect, name: string) => {
    const rect = placePersonaLayer(source, frame, width, height);
    return <image
      key={src}
      className={`persona-illustration-${name}`}
      href={src}
      x={rect.x}
      y={rect.y}
      width={rect.width}
      height={rect.height}
      onError={(event) => { event.currentTarget.style.display = "none"; }}
    />;
  };

  return (
    <span
      ref={hostRef}
      className={["persona-illustration", `is-${visual.baseKey.toLowerCase()}`, visual.code ? `is-${visual.code.toLowerCase()}` : "", "paper-study-persona", className]
        .filter(Boolean)
        .join(" ")}
      data-visual-style={PERSONA_STYLE_VERSION}
      data-persona-layout={variant}
      aria-hidden="true"
    >
      <svg viewBox={`0 0 ${width} ${height}`} width="100%" height="100%" focusable="false">
        {layer(visual.assetSrc, layers.base, layout.base, "base")}
        {visual.propAssetSrc && layers.prop ? layer(visual.propAssetSrc, layers.prop, layout.prop, "prop") : null}
      </svg>
    </span>
  );
}
