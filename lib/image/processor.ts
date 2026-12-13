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

    // Sum frame durations (up to first 200 frames) for accurate GIF/WebP duration
    const sampleLimit = Math.min(track.frameCount, 200);
    let totalUs = 0;
    for (let i = 0; i < sampleLimit; i++) {
      const decoded = await decoder.decode({ frameIndex: i });
      const d = decoded.image.duration ?? 100_000;
      totalUs += d > 0 ? d : 100_000;
      decoded.image.close();
    }
    decoder.close();

    const avgUs = totalUs / Math.max(1, sampleLimit);
    const totalSec = Math.max(0.5, (avgUs * track.frameCount) / 1_000_000);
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

/**
 * Menggunakan toDataURL (mengembalikan string primitif) agar aman dari
 * error Xray / cross-compartment Promise & ArrayBuffer di Firefox content script.
 */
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

function yieldToMain(): Promise<void> {
  return new Promise((resolve) => {
    window.setTimeout(resolve, 0);
  });
}

async function loadStaticImageSource(
  file: File,
): Promise<{ source: CanvasImageSource; width: number; height: number; cleanup: () => void }> {
  if (typeof createImageBitmap === 'function') {
    try {
      const bitmap = await createImageBitmap(file);
      return {
        source: bitmap,
        width: bitmap.width,
        height: bitmap.height,
        cleanup: () => bitmap.close(),
      };
    } catch {
      // Fallback to HTMLImageElement if createImageBitmap fails (e.g. Firefox Xray)
    }
  }

  const url = URL.createObjectURL(file);
  const img = new Image();
  await new Promise<void>((resolve, reject) => {
    img.onload = () => resolve();
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error('Gagal memuat gambar sumber.'));
    };
    img.src = url;
  });
  return {
    source: img,
    width: img.naturalWidth || STICKER_SIZE_PX,
    height: img.naturalHeight || STICKER_SIZE_PX,
    cleanup: () => URL.revokeObjectURL(url),
  };
}

export async function buildStaticStickerWebp(
  file: File,
  crop: CropSquare | VisualTransform,
  meta?: StickerMetadata,
  textLayers: TextLayer[] = [],
): Promise<Blob> {
  const loaded = await loadStaticImageSource(file);
  const canvas = document.createElement('canvas');
  canvas.width = STICKER_SIZE_PX;
  canvas.height = STICKER_SIZE_PX;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    loaded.cleanup();
    throw new Error('Canvas 2D tidak tersedia.');
  }

  try {
    drawCroppedSquare(ctx, loaded.source, loaded.width, loaded.height, crop, textLayers);
  } finally {
    loaded.cleanup();
  }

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

function waitForAnimationFrame(): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      resolve();
    };
    const timer = window.setTimeout(finish, 60);
    window.requestAnimationFrame(finish);
  });
}

function waitForVideoReadyData(
  video: HTMLVideoElement,
  timeoutMs = 5000,
): Promise<void> {
  if (video.readyState >= 2 && video.videoWidth > 0 && video.videoHeight > 0) {
    return Promise.resolve();
  }

  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(() => {
      cleanup();
      reject(new Error('Timeout menunggu data frame video siap.'));
    }, timeoutMs);

    const onReady = () => {
      if (video.readyState >= 2 && video.videoWidth > 0) {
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

/**
 * Warm-up hardware decoder tanpa me-await Promise dari video.play()
 * agar aman dari error Xray lintas compartment di Firefox.
 */
function warmUpVideoDecoder(video: HTMLVideoElement): Promise<void> {
  return new Promise((resolve) => {
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      window.clearTimeout(timer);
      video.removeEventListener('playing', finish);
      video.removeEventListener('timeupdate', finish);
      try {
        video.pause();
      } catch {
        // Abaikan error pause
      }
      resolve();
    };

    const timer = window.setTimeout(finish, 250);
    video.addEventListener('playing', finish, { once: true });
    video.addEventListener('timeupdate', finish, { once: true });

    try {
      void video.play();
    } catch {
      finish();
    }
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
    video.readyState >= 2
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

function waitForVideoFramePresented(
  video: HTMLVideoElement,
  timeoutMs = 80,
): Promise<void> {
  const rvfc = (
    video as unknown as {
      requestVideoFrameCallback?: (cb: () => void) => number;
    }
  ).requestVideoFrameCallback;

  if (typeof rvfc === 'function') {
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        window.clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      try {
        rvfc.call(video, finish);
      } catch {
        finish();
      }
    });
  }

  return waitForAnimationFrame();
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

  // Pasang di dalam viewport (bukan -9999px) agar Chrome/Firefox tidak melakukan
  // off-screen video decode throttling, dan set style satu per satu (aman Firefox Xray).
  video.style.position = 'fixed';
  video.style.left = '0px';
  video.style.top = '0px';
  video.style.width = '4px';
  video.style.height = '4px';
  video.style.opacity = '0.001';
  video.style.zIndex = '-1';
  video.style.pointerEvents = 'none';
  document.body.appendChild(video);

  let canUseVideoBitmap = typeof createImageBitmap === 'function';

  try {
    video.src = url;
    video.load();
    await waitForVideoReadyData(video, 8000);
    await warmUpVideoDecoder(video);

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
    const clipDur = Math.max(0.3, safeEnd - safeStart);
    const frameCount = Math.max(2, Math.round(clipDur * fps));
    const stepSec = clipDur / frameCount;
    const frameDurationMs = Math.max(20, Math.round(stepSec * 1000));
    const timestamps: number[] = [];

    for (let i = 0; i < frameCount; i++) {
      timestamps.push(Math.min(safeEnd - 0.002, safeStart + i * stepSec));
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
          // Lanjut ambil frame yang tersedia jika video stuck di timestamp ini
        }
      }

      await waitForVideoReadyData(video, 5000);
      // Pastikan frame terbaru selesai dipresentasikan ke compositor/GPU
      await waitForVideoFramePresented(video, 80);
      await waitForAnimationFrame();

      const canvas = document.createElement('canvas');
      canvas.width = STICKER_SIZE_PX;
      canvas.height = STICKER_SIZE_PX;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        throw new Error('Canvas 2D tidak tersedia.');
      }

      let drawn = false;
      if (canUseVideoBitmap) {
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
            drawn = true;
          } finally {
            bitmap.close();
          }
        } catch {
          // Nonaktifkan untuk frame berikutnya jika diblokir Xray / browser
          canUseVideoBitmap = false;
        }
      }

      if (!drawn) {
        drawCroppedSquare(
          ctx,
          video,
          video.videoWidth,
          video.videoHeight,
          crop,
          textLayers,
        );
      }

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
  targetFps = 12,
  textLayers: TextLayer[] = [],
  onProgress?: (ratio: number) => void,
): Promise<RawFrame[]> {
  const DecoderCtor = (globalThis as unknown as { ImageDecoder?: any })
    .ImageDecoder;
  if (!DecoderCtor) {
    // Fallback: treat as static image if ImageDecoder is unavailable
    const loaded = await loadStaticImageSource(file);
    const canvas = document.createElement('canvas');
    canvas.width = STICKER_SIZE_PX;
    canvas.height = STICKER_SIZE_PX;
    try {
      drawCroppedSquare(
        canvas.getContext('2d')!,
        loaded.source,
        loaded.width,
        loaded.height,
        crop,
        textLayers,
      );
    } finally {
      loaded.cleanup();
    }
    return [{ canvas, durationMs: 100 }];
  }

  const buf = await file.arrayBuffer();
  const decoder = new DecoderCtor({ data: buf, type: file.type });
  await decoder.tracks.ready;
  const track = decoder.tracks.selectedTrack;
  const frameCount: number = track?.frameCount ?? 1;

  const maxDurSec = Math.min(endSec, startSec + MAX_ANIMATION_SECONDS);
  const clipDurSec = Math.max(0.3, maxDurSec - startSec);
  const stepSec = 1 / Math.max(6, targetFps);
  const frameDurationMs = Math.max(20, Math.round(stepSec * 1000));

  const frames: RawFrame[] = [];
  let elapsedSec = 0;
  let nextSampleSec = startSec;

  for (let i = 0; i < frameCount; i++) {
    const res = await decoder.decode({ frameIndex: i });
    const img = res.image;
    const durSec = Math.max(0.02, (img.duration ?? 100_000) / 1_000_000);
    const frameEndSec = elapsedSec + durSec;

    // Sample uniformly across [startSec, maxDurSec] so high-FPS GIFs (30-50fps)
    // are never truncated early and play smoothly with constant frame timing.
    if (frameEndSec >= nextSampleSec && elapsedSec < maxDurSec) {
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

      while (nextSampleSec < frameEndSec && nextSampleSec < maxDurSec) {
        frames.push({ canvas, durationMs: frameDurationMs });
        nextSampleSec += stepSec;
      }
      onProgress?.(
        Math.min(1, (nextSampleSec - startSec) / Math.max(0.1, clipDurSec)),
      );
    }

    img.close();
    elapsedSec = frameEndSec;
    if (elapsedSec >= maxDurSec) break;
  }

  decoder.close();
  return frames;
}

/**
 * Kurangi kepadatan frame secara merata berbasis waktu dengan durasi per frame
 * yang KONSTAN agar animasi tidak tersendat/jitter (100ms ↔ 200ms).
 */
export function subsampleFramesUniform<T extends { durationMs: number }>(
  frames: T[],
  targetCount: number,
): T[] {
  if (frames.length <= targetCount) return frames;

  const safeTarget = Math.max(2, targetCount);
  let totalMs = 0;
  const cumulativeEndMs: number[] = [];
  for (const f of frames) {
    totalMs += Math.max(10, f.durationMs);
    cumulativeEndMs.push(totalMs);
  }

  const uniformMs = Math.max(20, Math.round(totalMs / safeTarget));
  const sampled: T[] = [];
  let srcIdx = 0;

  for (let i = 0; i < safeTarget; i++) {
    const sampleTimeMs = (i / safeTarget) * totalMs;
    while (
      srcIdx < frames.length - 1 &&
      cumulativeEndMs[srcIdx]! <= sampleTimeMs
    ) {
      srcIdx++;
    }
    const isLast = i === safeTarget - 1;
    const durationMs = isLast
      ? Math.max(20, Math.round(totalMs - uniformMs * (safeTarget - 1)))
      : uniformMs;

    sampled.push({
      ...frames[srcIdx]!,
      durationMs,
    });
  }

  return sampled;
}

interface ContentRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Hitung bounding box konten non-transparan (selaras koordinat genap WebP ANMF).
 * Menghemat 35-50% ukuran file untuk video 16:9 / 9:16 di mode contain.
 */
function detectSharedOpaqueBounds(frames: RawFrame[]): ContentRect | null {
  if (frames.length === 0) return null;
  // Cek 3 frame sampel (awal, tengah, akhir) untuk menentukan bounding box gabungan
  const indices = Array.from(
    new Set([0, Math.floor(frames.length / 2), frames.length - 1]),
  );

  let minX = STICKER_SIZE_PX;
  let minY = STICKER_SIZE_PX;
  let maxX = -1;
  let maxY = -1;

  for (const idx of indices) {
    const ctx = frames[idx]!.canvas.getContext('2d');
    if (!ctx) return null;
    const data = ctx.getImageData(0, 0, STICKER_SIZE_PX, STICKER_SIZE_PX).data;

    for (let y = 0; y < STICKER_SIZE_PX; y += 2) {
      const rowOff = y * STICKER_SIZE_PX * 4;
      for (let x = 0; x < STICKER_SIZE_PX; x += 2) {
        if (data[rowOff + x * 4 + 3]! > 4) {
          if (x < minX) minX = x;
          if (y < minY) minY = y;
          if (x > maxX) maxX = x;
          if (y > maxY) maxY = y;
        }
      }
    }
  }

  if (maxX < minX || maxY < minY) return null;

  // Beri margin kecil 2px dan bulatkan ke koordinat genap untuk WebP ANMF
  const x = Math.max(0, (minX - 2) & ~1);
  const y = Math.max(0, (minY - 2) & ~1);
  const right = Math.min(STICKER_SIZE_PX, (maxX + 4 + 1) & ~1);
  const bottom = Math.min(STICKER_SIZE_PX, (maxY + 4 + 1) & ~1);
  const w = Math.max(2, right - x);
  const h = Math.max(2, bottom - y);

  const areaRatio = (w * h) / (STICKER_SIZE_PX * STICKER_SIZE_PX);
  // Hanya aktifkan crop sub-rect jika menghemat minimal 15% area piksel
  if (areaRatio > 0.85) return null;
  return { x, y, w, h };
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
  const clipDur = Math.max(
    0.5,
    Math.min(MAX_ANIMATION_SECONDS, trim.endSec - trim.startSec),
  );
  // Gunakan FPS awal yang mulus: 15 fps untuk klip <= 3.5d, 12 fps untuk 3.5-6d
  const baseFps = clipDur <= 3.5 ? 15 : 12;

  const rawFrames =
    source.kind === 'video'
      ? await extractVideoFrames(
          source.file,
          crop,
          trim.startSec,
          trim.endSec,
          baseFps,
          textLayers,
          (ratio) => onProgress?.(5 + Math.round(ratio * 40)),
        )
      : await extractAnimatedImageFrames(
          source.file,
          crop,
          trim.startSec,
          trim.endSec,
          baseFps,
          textLayers,
          (ratio) => onProgress?.(5 + Math.round(ratio * 40)),
        );

  if (rawFrames.length <= 1) {
    return buildStaticStickerWebp(source.file, crop, meta, textLayers);
  }

  onProgress?.(45);

  // Deteksi sub-rect konten agar area transparan kosong tidak di-encode berulang di tiap frame
  const contentRect = detectSharedOpaqueBounds(rawFrames);
  let cropCanvas: HTMLCanvasElement | null = null;
  let cropCtx: CanvasRenderingContext2D | null = null;
  if (contentRect) {
    cropCanvas = document.createElement('canvas');
    cropCanvas.width = contentRect.w;
    cropCanvas.height = contentRect.h;
    cropCtx = cropCanvas.getContext('2d');
  }

  // Kompresi adaptif bertahap: pertahankan FPS penuh terlebih dahulu sebelum menurunkan kepadatan frame
  // dengan durasi frame seragam hingga <= 490 KB (standar mulus WhatsApp <= 500 KB).
  const attempts: Array<{ quality: number; frameRatio: number }> = [
    { quality: 0.72, frameRatio: 1.0 },
    { quality: 0.56, frameRatio: 1.0 },
    { quality: 0.42, frameRatio: 1.0 },
    { quality: 0.32, frameRatio: 1.0 },
    { quality: 0.44, frameRatio: 0.8 },
    { quality: 0.32, frameRatio: 0.8 },
    { quality: 0.36, frameRatio: 0.65 },
    { quality: 0.26, frameRatio: 0.65 },
    { quality: 0.3, frameRatio: 0.5 },
    { quality: 0.22, frameRatio: 0.5 },
    { quality: 0.22, frameRatio: 0.38 },
    { quality: 0.16, frameRatio: 0.28 },
  ];

  let smallestBytes: Uint8Array | null = null;
  let lastAttemptKey = '';

  for (let a = 0; a < attempts.length; a++) {
    const { quality, frameRatio } = attempts[a]!;
    const targetCount = Math.max(2, Math.round(rawFrames.length * frameRatio));
    const attemptKey = `${targetCount}:${quality}`;
    if (attemptKey === lastAttemptKey) continue;
    lastAttemptKey = attemptKey;

    const sampledFrames = subsampleFramesUniform(rawFrames, targetCount);
    const encodedFrames: AnimatedWebpFrame[] = [];

    for (let i = 0; i < sampledFrames.length; i++) {
      const frame = sampledFrames[i]!;
      let webpBytes: Uint8Array;
      if (contentRect && cropCanvas && cropCtx) {
        cropCtx.clearRect(0, 0, contentRect.w, contentRect.h);
        cropCtx.drawImage(
          frame.canvas,
          contentRect.x,
          contentRect.y,
          contentRect.w,
          contentRect.h,
          0,
          0,
          contentRect.w,
          contentRect.h,
        );
        webpBytes = canvasToWebpBytes(cropCanvas, quality);
        encodedFrames.push({
          webpBytes,
          durationMs: frame.durationMs,
          x: contentRect.x,
          y: contentRect.y,
        });
      } else {
        webpBytes = canvasToWebpBytes(frame.canvas, quality);
        encodedFrames.push({ webpBytes, durationMs: frame.durationMs });
      }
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

    await yieldToMain();
  }

  onProgress?.(100);
  return new Blob([smallestBytes!.buffer as ArrayBuffer], {
    type: 'image/webp',
  });
}