export interface StickerMetadata {
  packId?: string;
  packName?: string;
  author?: string;
  emojis?: string[];
}

export interface WebpChunk {
  fourcc: string;
  data: Uint8Array;
}

export interface AnimatedWebpFrame {
  webpBytes: Uint8Array;
  durationMs: number;
  /** Optional even X offset inside the 512x512 canvas (default 0) */
  x?: number;
  /** Optional even Y offset inside the 512x512 canvas (default 0) */
  y?: number;
}

const FLAG_ANIM = 0x02;
const FLAG_EXIF = 0x08;
const FLAG_ALPHA = 0x10;
const MAX_U24 = 0xffffff;

function readFourCC(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset]!,
    bytes[offset + 1]!,
    bytes[offset + 2]!,
    bytes[offset + 3]!,
  );
}

function writeFourCC(target: Uint8Array, offset: number, fourcc: string): void {
  for (let i = 0; i < 4; i++) {
    target[offset + i] = fourcc.charCodeAt(i);
  }
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    (bytes[offset]! |
      (bytes[offset + 1]! << 8) |
      (bytes[offset + 2]! << 16) |
      (bytes[offset + 3]! << 24)) >>>
    0
  );
}

function writeU32LE(target: Uint8Array, offset: number, value: number): void {
  target[offset] = value & 0xff;
  target[offset + 1] = (value >>> 8) & 0xff;
  target[offset + 2] = (value >>> 16) & 0xff;
  target[offset + 3] = (value >>> 24) & 0xff;
}

function writeU24LE(target: Uint8Array, offset: number, value: number): void {
  const clamped = Math.min(MAX_U24, Math.max(0, value | 0));
  target[offset] = clamped & 0xff;
  target[offset + 1] = (clamped >>> 8) & 0xff;
  target[offset + 2] = (clamped >>> 16) & 0xff;
}

function hasStickerMetadata(meta?: StickerMetadata): meta is StickerMetadata {
  return Boolean(
    meta &&
      (meta.packId ||
        meta.packName ||
        meta.author ||
        (meta.emojis && meta.emojis.length > 0)),
  );
}

export function parseWebpChunks(bytes: Uint8Array): WebpChunk[] {
  if (bytes.length < 12) {
    throw new Error('Data WebP terlalu pendek.');
  }
  if (readFourCC(bytes, 0) !== 'RIFF' || readFourCC(bytes, 8) !== 'WEBP') {
    throw new Error('Header RIFF WEBP tidak valid.');
  }

  const riffPayloadEnd = Math.min(bytes.length, 8 + readU32LE(bytes, 4));
  const chunks: WebpChunk[] = [];
  let offset = 12;

  while (offset + 8 <= riffPayloadEnd) {
    const fourcc = readFourCC(bytes, offset);
    const size = readU32LE(bytes, offset + 4);
    const dataStart = offset + 8;
    const dataEnd = dataStart + size;
    if (dataEnd > riffPayloadEnd) break;

    chunks.push({
      fourcc,
      data: bytes.subarray(dataStart, dataEnd),
    });

    offset = dataEnd + (size % 2);
  }
  return chunks;
}

export function buildWebpFromChunks(chunks: WebpChunk[]): Uint8Array {
  let bodySize = 4; // 'WEBP'
  for (const chunk of chunks) {
    bodySize += 8 + chunk.data.length + (chunk.data.length % 2);
  }

  const out = new Uint8Array(8 + bodySize);
  writeFourCC(out, 0, 'RIFF');
  writeU32LE(out, 4, bodySize);
  writeFourCC(out, 8, 'WEBP');

  let offset = 12;
  for (const chunk of chunks) {
    writeFourCC(out, offset, chunk.fourcc);
    writeU32LE(out, offset + 4, chunk.data.length);
    out.set(chunk.data, offset + 8);
    offset += 8 + chunk.data.length;
    if (chunk.data.length % 2 === 1) {
      out[offset] = 0;
      offset += 1;
    }
  }
  return out;
}

function getDimensionsAndAlpha(chunks: WebpChunk[]): {
  width: number;
  height: number;
  hasAlpha: boolean;
} {
  const hasAlphChunk = chunks.some((c) => c.fourcc === 'ALPH');

  const vp8 = chunks.find((c) => c.fourcc === 'VP8 ');
  if (
    vp8 &&
    vp8.data.length >= 10 &&
    vp8.data[3] === 0x9d &&
    vp8.data[4] === 0x01 &&
    vp8.data[5] === 0x2a
  ) {
    const d = vp8.data;
    const width = (d[6]! | (d[7]! << 8)) & 0x3fff;
    const height = (d[8]! | (d[9]! << 8)) & 0x3fff;
    if (width > 0 && height > 0) {
      return { width, height, hasAlpha: hasAlphChunk };
    }
  }

  const vp8l = chunks.find((c) => c.fourcc === 'VP8L');
  if (vp8l && vp8l.data.length >= 5 && vp8l.data[0] === 0x2f) {
    const bits = readU32LE(vp8l.data, 1);
    const width = (bits & 0x3fff) + 1;
    const height = ((bits >>> 14) & 0x3fff) + 1;
    const hasAlpha = Boolean((bits >>> 28) & 1);
    return { width, height, hasAlpha };
  }

  const vp8x = chunks.find((c) => c.fourcc === 'VP8X');
  if (vp8x && vp8x.data.length >= 10) {
    const d = vp8x.data;
    const width = (d[4]! | (d[5]! << 8) | (d[6]! << 16)) + 1;
    const height = (d[7]! | (d[8]! << 8) | (d[9]! << 16)) + 1;
    return {
      width,
      height,
      hasAlpha: hasAlphChunk || Boolean(d[0]! & FLAG_ALPHA),
    };
  }

  return { width: 512, height: 512, hasAlpha: hasAlphChunk };
}

function makeVp8xChunk(
  width: number,
  height: number,
  flags: number,
): WebpChunk {
  const data = new Uint8Array(10);
  data[0] = flags & 0x3e; // Hanya bit flag valid (ICC/Alpha/EXIF/XMP/Anim)
  writeU24LE(data, 4, Math.max(0, width - 1));
  writeU24LE(data, 7, Math.max(0, height - 1));
  return { fourcc: 'VP8X', data };
}

export function buildStickerExifPayload(meta: StickerMetadata): Uint8Array {
  const randomId =
    meta.packId ||
    `ssm_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 10)}`;

  const jsonObj = {
    'sticker-pack-id': randomId,
    'sticker-pack-name': meta.packName || '',
    'sticker-pack-publisher': meta.author || '',
    emojis: meta.emojis && meta.emojis.length > 0 ? meta.emojis : [''],
  };

  const jsonBytes = new TextEncoder().encode(JSON.stringify(jsonObj));

  // Minimal TIFF little-endian header WhatsApp dengan 1 IFD entry (tag 0x5741 = "AW")
  const header = new Uint8Array([
    0x49, 0x49, 0x2a, 0x00, 0x08, 0x00, 0x00, 0x00, 0x01, 0x00, 0x41, 0x57,
    0x07, 0x00, 0x00, 0x00, 0x00, 0x00, 0x16, 0x00, 0x00, 0x00,
  ]);
  writeU32LE(header, 14, jsonBytes.length);

  const out = new Uint8Array(header.length + jsonBytes.length);
  out.set(header, 0);
  out.set(jsonBytes, header.length);
  return out;
}

export function injectWebpExif(
  webpBytes: Uint8Array,
  meta: StickerMetadata,
): Uint8Array {
  if (!hasStickerMetadata(meta)) {
    return webpBytes;
  }

  const parsed = parseWebpChunks(webpBytes);
  const existingVp8x = parsed.find((c) => c.fourcc === 'VP8X');
  const otherChunks = parsed.filter(
    (c) => c.fourcc !== 'EXIF' && c.fourcc !== 'VP8X',
  );
  const { width, height, hasAlpha } = getDimensionsAndAlpha(parsed);
  const exifData = buildStickerExifPayload(meta);

  let vp8xChunk: WebpChunk;
  if (existingVp8x && existingVp8x.data.length >= 10) {
    const updated = new Uint8Array(existingVp8x.data);
    updated[0] = (updated[0] ?? 0) | FLAG_EXIF | (hasAlpha ? FLAG_ALPHA : 0);
    vp8xChunk = { fourcc: 'VP8X', data: updated };
  } else {
    let flags = FLAG_EXIF;
    if (hasAlpha) flags |= FLAG_ALPHA;
    vp8xChunk = makeVp8xChunk(width, height, flags);
  }

  return buildWebpFromChunks([
    vp8xChunk,
    ...otherChunks,
    { fourcc: 'EXIF', data: exifData },
  ]);
}

export function readWebpExif(webpBytes: Uint8Array): StickerMetadata | null {
  const chunks = parseWebpChunks(webpBytes);
  const exif = chunks.find((c) => c.fourcc === 'EXIF');
  if (!exif || exif.data.length <= 22) return null;

  try {
    let payloadSlice = exif.data.subarray(22);

    // Baca offset & panjang payload dari TIFF IFD jika header valid (mendukung 22-byte & 26-byte)
    if (
      exif.data[0] === 0x49 &&
      exif.data[1] === 0x49 &&
      exif.data[2] === 0x2a &&
      exif.data[3] === 0x00
    ) {
      const count = readU32LE(exif.data, 14);
      const valueOffset = readU32LE(exif.data, 18);
      if (
        valueOffset >= 22 &&
        count > 0 &&
        valueOffset + count <= exif.data.length
      ) {
        payloadSlice = exif.data.subarray(valueOffset, valueOffset + count);
      }
    }

    const jsonText = new TextDecoder().decode(payloadSlice);
    const parsed = JSON.parse(jsonText) as Record<string, unknown>;
    return {
      packId:
        typeof parsed['sticker-pack-id'] === 'string'
          ? parsed['sticker-pack-id']
          : undefined,
      packName:
        typeof parsed['sticker-pack-name'] === 'string'
          ? parsed['sticker-pack-name']
          : undefined,
      author:
        typeof parsed['sticker-pack-publisher'] === 'string'
          ? parsed['sticker-pack-publisher']
          : undefined,
      emojis: Array.isArray(parsed.emojis)
        ? parsed.emojis.filter((e): e is string => typeof e === 'string')
        : undefined,
    };
  } catch {
    return null;
  }
}

export function muxAnimatedWebp(
  frames: AnimatedWebpFrame[],
  width: number,
  height: number,
  meta?: StickerMetadata,
): Uint8Array {
  if (frames.length === 0) {
    throw new Error('Tidak ada frame untuk stiker animasi.');
  }

  const canvasW = Math.max(1, Math.round(width));
  const canvasH = Math.max(1, Math.round(height));

  let anyAlpha = false;
  const anmfChunks: WebpChunk[] = [];

  for (const frame of frames) {
    const parsed = parseWebpChunks(frame.webpBytes);
    const alphChunk = parsed.find((c) => c.fourcc === 'ALPH');
    const vp8Chunk = parsed.find((c) => c.fourcc === 'VP8 ');
    const vp8lChunk = parsed.find((c) => c.fourcc === 'VP8L');

    // Urutan sub-chunk ANMF sesuai spesifikasi WebP:
    // VP8L berdiri sendiri, atau ALPH (opsional) tepat sebelum VP8.
    let frameSubChunks: WebpChunk[];
    if (vp8lChunk) {
      frameSubChunks = [vp8lChunk];
    } else if (vp8Chunk) {
      frameSubChunks = alphChunk ? [alphChunk, vp8Chunk] : [vp8Chunk];
    } else {
      throw new Error('Frame WebP tidak memiliki bitstream gambar.');
    }

    const info = getDimensionsAndAlpha(parsed);
    if (info.hasAlpha || alphChunk) {
      anyAlpha = true;
    }

    // WebP ANMF Frame X / Frame Y are stored in units of 2 pixels (even offsets)
    const rawX = Number.isFinite(frame.x) ? Math.max(0, Math.floor(frame.x!)) : 0;
    const rawY = Number.isFinite(frame.y) ? Math.max(0, Math.floor(frame.y!)) : 0;
    const frameX = Math.min(Math.max(0, canvasW - 2), rawX - (rawX % 2));
    const frameY = Math.min(Math.max(0, canvasH - 2), rawY - (rawY % 2));
    const frameW = Math.min(canvasW - frameX, Math.max(1, info.width));
    const frameH = Math.min(canvasH - frameY, Math.max(1, info.height));
    const safeDurationMs = Number.isFinite(frame.durationMs)
      ? Math.min(MAX_U24, Math.max(10, Math.round(frame.durationMs)))
      : 100;

    if (frameX > 0 || frameY > 0 || frameW < canvasW || frameH < canvasH) {
      // Sub-rect leaves transparent background around the frame -> canvas needs alpha flag
      anyAlpha = true;
    }

    let subSize = 0;
    for (const sc of frameSubChunks) {
      subSize += 8 + sc.data.length + (sc.data.length % 2);
    }

    const anmfData = new Uint8Array(16 + subSize);
    writeU24LE(anmfData, 0, frameX / 2);
    writeU24LE(anmfData, 3, frameY / 2);
    writeU24LE(anmfData, 6, frameW - 1);
    writeU24LE(anmfData, 9, frameH - 1);
    writeU24LE(anmfData, 12, safeDurationMs);
    // bit 0 = 1 (dispose to background), bit 1 = 1 (do not blend)
    anmfData[15] = 0x03;

    let offset = 16;
    for (const sc of frameSubChunks) {
      writeFourCC(anmfData, offset, sc.fourcc);
      writeU32LE(anmfData, offset + 4, sc.data.length);
      anmfData.set(sc.data, offset + 8);
      offset += 8 + sc.data.length;
      if (sc.data.length % 2 === 1) {
        anmfData[offset] = 0;
        offset += 1;
      }
    }

    anmfChunks.push({ fourcc: 'ANMF', data: anmfData });
  }

  const includeMeta = hasStickerMetadata(meta);

  let flags = FLAG_ANIM;
  if (anyAlpha) flags |= FLAG_ALPHA;
  if (includeMeta) flags |= FLAG_EXIF;

  const animData = new Uint8Array(6); // bgra=0 (transparan), loopCount=0 (loop tak terbatas)
  const allChunks: WebpChunk[] = [
    makeVp8xChunk(canvasW, canvasH, flags),
    { fourcc: 'ANIM', data: animData },
    ...anmfChunks,
  ];

  if (includeMeta) {
    allChunks.push({ fourcc: 'EXIF', data: buildStickerExifPayload(meta) });
  }

  return buildWebpFromChunks(allChunks);
}