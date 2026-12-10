import {
  extractOpusHeadPreSkip,
  muxOggOpus,
  type OpusPacket,
} from './ogg-mux';

export interface DecodedAudioInfo {
  buffer: AudioBuffer;
  durationSec: number;
  peaks: number[];
  originalBlob: Blob;
  originalMimetype: string;
}

export interface EncodedAudioResult {
  blob: Blob;
  mimetype: string;
  durationSec: number;
}

export async function decodeAudioBlob(
  blob: Blob,
  barCount = 48,
): Promise<DecodedAudioInfo> {
  const arrayBuf = await blob.arrayBuffer();
  const ctx = new AudioContext();
  try {
    const buffer = await ctx.decodeAudioData(arrayBuf.slice(0));
    const peaks = computeWaveformPeaks(buffer, barCount);
    return {
      buffer,
      durationSec: buffer.duration,
      peaks,
      originalBlob: blob,
      originalMimetype: blob.type || 'audio/mpeg',
    };
  } finally {
    await ctx.close();
  }
}

export function computeWaveformPeaks(
  buffer: AudioBuffer,
  barCount = 48,
): number[] {
  const channel = buffer.getChannelData(0);
  const blockSize = Math.max(1, Math.floor(channel.length / barCount));
  const peaks: number[] = [];
  let maxVal = 0.001;

  for (let i = 0; i < barCount; i++) {
    const start = i * blockSize;
    const end = Math.min(channel.length, start + blockSize);
    let peak = 0;
    for (let j = start; j < end; j++) {
      const abs = Math.abs(channel[j]!);
      if (abs > peak) peak = abs;
    }
    peaks.push(peak);
    if (peak > maxVal) maxVal = peak;
  }

  return peaks.map((p) => Math.max(0.08, p / maxVal));
}

async function resampleTrimmedMono48k(
  buffer: AudioBuffer,
  startSec: number,
  endSec: number,
): Promise<Float32Array> {
  const safeStart = Math.max(0, Math.min(startSec, buffer.duration));
  const safeEnd = Math.max(
    safeStart + 0.1,
    Math.min(endSec, buffer.duration),
  );
  const targetDuration = safeEnd - safeStart;
  const targetRate = 48000;
  const frameCount = Math.ceil(targetDuration * targetRate);

  const offline = new OfflineAudioContext(1, frameCount, targetRate);
  const src = offline.createBufferSource();
  src.buffer = buffer;
  src.connect(offline.destination);
  src.start(0, safeStart, targetDuration);

  const rendered = await offline.startRendering();
  return rendered.getChannelData(0);
}

async function encodeOpusWithWebCodecs(
  pcm48k: Float32Array,
): Promise<Uint8Array | null> {
  const AudioEncoderCtor = (globalThis as unknown as { AudioEncoder?: any })
    .AudioEncoder;
  const AudioDataCtor = (globalThis as unknown as { AudioData?: any })
    .AudioData;
  if (!AudioEncoderCtor || !AudioDataCtor) return null;

  try {
    const support = await AudioEncoderCtor.isConfigSupported({
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 1,
      bitrate: 48_000,
    });
    if (!support?.supported) return null;
  } catch {
    return null;
  }

  try {
    const packets: OpusPacket[] = [];
    let encodeError: Error | null = null;
    let detectedPreSkip: number | undefined;

    const encoder = new AudioEncoderCtor({
      output: (
        chunk: {
          byteLength: number;
          copyTo: (dst: Uint8Array) => void;
          duration?: number;
        },
        metadata?: {
          decoderConfig?: {
            description?: BufferSource;
          };
        },
      ) => {
        if (detectedPreSkip === undefined) {
          detectedPreSkip = extractOpusHeadPreSkip(
            metadata?.decoderConfig?.description,
          );
        }
        const data = new Uint8Array(chunk.byteLength);
        chunk.copyTo(data);
        const samples = chunk.duration
          ? Math.round((chunk.duration / 1_000_000) * 48000)
          : 960;
        packets.push({ data, samples48k: samples });
      },
      error: (err: Error) => {
        encodeError = err;
      },
    });

    encoder.configure({
      codec: 'opus',
      sampleRate: 48000,
      numberOfChannels: 1,
      bitrate: 48_000,
    });

    // Feed 20 ms chunks (960 samples @ 48 kHz)
    const chunkSamples = 960;
    for (let offset = 0; offset < pcm48k.length; offset += chunkSamples) {
      const slice = pcm48k.subarray(
        offset,
        Math.min(offset + chunkSamples, pcm48k.length),
      );
      const frameBuf = new Float32Array(chunkSamples);
      frameBuf.set(slice);

      const audioData = new AudioDataCtor({
        format: 'f32',
        sampleRate: 48000,
        numberOfFrames: chunkSamples,
        numberOfChannels: 1,
        timestamp: Math.round((offset / 48000) * 1_000_000),
        data: frameBuf,
      });
      encoder.encode(audioData);
      audioData.close();
    }

    await encoder.flush();
    encoder.close();

    if (encodeError || packets.length === 0) return null;
    return muxOggOpus(packets, {
      channels: 1,
      inputSampleRate: 48000,
      preSkip: detectedPreSkip,
      totalInputSamples: pcm48k.length,
    });
  } catch {
    return null;
  }
}

function encodeWavFallback(pcm: Float32Array, sampleRate = 48000): Blob {
  const dataLen = pcm.length * 2;
  const buf = new ArrayBuffer(44 + dataLen);
  const view = new DataView(buf);
  const writeStr = (off: number, s: string) => {
    for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i));
  };

  writeStr(0, 'RIFF');
  view.setUint32(4, 36 + dataLen, true);
  writeStr(8, 'WAVE');
  writeStr(12, 'fmt ');
  view.setUint32(16, 16, true);
  view.setUint16(20, 1, true); // PCM
  view.setUint16(22, 1, true); // mono
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, sampleRate * 2, true);
  view.setUint16(32, 2, true);
  view.setUint16(34, 16, true);
  writeStr(36, 'data');
  view.setUint32(40, dataLen, true);

  let offset = 44;
  for (let i = 0; i < pcm.length; i++) {
    const s = Math.max(-1, Math.min(1, pcm[i]!));
    view.setInt16(offset, s < 0 ? s * 0x8000 : s * 0x7fff, true);
    offset += 2;
  }

  return new Blob([buf], { type: 'audio/wav' });
}

async function isOggOpusBlob(blob: Blob): Promise<boolean> {
  try {
    const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
    if (head.length < 36) return false;
    // Check OggS magic at offset 0
    if (
      head[0] !== 0x4f ||
      head[1] !== 0x67 ||
      head[2] !== 0x67 ||
      head[3] !== 0x53
    ) {
      return false;
    }
    const text = new TextDecoder('latin1').decode(head);
    return text.includes('OpusHead');
  } catch {
    return false;
  }
}

export async function prepareStickerAudio(
  decoded: DecodedAudioInfo,
  startSec: number,
  endSec: number,
): Promise<EncodedAudioResult> {
  const isUntrimmed =
    startSec <= 0.05 && Math.abs(endSec - decoded.durationSec) <= 0.1;

  // Only pass through untrimmed OGG directly if it is genuinely Ogg/Opus (not Vorbis)
  if (
    isUntrimmed &&
    decoded.originalMimetype.toLowerCase().includes('audio/ogg') &&
    (await isOggOpusBlob(decoded.originalBlob))
  ) {
    return {
      blob: decoded.originalBlob,
      mimetype: 'audio/ogg; codecs=opus',
      durationSec: Math.max(0.1, decoded.durationSec),
    };
  }

  const pcm48k = await resampleTrimmedMono48k(decoded.buffer, startSec, endSec);
  const durationSec = Math.max(0.1, pcm48k.length / 48000);

  const oggBytes = await encodeOpusWithWebCodecs(pcm48k);
  if (oggBytes) {
    return {
      blob: new Blob([oggBytes.buffer as ArrayBuffer], {
        type: 'audio/ogg; codecs=opus',
      }),
      mimetype: 'audio/ogg; codecs=opus',
      durationSec,
    };
  }

  // Fallback: if untrimmed MP3/M4A/OGG, preserve original; otherwise WAV
  if (isUntrimmed && decoded.originalMimetype.startsWith('audio/')) {
    return {
      blob: decoded.originalBlob,
      mimetype: decoded.originalMimetype,
      durationSec: decoded.durationSec,
    };
  }

  return {
    blob: encodeWavFallback(pcm48k, 48000),
    mimetype: 'audio/wav',
    durationSec,
  };
}

export class MicRecorder {
  private stream: MediaStream | null = null;
  private recorder: MediaRecorder | null = null;
  private chunks: Blob[] = [];

  async start(): Promise<void> {
    this.chunks = [];
    this.stream = await navigator.mediaDevices.getUserMedia({ audio: true });

    const preferredTypes = [
      'audio/ogg; codecs=opus',
      'audio/webm; codecs=opus',
      'audio/webm',
    ];
    const mimeType =
      preferredTypes.find((t) => MediaRecorder.isTypeSupported(t)) || '';

    this.recorder = new MediaRecorder(
      this.stream,
      mimeType ? { mimeType } : undefined,
    );
    this.recorder.ondataavailable = (e) => {
      if (e.data.size > 0) this.chunks.push(e.data);
    };
    this.recorder.start();
  }

  stop(): Promise<Blob> {
    return new Promise((resolve, reject) => {
      if (!this.recorder) {
        reject(new Error('Perekam belum dimulai.'));
        return;
      }
      const rec = this.recorder;
      rec.onstop = () => {
        const type = rec.mimeType || 'audio/webm';
        const blob = new Blob(this.chunks, { type });
        this.cleanup();
        resolve(blob);
      };
      rec.onerror = () => {
        this.cleanup();
        reject(new Error('Gagal menghentikan rekaman.'));
      };
      rec.stop();
    });
  }

  cancel(): void {
    try {
      this.recorder?.stop();
    } catch {
      // ignore
    }
    this.cleanup();
  }

  private cleanup(): void {
    this.stream?.getTracks().forEach((t) => t.stop());
    this.stream = null;
    this.recorder = null;
    this.chunks = [];
  }
}
