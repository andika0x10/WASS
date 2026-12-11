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

/** Margin aman di bawah 500 KB agar animated sticker mulus di WhatsApp Web & HP */
const MAX_ANIMATED_STICKER_BYTES = Math.min(MAX_STICKER_BYTES, 490 * 1024);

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
        (Array.isArray(vAny.audioTracks) &&
          (vAny.audioTracks as unknown[]).length > 0) ||
        (typeof vAny.webkitAudioDecodedByteCount === 'number' &&
          vAny.webkitAudioDecodedByteCount > 0) ||
        true; // Default true for video containers; decodeAudioData confirms later
      video.removeAttribute('src');
      video.load();
      resolve({ duration, hasAudio });
    };
    video.onerror = () => {
      video.removeAttribute('src');
      video.load();
      reject(new Error('Gagal membaca file video.'));
    };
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

function canvasToWebpBytesSync(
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

async function canvasToWebpBytes(
  canvas: HTMLCanvasElement,
  quality: number,
): Promise<Uint8Array> {
  if (typeof canvas.toBlob !== 'function') {
    return canvasToWebpBytesSync(canvas, quality);
  }

  const blob = await new Promise<Blob | null>((resolve) => {
    canvas.toBlob((b) => resolve(b), 'image/webp', quality);
  });

  if (!blob) {
    return canvasToWebpBytesSync(canvas, quality);
  }

  if (blob.type && blob.type !== 'image/webp') {
    throw new Error(`Browser mengembalikan ${blob.type} alih-alih image/webp.`);
  }

  return new Uint8Array(await blob.arrayBuffer());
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
    const raw = await canvasToWebpBytes(canvas, q);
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

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => requestAnimationFrame(() => resolve()));
}

function waitForVideoReadyData(
  video: HTMLVideoElement,
  timeoutMs = 5000,
): Promise<void> {
  if (
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
    video.videoWidth > 0 &&
    video.videoHeight > 0
  ) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timeout menunggu data frame video siap.'));
    }, timeoutMs);

    const onReady = () => {
      if (
        video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA &&
        video.videoWidth > 0
      ) {
        cleanup();
        resolve();
      }
    };

    const onError = () => {
      cleanup();
      reject(new Error('Gagal memuat video.'));
    };

    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('loadeddata', onReady);
      video.removeEventListener('canplay', onReady);
      video.removeEventListener('timeupdate', onReady);
      video.removeEventListener('error', onError);
    };

    video.addEventListener('loadeddata', onReady);
    video.addEventListener('canplay', onReady);
    video.addEventListener('timeupdate', onReady);
    video.addEventListener('error', onError);
  });
}

function seekVideoFrame(
  video: HTMLVideoElement,
  targetTime: number,
  timeoutMs = 5000,
): Promise<void> {
  const maxSeekTime =
    Number.isFinite(video.duration) && video.duration > 0
      ? Math.max(0, video.duration - 0.001)
      : targetTime;
  const clampedTime = Math.min(Math.max(targetTime, 0), maxSeekTime);

  if (
    Math.abs(video.currentTime - clampedTime) < 0.002 &&
    video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA
  ) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    let settled = false;

    const cleanup = () => {
      window.clearTimeout(timer);
      video.removeEventListener('seeked', onSeeked);
      video.removeEventListener('error', onError);
    };

    const onSeeked = () => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve();
    };

    const onError = () => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error('Terjadi error saat seek video.'));
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(new Error(`Timeout seek ke ${clampedTime.toFixed(3)}s.`));
    }, timeoutMs);

    video.addEventListener('seeked', onSeeked, { once: true });
    video.addEventListener('error', onError, { once: true });
    video.currentTime = clampedTime;
  });
}

async function captureVideoFrameToCanvas(
  video: HTMLVideoElement,
  crop: CropSquare | VisualTransform,
  textLayers: TextLayer[],
): Promise<HTMLCanvasElement> {
  // Tunggu 2 tick compositor agar tekstur GPU frame terbaru selesai di-upload
  await waitForAnimationFrame();
  await waitForAnimationFrame();

  const canvas = document.createElement('canvas');
  canvas.width = STICKER_SIZE_PX;
  canvas.height = STICKER_SIZE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D tidak tersedia.');
  }

  // createImageBitmap memaksa decode frame aktif selesai sebelum digambar
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(video);
      try {
        drawCroppedSquare(
          ctx,
          bitmap,
          bitmap.width,
          bitmap.height,
          crop,
          textLayers,
        );
        return canvas;
      } finally {
        bitmap.close();
      }
    } catch {
      // Fallback ke drawImage langsung jika createImageBitmap gagal
    }
  }

  drawCroppedSquare(
    ctx,
    video,
    video.videoWidth,
    video.videoHeight,
    crop,
    textLayers,
  );
  return canvas;
}

async function extractVideoFrames(
  file: File,
  crop: CropSquare | VisualTransform,
  startSec: number,
  endSec: number,
  fps: number,
  textLayers: TextLayer[] = [],
  onProgress?: (ratio: number) => void,
): Promise<RawFrame[]> {
  const url = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';

  // Pasang off-screen di DOM (jangan display: none) agar browser tidak menunda render GPU
  Object.assign(video.style, {
    position: 'fixed',
    left: '-9999px',
    top: '-9999px',
    width: '1px',
    height: '1px',
    opacity: '0.001',
    pointerEvents: 'none',
  });
  document.body.appendChild(video);

  try {
    video.src = url;
    video.load();
    await waitForVideoReadyData(video, 8000);

    // Warm-up hardware decoder sekali agar seek di tengah GOP tidak mengembalikan frame lama
    try {
      await video.play();
      video.pause();
    } catch {
      // Abaikan jika browser memblokir autoplay; lanjutkan seek langsung
    }

    const videoDur =
      Number.isFinite(video.duration) && video.duration > 0
        ? video.duration
        : endSec;
    const safeStart = Math.max(0, startSec);
    const safeEnd = Math.min(
      videoDur,
      safeStart + MAX_ANIMATION_SECONDS,
      Math.max(safeStart + 0.5, endSec),
    );
    const stepSec = 1 / fps;
    const frameDurationMs = Math.round(stepSec * 1000);
    const timestamps: number[] = [];

    for (let t = safeStart; t < safeEnd - 0.01; t += stepSec) {
      timestamps.push(t);
    }

    const frames: RawFrame[] = [];

    for (let i = 0; i < timestamps.length; i++) {
      const targetTime = timestamps[i]!;

      // Retry 1x dengan sedikit offset jika melewati jarak keyframe panjang
      try {
        await seekVideoFrame(video, targetTime, 5000);
      } catch {
        try {
          await seekVideoFrame(video, targetTime + 0.005, 6000);
        } catch {
          // Lanjut ambil frame yang tersedia jika video benar-benar stuck di timestamp ini
        }
      }

      await waitForVideoReadyData(video, 5000);
      const canvas = await captureVideoFrameToCanvas(video, crop, textLayers);
      frames.push({ canvas, durationMs: frameDurationMs });
      onProgress?.((i + 1) / Math.max(1, timestamps.length));
    }

    return frames;
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
    video.remove();
    URL.revokeObjectURL(url);
  }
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

/**
 * Kurangi kepadatan frame secara merata sambil mempertahankan total durasi animasi.
 */
function subsampleFrames(
  frames: RawFrame[],
  targetCount: number,
): RawFrame[] {
  if (frames.length <= targetCount) return frames;

  const safeTarget = Math.max(2, targetCount);
  const step = frames.length / safeTarget;
  const sampled: RawFrame[] = [];

  for (let i = 0; i < safeTarget; i++) {
    const startIdx = Math.floor(i * step);
    const endIdx =
      i === safeTarget - 1 ? frames.length : Math.floor((i + 1) * step);
    let combinedDuration = 0;

    for (let j = startIdx; j < Math.max(startIdx + 1, endIdx); j++) {
      combinedDuration += frames[j]?.durationMs ?? 100;
    }

    sampled.push({
      canvas: frames[startIdx]!.canvas,
      durationMs: combinedDuration,
    });
  }

  return sampled;
}

export async function buildAnimatedStickerWebp(
  source: VisualSource,
  crop: CropSquare | VisualTransform,
  trim: { startSec: number; endSec: number },
  meta?: StickerMetadata,
  onProgress?: (pct: number) => void,
  textLayers: TextLayer[] = [],
): Promise<Blob> {
  onProgress?.(5);
  const rawFrames =
    source.kind === 'video'
      ? await extractVideoFrames(
          source.file,
          crop,
          trim.startSec,
          trim.endSec,
          10,
          textLayers,
          (ratio) => onProgress?.(5 + Math.round(ratio * 40)),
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

  onProgress?.(45);

  // Kompresi adaptif bertahap: turunkan kualitas dulu, lalu kurangi kepadatan frame
  // sampai hasil WebP animasi berada di bawah 490 KB (standar mulus WhatsApp ≤ 500 KB).
  const attempts: Array<{ quality: number; frameRatio: number }> = [
    { quality: 0.68, frameRatio: 1.0 },
    { quality: 0.54, frameRatio: 1.0 },
    { quality: 0.42, frameRatio: 1.0 },
    { quality: 0.48, frameRatio: 0.75 },
    { quality: 0.36, frameRatio: 0.75 },
    { quality: 0.38, frameRatio: 0.55 },
    { quality: 0.28, frameRatio: 0.55 },
    { quality: 0.3, frameRatio: 0.4 },
    { quality: 0.22, frameRatio: 0.4 },
    { quality: 0.2, frameRatio: 0.3 },
    { quality: 0.14, frameRatio: 0.25 },
  ];

  let smallestBytes: Uint8Array | null = null;
  let lastAttemptKey = '';

  for (let a = 0; a < attempts.length; a++) {
    const { quality, frameRatio } = attempts[a]!;
    const targetCount = Math.max(2, Math.round(rawFrames.length * frameRatio));
    const attemptKey = `${targetCount}:${quality}`;
    if (attemptKey === lastAttemptKey) continue;
    lastAttemptKey = attemptKey;

    const sampledFrames = subsampleFrames(rawFrames, targetCount);
    const encodedFrames: AnimatedWebpFrame[] = [];

    for (let i = 0; i < sampledFrames.length; i++) {
      const frame = sampledFrames[i]!;
      const webpBytes = await canvasToWebpBytes(frame.canvas, quality);
      encodedFrames.push({ webpBytes, durationMs: frame.durationMs });
    }

    const muxed = muxAnimatedWebp(
      encodedFrames,
      STICKER_SIZE_PX,
      STICKER_SIZE_PX,
      meta,
    );

    if (!smallestBytes || muxed.byteLength < smallestBytes.byteLength) {
      smallestBytes = muxed;
    }

    onProgress?.(45 + Math.round(((a + 1) / attempts.length) * 55));

    if (muxed.byteLength <= MAX_ANIMATED_STICKER_BYTES) {
      onProgress?.(100);
      return new Blob([muxed.buffer as ArrayBuffer], { type: 'image/webp' });
    }
  }

  onProgress?.(100);
  return new Blob([smallestBytes!.buffer as ArrayBuffer], {
    type: 'image/webp',
  });
}