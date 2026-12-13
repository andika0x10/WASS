import type { VisualSource } from './processor';

export interface FilmstripResult {
  /** Data URLs of small square thumbnails across the visual duration */
  thumbnails: string[];
}

const THUMB_SIZE = 64;

/**
 * Generates lightweight square filmstrip thumbnails asynchronously for
 * CapCut-style timeline tracks without blocking the main UI.
 */
export async function generateFilmstrip(
  source: VisualSource,
  count = 10,
  signal?: AbortSignal,
): Promise<FilmstripResult> {
  if (signal?.aborted) return { thumbnails: [] };

  if (source.kind === 'video') {
    return extractVideoFilmstrip(source.previewUrl, source.durationSec, count, signal);
  }

  if (source.kind === 'animated-image') {
    return extractAnimatedImageFilmstrip(source.file, count, signal);
  }

  // Static image: single thumbnail repeated or 1 tile
  return extractStaticImageThumb(source.previewUrl, signal);
}

async function extractStaticImageThumb(
  url: string,
  signal?: AbortSignal,
): Promise<FilmstripResult> {
  if (signal?.aborted) return { thumbnails: [] };
  const img = new Image();
  img.src = url;
  await new Promise<void>((resolve, reject) => {
    if (img.complete && img.naturalWidth > 0) {
      resolve();
      return;
    }
    img.onload = () => resolve();
    img.onerror = () => reject(new Error('Gagal memuat gambar thumbnail.'));
  });
  if (signal?.aborted) return { thumbnails: [] };

  const canvas = document.createElement('canvas');
  canvas.width = THUMB_SIZE;
  canvas.height = THUMB_SIZE;
  const ctx = canvas.getContext('2d');
  if (!ctx) return { thumbnails: [] };
  drawCoverThumb(ctx, img, img.naturalWidth, img.naturalHeight);
  return { thumbnails: [canvas.toDataURL('image/jpeg', 0.7)] };
}

async function extractVideoFilmstrip(
  url: string,
  durationSec: number,
  count: number,
  signal?: AbortSignal,
): Promise<FilmstripResult> {
  const video = document.createElement('video');
  video.muted = true;
  video.playsInline = true;
  video.preload = 'auto';
  video.src = url;

  try {
    await new Promise<void>((resolve, reject) => {
      if (video.readyState >= 2) {
        resolve();
        return;
      }
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error('Gagal memuat video filmstrip.'));
    });

    if (signal?.aborted) return { thumbnails: [] };

    const dur = Math.max(0.1, Number.isFinite(video.duration) ? video.duration : durationSec);
    const canvas = document.createElement('canvas');
    canvas.width = THUMB_SIZE;
    canvas.height = THUMB_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) return { thumbnails: [] };

    const thumbnails: string[] = [];
    const safeCount = Math.max(2, Math.min(16, count));

    for (let i = 0; i < safeCount; i++) {
      if (signal?.aborted) break;
      const t = Math.min(dur - 0.02, (i / safeCount) * dur);
      await seekVideo(video, Math.max(0, t));
      if (signal?.aborted) break;
      ctx.clearRect(0, 0, THUMB_SIZE, THUMB_SIZE);
      drawCoverThumb(ctx, video, video.videoWidth || THUMB_SIZE, video.videoHeight || THUMB_SIZE);
      thumbnails.push(canvas.toDataURL('image/jpeg', 0.65));
    }

    return { thumbnails };
  } finally {
    video.pause();
    video.removeAttribute('src');
    video.load();
  }
}

async function extractAnimatedImageFilmstrip(
  file: File,
  count: number,
  signal?: AbortSignal,
): Promise<FilmstripResult> {
  const DecoderCtor = (globalThis as unknown as { ImageDecoder?: any })
    .ImageDecoder;
  if (!DecoderCtor) {
    const url = URL.createObjectURL(file);
    try {
      return await extractStaticImageThumb(url, signal);
    } finally {
      URL.revokeObjectURL(url);
    }
  }

  try {
    const buf = await file.arrayBuffer();
    if (signal?.aborted) return { thumbnails: [] };
    const decoder = new DecoderCtor({ data: buf, type: file.type });
    await decoder.tracks.ready;
    const track = decoder.tracks.selectedTrack;
    const frameCount: number = track?.frameCount ?? 1;
    const safeCount = Math.max(2, Math.min(count, frameCount));

    const canvas = document.createElement('canvas');
    canvas.width = THUMB_SIZE;
    canvas.height = THUMB_SIZE;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      decoder.close();
      return { thumbnails: [] };
    }

    const thumbnails: string[] = [];
    for (let i = 0; i < safeCount; i++) {
      if (signal?.aborted) break;
      const frameIndex = Math.min(
        frameCount - 1,
        Math.floor((i / safeCount) * frameCount),
      );
      const res = await decoder.decode({ frameIndex });
      const img = res.image;
      ctx.clearRect(0, 0, THUMB_SIZE, THUMB_SIZE);
      drawCoverThumb(
        ctx,
        img,
        img.displayWidth || THUMB_SIZE,
        img.displayHeight || THUMB_SIZE,
      );
      img.close();
      thumbnails.push(canvas.toDataURL('image/jpeg', 0.65));
    }

    decoder.close();
    return { thumbnails };
  } catch {
    return { thumbnails: [] };
  }
}

function drawCoverThumb(
  ctx: CanvasRenderingContext2D,
  source: CanvasImageSource,
  srcW: number,
  srcH: number,
): void {
  const scale = Math.max(THUMB_SIZE / srcW, THUMB_SIZE / srcH);
  const w = srcW * scale;
  const h = srcH * scale;
  ctx.drawImage(source, (THUMB_SIZE - w) / 2, (THUMB_SIZE - h) / 2, w, h);
}

function seekVideo(video: HTMLVideoElement, timeSec: number): Promise<void> {
  return new Promise((resolve) => {
    if (Math.abs(video.currentTime - timeSec) < 0.015) {
      resolve();
      return;
    }
    let done = false;
    const finish = () => {
      if (done) return;
      done = true;
      video.removeEventListener('seeked', finish);
      resolve();
    };
    video.addEventListener('seeked', finish);
    window.setTimeout(finish, 900);
    video.currentTime = timeSec;
  });
}
