/**
 * Minimal RFC 7845 Ogg Opus container muxer.
 * Takes raw Opus packet byte arrays + granule increments (48 kHz samples)
 * and produces a spec-compliant `audio/ogg; codecs=opus` stream.
 */

const OGG_CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let r = i << 24;
    for (let j = 0; j < 8; j++) {
      r = r & 0x80000000 ? (r << 1) ^ 0x04c11db7 : r << 1;
    }
    table[i] = r >>> 0;
  }
  return table;
})();

export function oggCrc32(bytes: Uint8Array): number {
  let crc = 0;
  for (let i = 0; i < bytes.length; i++) {
    crc = ((crc << 8) ^ OGG_CRC_TABLE[((crc >>> 24) ^ bytes[i]!) & 0xff]!) >>> 0;
  }
  return crc >>> 0;
}

function writeU16LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
}

function writeU32LE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = val & 0xff;
  buf[offset + 1] = (val >>> 8) & 0xff;
  buf[offset + 2] = (val >>> 16) & 0xff;
  buf[offset + 3] = (val >>> 24) & 0xff;
}

function writeU64LE(buf: Uint8Array, offset: number, val: number): void {
  const low = val >>> 0;
  const high = Math.floor(val / 0x100000000) >>> 0;
  writeU32LE(buf, offset, low);
  writeU32LE(buf, offset + 4, high);
}

function buildOggPage(
  headerType: number,
  granulePosition: number,
  serial: number,
  pageSeq: number,
  packets: Uint8Array[],
): Uint8Array {
  const segments: number[] = [];
  let payloadLen = 0;

  for (const pkt of packets) {
    payloadLen += pkt.length;
    let remaining = pkt.length;
    while (remaining >= 255) {
      segments.push(255);
      remaining -= 255;
    }
    segments.push(remaining);
  }

  const headerLen = 27 + segments.length;
  const page = new Uint8Array(headerLen + payloadLen);

  // Capture pattern 'OggS'
  page[0] = 0x4f;
  page[1] = 0x67;
  page[2] = 0x67;
  page[3] = 0x53;
  page[4] = 0; // stream structure version
  page[5] = headerType;
  writeU64LE(page, 6, granulePosition);
  writeU32LE(page, 14, serial);
  writeU32LE(page, 18, pageSeq);
  writeU32LE(page, 22, 0); // CRC placeholder
  page[26] = segments.length;

  for (let i = 0; i < segments.length; i++) {
    page[27 + i] = segments[i]!;
  }

  let offset = headerLen;
  for (const pkt of packets) {
    page.set(pkt, offset);
    offset += pkt.length;
  }

  const crc = oggCrc32(page);
  writeU32LE(page, 22, crc);
  return page;
}

function buildOpusHead(channels: number, inputSampleRate: number, preSkip: number): Uint8Array {
  const buf = new Uint8Array(19);
  const sig = new TextEncoder().encode('OpusHead');
  buf.set(sig, 0);
  buf[8] = 1; // version
  buf[9] = channels;
  writeU16LE(buf, 10, preSkip);
  writeU32LE(buf, 12, inputSampleRate);
  writeU16LE(buf, 16, 0); // output gain
  buf[18] = 0; // channel mapping family
  return buf;
}

function buildOpusTags(vendor = 'wa-sound-sticker'): Uint8Array {
  const vendorBytes = new TextEncoder().encode(vendor);
  const buf = new Uint8Array(8 + 4 + vendorBytes.length + 4);
  buf.set(new TextEncoder().encode('OpusTags'), 0);
  writeU32LE(buf, 8, vendorBytes.length);
  buf.set(vendorBytes, 12);
  writeU32LE(buf, 12 + vendorBytes.length, 0); // 0 user comments
  return buf;
}

export interface OpusPacket {
  data: Uint8Array;
  samples48k: number; // typically 960 for 20ms
}

/**
 * Extract preSkip from a WebCodecs OpusHead AudioDecoderConfig.description if present.
 */
export function extractOpusHeadPreSkip(description: BufferSource | undefined): number | undefined {
  if (!description) return undefined;
  const bytes =
    description instanceof ArrayBuffer
      ? new Uint8Array(description)
      : new Uint8Array(description.buffer, description.byteOffset, description.byteLength);
  if (bytes.length < 19) return undefined;
  // Check 'OpusHead' signature
  if (
    bytes[0] !== 0x4f ||
    bytes[1] !== 0x70 ||
    bytes[2] !== 0x75 ||
    bytes[3] !== 0x73 ||
    bytes[4] !== 0x48 ||
    bytes[5] !== 0x65 ||
    bytes[6] !== 0x61 ||
    bytes[7] !== 0x64
  ) {
    return undefined;
  }
  return (bytes[10]! | (bytes[11]! << 8)) >>> 0;
}

export function muxOggOpus(
  packets: OpusPacket[],
  options: {
    channels?: number;
    inputSampleRate?: number;
    preSkip?: number;
    totalInputSamples?: number;
    serial?: number;
  } = {},
): Uint8Array {
  const channels = options.channels ?? 1;
  const inputSampleRate = options.inputSampleRate ?? 48000;
  // Standard Opus 48 kHz encoder lookahead is 312 samples (6.5 ms)
  const preSkip = options.preSkip ?? 312;
  const serial =
    options.serial ?? ((Math.floor(Math.random() * 0xfffffffe) + 1) >>> 0);

  const pages: Uint8Array[] = [];
  let pageSeq = 0;

  // BOS page: OpusHead
  pages.push(
    buildOggPage(0x02, 0, serial, pageSeq++, [
      buildOpusHead(channels, inputSampleRate, preSkip),
    ]),
  );

  // Comment header page: OpusTags
  pages.push(buildOggPage(0x00, 0, serial, pageSeq++, [buildOpusTags()]));

  // RFC 7845 Section 4: granule position counts total decoded 48 kHz samples
  // from the beginning of the stream starting at 0 (including preSkip samples).
  let granule = 0;
  let prevPageGranule = 0;
  let batch: Uint8Array[] = [];
  let batchSegments = 0;

  const flushBatch = (isLast: boolean) => {
    if (batch.length === 0) return;
    let pageGranule = granule;
    if (isLast && options.totalInputSamples !== undefined) {
      const targetEnd = preSkip + options.totalInputSamples;
      if (targetEnd > prevPageGranule && targetEnd <= granule) {
        pageGranule = targetEnd;
      }
    }
    pages.push(
      buildOggPage(isLast ? 0x04 : 0x00, pageGranule, serial, pageSeq++, batch),
    );
    prevPageGranule = pageGranule;
    batch = [];
    batchSegments = 0;
  };

  for (const pkt of packets) {
    const segCount = Math.floor(pkt.data.length / 255) + 1;
    if (batch.length > 0 && (batch.length >= 40 || batchSegments + segCount > 200)) {
      flushBatch(false);
    }
    granule += pkt.samples48k;
    batch.push(pkt.data);
    batchSegments += segCount;
  }

  flushBatch(true);

  let totalLen = 0;
  for (const p of pages) totalLen += p.length;
  const out = new Uint8Array(totalLen);
  let offset = 0;
  for (const p of pages) {
    out.set(p, offset);
    offset += p.length;
  }
  return out;
}
