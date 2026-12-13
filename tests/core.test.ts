import { describe, expect, it } from 'vitest';
import {
  extractOpusHeadPreSkip,
  muxOggOpus,
  oggCrc32,
} from '../lib/audio/ogg-mux';
import {
  DEFAULT_TRANSFORM,
  clampCropBox,
  computeMediaPlacement,
  createDefaultTextLayer,
  hitTestTextLayerBody,
  normalizeRotationDeg,
} from '../lib/image/compositor';
import { subsampleFramesUniform } from '../lib/image/processor';
import { EditorStore } from '../entrypoints/whatsapp.content/ui/store';
import {
  formatBytes,
  formatDuration,
  MAX_AUDIO_BYTES,
  MAX_STICKER_BYTES,
  validateAudioPayload,
  validateChatTarget,
  validateStickerPayload,
} from '../lib/validate';
import {
  buildWebpFromChunks,
  injectWebpExif,
  muxAnimatedWebp,
  parseWebpChunks,
  readWebpExif,
} from '../lib/webp/riff';

function makeMinimalVp8Webp(width = 512, height = 512): Uint8Array {
  // Minimal synthetic VP8 chunk with valid frame header dimensions at offset 6..9
  const vp8 = new Uint8Array(12);
  vp8[3] = 0x9d;
  vp8[4] = 0x01;
  vp8[5] = 0x2a;
  vp8[6] = width & 0xff;
  vp8[7] = (width >> 8) & 0x3f;
  vp8[8] = height & 0xff;
  vp8[9] = (height >> 8) & 0x3f;
  return buildWebpFromChunks([{ fourcc: 'VP8 ', data: vp8 }]);
}

describe('validate.ts', () => {
  it('blocks channels and status broadcasts', () => {
    expect(validateChatTarget('12345@c.us').valid).toBe(true);
    expect(validateChatTarget('999@g.us').valid).toBe(true);
    expect(validateChatTarget('120363000@newsletter').valid).toBe(false);
    expect(validateChatTarget('status@broadcast').valid).toBe(false);
  });

  it('validates sticker size and mimetype', () => {
    expect(validateStickerPayload(120_000, 'image/webp').valid).toBe(true);
    expect(validateStickerPayload(120_000, 'image/png').valid).toBe(false);
    expect(validateStickerPayload(MAX_STICKER_BYTES + 1, 'image/webp').valid).toBe(
      false,
    );
  });

  it('validates audio size, mimetype, and duration', () => {
    expect(
      validateAudioPayload(48_000, 'audio/ogg; codecs=opus', 3.5).valid,
    ).toBe(true);
    expect(validateAudioPayload(48_000, 'video/mp4', 3.5).valid).toBe(false);
    expect(validateAudioPayload(MAX_AUDIO_BYTES + 1, 'audio/mpeg', 10).valid).toBe(
      false,
    );
    expect(validateAudioPayload(1000, 'audio/ogg', -1).valid).toBe(false);
  });

  it('formats sizes and durations cleanly', () => {
    expect(formatBytes(512)).toBe('512 B');
    expect(formatBytes(412 * 1024)).toBe('412 KB');
    expect(formatDuration(65)).toBe('1:05');
  });
});

describe('lib/webp/riff.ts', () => {
  it('injects and reads back WhatsApp sticker EXIF metadata', () => {
    const base = makeMinimalVp8Webp(512, 512);
    const withExif = injectWebpExif(base, {
      packName: 'Sound Pack',
      author: 'Andika',
      emojis: ['🔊', '😂'],
    });

    const chunks = parseWebpChunks(withExif);
    expect(chunks.some((c) => c.fourcc === 'VP8X')).toBe(true);
    expect(chunks.some((c) => c.fourcc === 'EXIF')).toBe(true);

    const parsed = readWebpExif(withExif);
    expect(parsed?.packName).toBe('Sound Pack');
    expect(parsed?.author).toBe('Andika');
    expect(parsed?.emojis).toEqual(['🔊', '😂']);
  });

  it('muxes multi-frame animated WebP with ANIM, ANMF, and EXIF chunks', () => {
    const f1 = makeMinimalVp8Webp(512, 512);
    const f2 = makeMinimalVp8Webp(512, 512);
    const animated = muxAnimatedWebp(
      [
        { webpBytes: f1, durationMs: 100 },
        { webpBytes: f2, durationMs: 120 },
      ],
      512,
      512,
      { packName: 'Anim Pack', author: 'Tester' },
    );

    const chunks = parseWebpChunks(animated);
    expect(chunks[0]!.fourcc).toBe('VP8X');
    // VP8X flags should include ANIM (0x02) and EXIF (0x08)
    expect(chunks[0]!.data[0]! & 0x02).toBe(0x02);
    expect(chunks[0]!.data[0]! & 0x08).toBe(0x08);
    expect(chunks.filter((c) => c.fourcc === 'ANIM').length).toBe(1);
    expect(chunks.filter((c) => c.fourcc === 'ANMF').length).toBe(2);
    expect(readWebpExif(animated)?.packName).toBe('Anim Pack');
  });

  it('encodes ANMF sub-rect offsets in 2-pixel units and sets VP8X alpha flag', () => {
    const subFrame = makeMinimalVp8Webp(512, 288);
    const animated = muxAnimatedWebp(
      [
        { webpBytes: subFrame, durationMs: 67, x: 0, y: 112 },
        { webpBytes: subFrame, durationMs: 67, x: 0, y: 113 }, // odd y should floor to even 112
      ],
      512,
      512,
    );

    const chunks = parseWebpChunks(animated);
    // VP8X alpha flag (0x10) must be set when frames are sub-rects
    expect(chunks[0]!.fourcc).toBe('VP8X');
    expect(chunks[0]!.data[0]! & 0x10).toBe(0x10);

    const anmf = chunks.filter((c) => c.fourcc === 'ANMF');
    expect(anmf.length).toBe(2);
    // Frame Y at offset 3..5 is stored divided by 2 -> 112 / 2 = 56
    const y0 = anmf[0]!.data[3]! | (anmf[0]!.data[4]! << 8) | (anmf[0]!.data[5]! << 16);
    const y1 = anmf[1]!.data[3]! | (anmf[1]!.data[4]! << 8) | (anmf[1]!.data[5]! << 16);
    expect(y0).toBe(56);
    expect(y1).toBe(56);
  });
});

describe('lib/image/processor.ts', () => {
  it('subsamples frames with uniform constant duration (no jitter)', () => {
    const raw = Array.from({ length: 40 }, (_, idx) => ({
      id: idx,
      durationMs: 100,
    }));
    const sampled = subsampleFramesUniform(raw, 25);
    expect(sampled.length).toBe(25);
    // Total duration preserved: 40 * 100 = 4000ms -> 4000 / 25 = 160ms per frame
    const totalMs = sampled.reduce((sum, f) => sum + f.durationMs, 0);
    expect(totalMs).toBe(4000);
    for (const f of sampled) {
      expect(f.durationMs).toBe(160);
    }
  });
});

describe('EditorStore independent timeline trims', () => {
  it('keeps video and audio trims completely independent when dragged', () => {
    const store = new EditorStore();
    store.visual = {
      file: new File([''], 'clip.mp4', { type: 'video/mp4' }),
      kind: 'video',
      durationSec: 20,
      hasVideoAudio: true,
      previewUrl: 'blob:mock',
    };
    store.audio = {
      buffer: {} as AudioBuffer,
      durationSec: 20,
      peaks: [0.5, 0.8],
      originalBlob: new Blob([''], { type: 'audio/ogg' }),
      originalMimetype: 'audio/ogg',
    };
    store.animStart = 0;
    store.animEnd = 6;
    store.audioStart = 0;
    store.audioEnd = 20;

    // Move video right -> audio must NOT move
    store.setAnimTrim(8, 13);
    expect(store.animStart).toBe(8);
    expect(store.animEnd).toBe(13);
    expect(store.audioStart).toBe(0);
    expect(store.audioEnd).toBe(20);

    // Move audio before video start and longer than 6s -> video must NOT move
    store.setAudioTrim(1.5, 10.5);
    expect(store.audioStart).toBe(1.5);
    expect(store.audioEnd).toBe(10.5);
    expect(store.animStart).toBe(8);
    expect(store.animEnd).toBe(13);

    // One-shot sync copies range once without locking subsequent video edits
    store.syncAudioTrimToVideoOnce();
    expect(store.audioStart).toBe(8);
    expect(store.audioEnd).toBe(13);

    store.setAnimTrim(12, 17);
    expect(store.audioStart).toBe(8);
    expect(store.audioEnd).toBe(13);

    // Reset audio full restores 0..20
    store.resetAudioTrimFull();
    expect(store.audioStart).toBe(0);
    expect(store.audioEnd).toBe(20);
  });
});

describe('lib/audio/ogg-mux.ts', () => {
  it('builds a valid Ogg Opus stream with BOS, OpusHead, OpusTags, and EOS pages', () => {
    const fakePacket = new Uint8Array([0xf8, 0xff, 0xfe, 0x01, 0x02, 0x03]);
    const ogg = muxOggOpus([
      { data: fakePacket, samples48k: 960 },
      { data: fakePacket, samples48k: 960 },
    ]);

    const decoder = new TextDecoder();
    // First page starts with OggS
    expect(decoder.decode(ogg.subarray(0, 4))).toBe('OggS');
    // Header type of page 0 is BOS (0x02)
    expect(ogg[5]).toBe(0x02);
    // Contains OpusHead and OpusTags signatures
    const fullText = decoder.decode(ogg);
    expect(fullText.includes('OpusHead')).toBe(true);
    expect(fullText.includes('OpusTags')).toBe(true);

    // Verify page 0 CRC matches recalculated CRC with zeroed CRC field
    const segCount0 = ogg[26]!;
    let page0Payload = 0;
    for (let i = 0; i < segCount0; i++) page0Payload += ogg[27 + i]!;
    const page0 = ogg.subarray(0, 27 + segCount0 + page0Payload);
    const storedCrc =
      (page0[22]! |
        (page0[23]! << 8) |
        (page0[24]! << 16) |
        (page0[25]! << 24)) >>>
      0;
    const copy = new Uint8Array(page0);
    copy[22] = copy[23] = copy[24] = copy[25] = 0;
    expect(oggCrc32(copy)).toBe(storedCrc);

    // Parse all Ogg pages and verify RFC 7845 granule position starts at 0 (not preSkip)
    const pageGranules: number[] = [];
    let off = 0;
    while (off + 27 <= ogg.length) {
      expect(decoder.decode(ogg.subarray(off, off + 4))).toBe('OggS');
      const granLow =
        (ogg[off + 6]! |
          (ogg[off + 7]! << 8) |
          (ogg[off + 8]! << 16) |
          (ogg[off + 9]! << 24)) >>>
        0;
      pageGranules.push(granLow);
      const segCount = ogg[off + 26]!;
      let payloadLen = 0;
      for (let i = 0; i < segCount; i++) payloadLen += ogg[off + 27 + i]!;
      off += 27 + segCount + payloadLen;
    }
    expect(pageGranules).toEqual([0, 0, 1920]);
  });

  it('extracts preSkip from WebCodecs OpusHead and trims EOS granule to totalInputSamples', () => {
    const opusHead = new Uint8Array(19);
    opusHead.set(new TextEncoder().encode('OpusHead'), 0);
    opusHead[8] = 1;
    opusHead[9] = 1;
    opusHead[10] = 0x38; // 312 LE
    opusHead[11] = 0x01;
    expect(extractOpusHeadPreSkip(opusHead)).toBe(312);
    expect(extractOpusHeadPreSkip(new Uint8Array([1, 2, 3]))).toBeUndefined();

    const fakePacket = new Uint8Array([0xf8, 0xff, 0xfe, 0x01]);
    const ogg = muxOggOpus(
      [
        { data: fakePacket, samples48k: 960 },
        { data: fakePacket, samples48k: 960 },
      ],
      { preSkip: 312, totalInputSamples: 1400 },
    );

    // Find last page granule -> should equal preSkip + totalInputSamples = 1712
    let off = 0;
    let lastGranule = 0;
    while (off + 27 <= ogg.length) {
      lastGranule =
        (ogg[off + 6]! |
          (ogg[off + 7]! << 8) |
          (ogg[off + 8]! << 16) |
          (ogg[off + 9]! << 24)) >>>
        0;
      const segCount = ogg[off + 26]!;
      let payloadLen = 0;
      for (let i = 0; i < segCount; i++) payloadLen += ogg[off + 27 + i]!;
      off += 27 + segCount + payloadLen;
    }
    expect(lastGranule).toBe(1712);
  });
});

describe('lib/image/compositor.ts', () => {
  it('normalizes rotation and clamps crop boxes safely', () => {
    expect(normalizeRotationDeg(-90)).toBe(270);
    expect(normalizeRotationDeg(450)).toBe(90);

    const clamped = clampCropBox({ x: 0.95, y: -0.2, w: 0.5, h: 0.01 });
    expect(clamped.x).toBeCloseTo(0.5, 5);
    expect(clamped.y).toBe(0);
    expect(clamped.w).toBe(0.5);
    expect(clamped.h).toBe(0.08);
  });

  it('computes media placement for rotated and sub-cropped sources', () => {
    const p = computeMediaPlacement(
      1000,
      500,
      {
        ...DEFAULT_TRANSFORM,
        rotationDeg: 90,
        fit: 'contain',
        cropBox: { x: 0, y: 0, w: 1, h: 1 },
      },
      512,
    );
    // 1000x500 rotated 90deg -> oriented 500x1000 -> contain in 512x512 -> destW=256, destH=512
    expect(Math.round(p.destW)).toBe(256);
    expect(Math.round(p.destH)).toBe(512);
    expect(Math.round(p.dx)).toBe(128);
    expect(Math.round(p.dy)).toBe(0);
  });

  it('hit-tests text layers accurately in stage coordinates', () => {
    const layer = createDefaultTextLayer('TITUT ENCODER');
    layer.x = 0.5;
    layer.y = 0.5;
    expect(hitTestTextLayerBody(256, 256, layer, null, 512)).toBe(true);
    expect(hitTestTextLayerBody(10, 10, layer, null, 512)).toBe(false);
  });
});
