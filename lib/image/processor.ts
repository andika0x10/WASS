import {
  DEFAULT_CROP_BOX,
  DEFAULT_TRANSFORM,
  renderStickerFrame,
  type TextLayer,
  type VisualTransform,
} from './compositor';
import {
  MAX_ANIMATION_SECONDS,
  MAX_STICKER_BYTES,
  STICKER_SIZE_PX,
} from '../validate';
import {
  injectWebpExif,
  muxAnimatedWebp,
  type AnimatedWebpFrame,
  type StickerMetadata,
} from '../webp/riff';

export interface CropSquare {
  /** Normalized 0..1 center X */
  cx: number;
  /** Normalized 0..1 center Y */
  cy: number;
  /** Zoom >= 1 (1 = fit inside square, >1 = zoom in) */
  zoom: number;
  /** 'contain' (preserve full image with transparent padding) or 'cover' (fill square) */
  fit: 'contain' | 'cover';
}

export const DEFAULT_CROP: CropSquare = {
  cx: 0.5,
  cy: 0.5,
  zoom: 1,
  fit: 'contain',
};

function toVisualTransform(crop: CropSquare | VisualTransform): VisualTransform {
  if ('cropBox' in crop && 'rotationDeg' in crop) {
    return crop;
  }
  return {
    ...DEFAULT_TRANSFORM,
    cx: crop.cx,
    cy: crop.cy,
    zoom: crop.zoom,
    fit: crop.fit,
    cropBox: { ...DEFAULT_CROP_BOX },
  };
}

export interface VisualSource {
  file: File;
  kind: 'image' | 'animated-image' | 'video';
  durationSec: number;
  hasVideoAudio: boolean;
  previewUrl: string;
}

export async function inspectVisualFile(file: File): Promise<VisualSource> {
  const previewUrl = URL.createObjectURL(file);
  const type = file.type.toLowerCase();

  if (type.startsWith('video/')) {
    const { duration, hasAudio } = await probeVideo(previewUrl);
    return {
      file,
      kind: 'video',
      durationSec: duration,
      hasVideoAudio: hasAudio,
      previewUrl,
    };
  }

  if (type === 'image/gif' || type === 'image/webp') {
    const animated = await probeAnimatedImage(file);
    if (animated.isAnimated) {
      return {
        file,
        kind: 'animated-image',
        durationSec: animated.durationSec,
        hasVideoAudio: false,
        previewUrl,
      };
    }
  }

  return {
    file,
    kind: 'image',
    durationSec: 0,
    hasVideoAudio: false,
    previewUrl,
  };
}

function probeVideo(
  url: string,
): Promise<{ duration: number; hasAudio: boolean }> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    video.preload = 'metadata';
    video.muted = true;
    video.src = url;

    video.onloadedmetadata = () => {
      const duration = Number.isFinite(video.duration) ? video.duration : 5;
      // Heuristic for audio track presence across Chrome & Firefox
      const vAny = video as unknown as Record<string, unknown>;
      const hasAudio =
        Boolean(vAny.mozHasAudio) ||
        (Array.isArray(vAny.audioTracks) && (vAny.audioTracks as unknown[]).length > 0) ||
        (typeof vAny.webkitAudioDecodedByteCount === 'number' &&
          vAny.webkitAudioDecodedByteCount > 0) ||
        true; // Default true for video containers; decodeAudioData confirms later
      resolve({ duration, hasAudio });
    };
    video.onerror = () => reject(new Error('Gagal membaca file video.'));
  });
}

async function probeAnimatedImage(
  file: File,
): Promise<{ isAnimated: boolean; durationSec: number }> {
  const DecoderCtor = (
    globalThis as unknown as {
      ImageDecoder?: new (init: {
        data: BufferSource;
        type: string;
      }) => {
        tracks: {
          ready: Promise<void>;
          selectedTrack: { frameCount: number; animated: boolean } | null;
        };
        decode: (opts: { frameIndex: number }) => Promise<{
          image: { duration?: number; close: () => void };
        }>;
        close: () => void;
      };
    }
  ).ImageDecoder;

  if (!DecoderCtor) {
    return { isAnimated: file.type === 'image/gif', durationSec: 3 };
  }

  try {
    const buf = await file.arrayBuffer();
    const decoder = new DecoderCtor({ data: buf, type: file.type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    if (!track || !track.animated || track.frameCount <= 1) {
      decoder.close();
      return { isAnimated: false, durationSec: 0 };
    }

    // Sample first frame duration to estimate total duration quickly
    const first = await decoder.decode({ frameIndex: 0 });
    const frameDurUs = first.image.duration ?? 100_000;
    first.image.close();
    decoder.close();

    const totalSec = Math.max(0.5, (frameDurUs * track.frameCount) / 1_000_000);
    return { isAnimated: true, durationSec: totalSec };
  } catch {
    return { isAnimated: false, durationSec: 0 };
  }
}

function drawCroppedSquare(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
  crop: CropSquare | VisualTransform,
  textLayers: TextLayer[] = [],
  size = STICKER_SIZE_PX,
): void {
  renderStickerFrame(
    ctx,
    source,
    srcW,
    srcH,
    toVisualTransform(crop),
    textLayers,
    size,
  );
}

function canvasToWebpBytes(
  canvas: HTMLCanvasElement,
  quality: number,
): Uint8Array {
  const dataUrl = canvas.toDataURL('image/webp', quality);
  const prefix = 'data:image/webp;base64,';
  if (!dataUrl.startsWith(prefix)) {
    const actualMime = dataUrl.slice(5, dataUrl.indexOf(';')) || 'unknown';
    throw new Error(
      `Browser mengembalikan ${actualMime} alih-alih image/webp.`,
    );
  }
  const binary = atob(dataUrl.slice(prefix.length));
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function buildStaticStickerWebp(
  file: File,
  crop: CropSquare | VisualTransform,
  meta?: StickerMetadata,
  textLayers: TextLayer[] = [],
): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const canvas = document.createElement('canvas');
  canvas.width = STICKER_SIZE_PX;
  canvas.height = STICKER_SIZE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    bitmap.close();
    throw new Error('Canvas 2D tidak tersedia.');
  }

  drawCroppedSquare(ctx, bitmap, bitmap.width, bitmap.height, crop, textLayers);
  bitmap.close();

  const qualities = [0.92, 0.82, 0.72, 0.6, 0.48, 0.36, 0.25];
  let best: Uint8Array | null = null;

  for (const q of qualities) {
    const raw = canvasToWebpBytes(canvas, q);
    const withExif = meta ? injectWebpExif(raw, meta) : raw;
    best = withExif;
    if (withExif.byteLength <= MAX_STICKER_BYTES) {
      return new Blob([withExif.buffer as ArrayBuffer], { type: 'image/webp' });
    }
  }

  if (best) {
    return new Blob([best.buffer as ArrayBuffer], { type: 'image/webp' });
  }
  throw new Error('Gagal mengompres gambar menjadi stiker WebP.');
}

interface RawFrame {
  canvas: HTMLCanvasElement;
  durationMs: number;
}

async function extractVideoFrames(
  file: File,
  crop: CropSquare | VisualTransform,
  startSec: number,
  endSec: number,
  fps: number,
  textLayers: TextLayer[] = [],
): Promise<RawFrame[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.src = url;

  await new Promise<void>((resolve, reject) => {
    if (video.readyState >= 2) {
      resolve();
      return;
    }
    video.onloadeddata = () => resolve();
    video.onerror = () => reject(new Error('Gagal memuat video.'));
  });

  const safeStart = Math.max(0, startSec);
  const safeEnd = Math.min(
    video.duration || endSec,
    safeStart + MAX_ANIMATION_SECONDS,
    Math.max(safeStart + 0.5, endSec),
  );
  const stepSec = 1 / fps;
  const frames: RawFrame[] = [];

  for (let t = safeStart; t < safeEnd - 0.01; t += stepSec) {
    if (Math.abs(video.currentTime - t) > 0.005) {
      await new Promise<void>((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          video.removeEventListener('seeked', finish);
          resolve();
        };
        video.addEventListener('seeked', finish);
        window.setTimeout(finish, 1500);
        video.currentTime = t;
      });
    }

    const canvas = document.createElement('canvas');
    canvas.width = STICKER_SIZE_PX;
    canvas.height = STICKER_SIZE_PX;
    const ctx = canvas.getContext('2d')!;
    drawCroppedSquare(
      ctx,
      video,
      video.videoWidth,
      video.videoHeight,
      crop,
      textLayers,
    );
    frames.push({ canvas, durationMs: Math.round(stepSec * 1000) });
  }

  URL.revokeObjectURL(url);
  return frames;
}

async function extractAnimatedImageFrames(
  file: File,
  crop: CropSquare | VisualTransform,
  startSec: number,
  endSec: number,
  maxFrames = 60,
  textLayers: TextLayer[] = [],
): Promise<RawFrame[]> {
  const DecoderCtor = (globalThis as unknown as { ImageDecoder?: any })
    .ImageDecoder;
  if (!DecoderCtor) {
    // Fallback: treat as static image if ImageDecoder is unavailable
    const bitmap = await createImageBitmap(file);
    const canvas = document.createElement('canvas');
    canvas.width = STICKER_SIZE_PX;
    canvas.height = STICKER_SIZE_PX;
    drawCroppedSquare(
      canvas.getContext('2d')!,
      bitmap,
      bitmap.width,
      bitmap.height,
      crop,
      textLayers,
    );
    bitmap.close();
    return [{ canvas, durationMs: 100 }];
  }

  const buf = await file.arrayBuffer();
  const decoder = new DecoderCtor({ data: buf, type: file.type });
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack;
  const frameCount: number = track?.frameCount ?? 1;

  const frames: RawFrame[] = [];
  let elapsedSec = 0;
  const maxDurSec = Math.min(endSec, startSec + MAX_ANIMATION_SECONDS);

  for (let i = 0; i < frameCount && frames.length < maxFrames; i++) {
    const res = await decoder.decode({ frameIndex: i });
    const img = res.image;
    const durSec = Math.max(0.02, (img.duration ?? 100_000) / 1_000_000);

    if (elapsedSec + durSec >= startSec && elapsedSec < maxDurSec) {
      const canvas = document.createElement('canvas');
      canvas.width = STICKER_SIZE_PX;
      canvas.height = STICKER_SIZE_PX;
      const ctx = canvas.getContext('2d')!;
      drawCroppedSquare(
        ctx,
        img,
        img.displayWidth,
        img.displayHeight,
        crop,
        textLayers,
      );
      frames.push({ canvas, durationMs: Math.round(durSec * 1000) });
    }

    img.close();
    elapsedSec += durSec;
    if (elapsedSec >= maxDurSec) break;
  }

  decoder.close();
  return frames;
}

export async function buildAnimatedStickerWebp(
  source: VisualSource,
  crop: CropSquare | VisualTransform,
  trim: { startSec: number; endSec: number },
  meta?: StickerMetadata,
  onProgress?: (pct: number) => void,
  textLayers: TextLayer[] = [],
): Promise<Blob> {
  onProgress?.(10);
  const rawFrames =
    source.kind === 'video'
      ? await extractVideoFrames(
          source.file,
          crop,
          trim.startSec,
          trim.endSec,
          10,
          textLayers,
        )
      : await extractAnimatedImageFrames(
          source.file,
          crop,
          trim.startSec,
          trim.endSec,
          60,
          textLayers,
        );

  if (rawFrames.length <= 1) {
    return buildStaticStickerWebp(source.file, crop, meta, textLayers);
  }

  // Adaptive compression: try lowering quality, then thinning frames if still > 1 MiB
  const attempts: Array<{ quality: number; stride: number }> = [
    { quality: 0.72, stride: 1 },
    { quality: 0.52, stride: 1 },
    { quality: 0.36, stride: 1 },
    { quality: 0.32, stride: 2 },
    { quality: 0.22, stride: 2 },
  ];

  let lastBytes: Uint8Array | null = null;

  for (let a = 0; a < attempts.length; a++) {
    const { quality, stride } = attempts[a]!;
    const encodedFrames: AnimatedWebpFrame[] = [];

    for (let i = 0; i < rawFrames.length; i += stride) {
      let dur = 0;
      for (let k = i; k < Math.min(i + stride, rawFrames.length); k++) {
        dur += rawFrames[k]!.durationMs;
      }
      const webpBytes = canvasToWebpBytes(rawFrames[i]!.canvas, quality);
      encodedFrames.push({ webpBytes, durationMs: dur });
    }

    const muxed = muxAnimatedWebp(
      encodedFrames,
      STICKER_SIZE_PX,
      STICKER_SIZE_PX,
      meta,
    );
    lastBytes = muxed;
    onProgress?.(30 + Math.round(((a + 1) / attempts.length) * 70));

    if (muxed.byteLength <= MAX_STICKER_BYTES) {
      return new Blob([muxed.buffer as ArrayBuffer], { type: 'image/webp' });
    }
  }

  return new Blob([lastBytes!.buffer as ArrayBuffer], { type: 'image/webp' });
}
