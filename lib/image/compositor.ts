import { STICKER_SIZE_PX } from '../validate';

export interface NormalizedRect {
  /** 0..1 left in oriented media space */
  x: number;
  /** 0..1 top in oriented media space */
  y: number;
  /** 0..1 width in oriented media space */
  w: number;
  /** 0..1 height in oriented media space */
  h: number;
}

export interface VisualTransform {
  /** Normalized 0..1 pan anchor X (0.5 = centered) */
  cx: number;
  /** Normalized 0..1 pan anchor Y (0.5 = centered) */
  cy: number;
  /** Zoom multiplier (1 = fit/fill base scale) */
  zoom: number;
  /** 'contain' = Utuh (transparent padding), 'cover' = Penuh (fill 1:1 square) */
  fit: 'contain' | 'cover';
  /** Clockwise rotation in 90-degree steps: 0, 90, 180, 270 */
  rotationDeg: number;
  /** Horizontal mirror */
  flipX: boolean;
  /** Vertical mirror */
  flipY: boolean;
  /** Non-destructive sub-region crop in oriented image space */
  cropBox: NormalizedRect;
}

export const DEFAULT_CROP_BOX: NormalizedRect = {
  x: 0,
  y: 0,
  w: 1,
  h: 1,
};

export const DEFAULT_TRANSFORM: VisualTransform = {
  cx: 0.5,
  cy: 0.5,
  zoom: 1,
  fit: 'contain',
  rotationDeg: 0,
  flipX: false,
  flipY: false,
  cropBox: { ...DEFAULT_CROP_BOX },
};

export type StickerFontId = 'meme' | 'sans' | 'rounded' | 'serif' | 'mono';

export interface FontOption {
  id: StickerFontId;
  label: string;
  family: string;
  weight: number;
}

export const STICKER_FONTS: FontOption[] = [
  {
    id: 'meme',
    label: 'Meme',
    family: 'Impact, "Arial Black", "Segoe UI Black", sans-serif',
    weight: 900,
  },
  {
    id: 'sans',
    label: 'Modern',
    family: 'system-ui, -apple-system, "Segoe UI", Roboto, sans-serif',
    weight: 800,
  },
  {
    id: 'rounded',
    label: 'Lucu',
    family: '"Trebuchet MS", "Comic Sans MS", cursive, sans-serif',
    weight: 700,
  },
  {
    id: 'serif',
    label: 'Klasik',
    family: 'Georgia, "Times New Roman", serif',
    weight: 700,
  },
  {
    id: 'mono',
    label: 'Kode',
    family: 'ui-monospace, SFMono-Regular, Consolas, monospace',
    weight: 700,
  },
];

export type TextBgStyle = 'none' | 'solid' | 'translucent';

export interface TextLayer {
  id: string;
  text: string;
  /** Normalized 0..1 X center on 512x512 stage */
  x: number;
  /** Normalized 0..1 Y center on 512x512 stage */
  y: number;
  /** Scale multiplier relative to base fontSize */
  scale: number;
  /** Rotation in radians */
  rotationRad: number;
  fontId: StickerFontId;
  /** Base font size in 512x512 logical pixels */
  fontSize: number;
  color: string;
  strokeColor: string;
  /** Outline thickness in 512x512 logical pixels (0 = off) */
  strokeWidth: number;
  bgStyle: TextBgStyle;
  bgColor: string;
  align: 'left' | 'center' | 'right';
}

export interface TextStylePreset {
  id: string;
  label: string;
  previewBg: string;
  previewColor: string;
  previewBorder?: string;
  patch: Partial<
    Pick<
      TextLayer,
      'fontId' | 'color' | 'strokeColor' | 'strokeWidth' | 'bgStyle' | 'bgColor'
    >
  >;
}

export const TEXT_STYLE_PRESETS: TextStylePreset[] = [
  {
    id: 'meme-classic',
    label: 'Meme',
    previewBg: '#0a0a0a',
    previewColor: '#ffffff',
    patch: {
      fontId: 'meme',
      color: '#ffffff',
      strokeColor: '#0a0a0a',
      strokeWidth: 10,
      bgStyle: 'none',
    },
  },
  {
    id: 'pill-white',
    label: 'Box Putih',
    previewBg: '#ffffff',
    previewColor: '#0a0a0a',
    previewBorder: '#d4d4d4',
    patch: {
      fontId: 'sans',
      color: '#0a0a0a',
      strokeColor: '#ffffff',
      strokeWidth: 0,
      bgStyle: 'solid',
      bgColor: '#ffffff',
    },
  },
  {
    id: 'pill-black',
    label: 'Box Hitam',
    previewBg: '#0a0a0a',
    previewColor: '#ffffff',
    patch: {
      fontId: 'sans',
      color: '#ffffff',
      strokeColor: '#0a0a0a',
      strokeWidth: 0,
      bgStyle: 'solid',
      bgColor: '#0a0a0a',
    },
  },
  {
    id: 'meme-yellow',
    label: 'Kuning',
    previewBg: '#0a0a0a',
    previewColor: '#ffd60a',
    patch: {
      fontId: 'meme',
      color: '#ffd60a',
      strokeColor: '#0a0a0a',
      strokeWidth: 10,
      bgStyle: 'none',
    },
  },
  {
    id: 'glass-dark',
    label: 'Transparan',
    previewBg: '#525252',
    previewColor: '#ffffff',
    patch: {
      fontId: 'sans',
      color: '#ffffff',
      strokeColor: '#0a0a0a',
      strokeWidth: 0,
      bgStyle: 'translucent',
      bgColor: '#0a0a0a',
    },
  },
];

export function createDefaultTextLayer(
  text = 'TEKS STIKER',
  indexOffset = 0,
): TextLayer {
  const offset = (indexOffset % 4) * 0.04;
  return {
    id: `txt_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    text,
    x: Math.min(0.82, 0.5 + offset),
    y: Math.min(0.85, 0.8 + offset * 0.5),
    scale: 1,
    rotationRad: 0,
    fontId: 'meme',
    fontSize: 46,
    color: '#ffffff',
    strokeColor: '#0a0a0a',
    strokeWidth: 10,
    bgStyle: 'none',
    bgColor: '#0a0a0a',
    align: 'center',
  };
}

export function getFontOption(fontId: StickerFontId): FontOption {
  return STICKER_FONTS.find((f) => f.id === fontId) ?? STICKER_FONTS[0]!;
}

export function normalizeRotationDeg(deg: number): number {
  const snapped = Math.round(deg / 90) * 90;
  return ((snapped % 360) + 360) % 360;
}

export function getOrientedDimensions(
  rawW: number,
  rawH: number,
  rotationDeg: number,
): { orientedW: number; orientedH: number; rot: number } {
  const rot = normalizeRotationDeg(rotationDeg);
  if (rot === 90 || rot === 270) {
    return { orientedW: rawH, orientedH: rawW, rot };
  }
  return { orientedW: rawW, orientedH: rawH, rot };
}

export function clampCropBox(box: NormalizedRect): NormalizedRect {
  const minSize = 0.08;
  const w = Math.max(minSize, Math.min(1, box.w));
  const h = Math.max(minSize, Math.min(1, box.h));
  const x = Math.max(0, Math.min(1 - w, box.x));
  const y = Math.max(0, Math.min(1 - h, box.y));
  return { x, y, w, h };
}

export interface MediaPlacement {
  /** Cropped destination rect on stage (in stage px) */
  dx: number;
  dy: number;
  destW: number;
  destH: number;
  /** Full uncropped oriented media rect on stage (in stage px) */
  fullX: number;
  fullY: number;
  fullW: number;
  fullH: number;
  scale: number;
  rot: number;
}

export function computeMediaPlacement(
  rawW: number,
  rawH: number,
  transform: VisualTransform,
  stageSize = STICKER_SIZE_PX,
): MediaPlacement {
  const safeRawW = Math.max(1, rawW);
  const safeRawH = Math.max(1, rawH);
  const { orientedW, orientedH, rot } = getOrientedDimensions(
    safeRawW,
    safeRawH,
    transform.rotationDeg,
  );
  const crop = clampCropBox(transform.cropBox);

  const cropW = Math.max(1, orientedW * crop.w);
  const cropH = Math.max(1, orientedH * crop.h);

  const baseScale =
    transform.fit === 'cover'
      ? Math.max(stageSize / cropW, stageSize / cropH)
      : Math.min(stageSize / cropW, stageSize / cropH);
  const scale = baseScale * Math.max(0.25, transform.zoom);

  const destW = cropW * scale;
  const destH = cropH * scale;
  const dx = stageSize / 2 - transform.cx * destW;
  const dy = stageSize / 2 - transform.cy * destH;

  const cropX = orientedW * crop.x;
  const cropY = orientedH * crop.y;

  const fullX = dx - cropX * scale;
  const fullY = dy - cropY * scale;
  const fullW = orientedW * scale;
  const fullH = orientedH * scale;

  return {
    dx,
    dy,
    destW,
    destH,
    fullX,
    fullY,
    fullW,
    fullH,
    scale,
    rot,
  };
}

export function drawTransformedVisual(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  rawW: number,
  rawH: number,
  transform: VisualTransform,
  stageSize = STICKER_SIZE_PX,
): MediaPlacement {
  const placement = computeMediaPlacement(rawW, rawH, transform, stageSize);
  const { dx, dy, destW, destH, fullX, fullY, fullW, fullH, scale, rot } =
    placement;

  ctx.save();
  ctx.beginPath();
  ctx.rect(dx, dy, destW, destH);
  ctx.clip();

  ctx.translate(fullX + fullW / 2, fullY + fullH / 2);
  ctx.scale(transform.flipX ? -1 : 1, transform.flipY ? -1 : 1);
  if (rot !== 0) {
    ctx.rotate((rot * Math.PI) / 180);
  }

  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(
    source,
    -(rawW * scale) / 2,
    -(rawH * scale) / 2,
    rawW * scale,
    rawH * scale,
  );
  ctx.restore();

  return placement;
}

export interface TextLayerMetrics {
  /** Unscaled width in 512-logical units (including padding) */
  width: number;
  /** Unscaled height in 512-logical units (including padding) */
  height: number;
  lines: string[];
  lineWidths: number[];
  lineHeight: number;
  padX: number;
  padY: number;
}

export function measureTextLayer(
  layer: TextLayer,
  ctx?: CanvasRenderingContext2D | null,
): TextLayerMetrics {
  const font = getFontOption(layer.fontId);
  const rawLines = (layer.text || ' ').split(/\r?\n/);
  const lines = rawLines.length > 0 ? rawLines : [' '];
  const fontSize = Math.max(12, layer.fontSize);
  const lineHeight = Math.round(fontSize * 1.2);

  if (ctx) {
    ctx.save();
    ctx.font = `${font.weight} ${fontSize}px ${font.family}`;
  }

  const lineWidths = lines.map((line) => {
    const sample = line.length > 0 ? line : ' ';
    if (ctx) {
      return Math.max(fontSize * 0.4, ctx.measureText(sample).width);
    }
    return Math.max(fontSize * 0.4, sample.length * fontSize * 0.58);
  });

  if (ctx) {
    ctx.restore();
  }

  const maxLineWidth = Math.max(fontSize * 0.6, ...lineWidths);
  const hasBg = layer.bgStyle !== 'none';
  const strokeExtra = layer.strokeWidth > 0 ? layer.strokeWidth : 0;
  const padX = (hasBg ? 18 : 10) + strokeExtra * 0.5;
  const padY = (hasBg ? 10 : 6) + strokeExtra * 0.4;

  return {
    width: maxLineWidth + padX * 2,
    height: lines.length * lineHeight + padY * 2,
    lines,
    lineWidths,
    lineHeight,
    padX,
    padY,
  };
}

function drawRoundedRect(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace('#', '').trim();
  if (clean.length === 3) {
    const r = parseInt(clean[0]! + clean[0]!, 16);
    const g = parseInt(clean[1]! + clean[1]!, 16);
    const b = parseInt(clean[2]! + clean[2]!, 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  if (clean.length >= 6) {
    const r = parseInt(clean.slice(0, 2), 16);
    const g = parseInt(clean.slice(2, 4), 16);
    const b = parseInt(clean.slice(4, 6), 16);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  return `rgba(10, 10, 10, ${alpha})`;
}

export function drawTextLayers(
  ctx: CanvasRenderingContext2D,
  layers: TextLayer[],
  stageSize = STICKER_SIZE_PX,
): void {
  const stageRatio = stageSize / STICKER_SIZE_PX;

  for (const layer of layers) {
    if (!layer.text.trim()) continue;
    const font = getFontOption(layer.fontId);
    const metrics = measureTextLayer(layer, ctx);
    const totalScale = Math.max(0.2, layer.scale) * stageRatio;

    ctx.save();
    ctx.translate(layer.x * stageSize, layer.y * stageSize);
    if (layer.rotationRad !== 0) {
      ctx.rotate(layer.rotationRad);
    }
    ctx.scale(totalScale, totalScale);

    // Background pill/box (CapCut style)
    if (layer.bgStyle !== 'none') {
      const alpha = layer.bgStyle === 'translucent' ? 0.62 : 1;
      ctx.fillStyle = hexToRgba(layer.bgColor, alpha);
      drawRoundedRect(
        ctx,
        -metrics.width / 2,
        -metrics.height / 2,
        metrics.width,
        metrics.height,
        14,
      );
      ctx.fill();
    }

    ctx.font = `${font.weight} ${layer.fontSize}px ${font.family}`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = layer.align;

    const innerWidth = metrics.width - metrics.padX * 2;
    const anchorX =
      layer.align === 'left'
        ? -innerWidth / 2
        : layer.align === 'right'
          ? innerWidth / 2
          : 0;

    const firstLineY =
      -((metrics.lines.length - 1) * metrics.lineHeight) / 2;

    metrics.lines.forEach((line, idx) => {
      const ly = firstLineY + idx * metrics.lineHeight;
      if (layer.strokeWidth > 0) {
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.miterLimit = 2;
        ctx.lineWidth = layer.strokeWidth;
        ctx.strokeStyle = layer.strokeColor;
        ctx.strokeText(line, anchorX, ly);
      }
      ctx.fillStyle = layer.color;
      ctx.fillText(line, anchorX, ly);
    });

    ctx.restore();
  }
}

export function renderStickerFrame(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource | null,
  rawW: number,
  rawH: number,
  transform: VisualTransform,
  textLayers: TextLayer[],
  stageSize = STICKER_SIZE_PX,
): MediaPlacement | null {
  ctx.clearRect(0, 0, stageSize, stageSize);
  let placement: MediaPlacement | null = null;
  if (source && rawW > 0 && rawH > 0) {
    placement = drawTransformedVisual(
      ctx,
      source,
      rawW,
      rawH,
      transform,
      stageSize,
    );
  }
  if (textLayers.length > 0) {
    drawTextLayers(ctx, textLayers, stageSize);
  }
  return placement;
}

/**
 * Converts a point in stage pixel coordinates (0..stageSize) into
 * unscaled 512-space local coordinates relative to a text layer's center.
 */
export function stagePointToTextLocal(
  stageX: number,
  stageY: number,
  layer: TextLayer,
  stageSize = STICKER_SIZE_PX,
): { lx: number; ly: number } {
  const cx = layer.x * stageSize;
  const cy = layer.y * stageSize;
  const dx = stageX - cx;
  const dy = stageY - cy;
  const cos = Math.cos(-layer.rotationRad);
  const sin = Math.sin(-layer.rotationRad);
  const rx = dx * cos - dy * sin;
  const ry = dx * sin + dy * cos;
  const totalScale = Math.max(0.2, layer.scale) * (stageSize / STICKER_SIZE_PX);
  return {
    lx: rx / totalScale,
    ly: ry / totalScale,
  };
}

export function hitTestTextLayerBody(
  stageX: number,
  stageY: number,
  layer: TextLayer,
  ctx: CanvasRenderingContext2D | null,
  stageSize = STICKER_SIZE_PX,
): boolean {
  if (!layer.text.trim()) return false;
  const metrics = measureTextLayer(layer, ctx);
  const { lx, ly } = stagePointToTextLocal(stageX, stageY, layer, stageSize);
  return (
    Math.abs(lx) <= metrics.width / 2 + 6 &&
    Math.abs(ly) <= metrics.height / 2 + 6
  );
}
