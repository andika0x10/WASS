export const STICKER_SIZE_PX = 512;
export const MAX_STICKER_BYTES = 500 * 1024; // 500 KB (standar mulus animated sticker WhatsApp)
export const MAX_AUDIO_BYTES = 16 * 1024 * 1024; // 16 MiB
export const MAX_ANIMATION_SECONDS = 6;

export interface ValidationResult {
  valid: boolean;
  error?: string;
}

export function validateChatTarget(chatId: string): ValidationResult {
  if (!chatId || typeof chatId !== 'string') {
    return { valid: false, error: 'Pilih chat terlebih dahulu.' };
  }
  if (/@\w*newsletter\b/.test(chatId)) {
    return { valid: false, error: 'Stiker bersuara tidak didukung di Channel.' };
  }
  if (/@\w*broadcast\b/.test(chatId)) {
    return { valid: false, error: 'Stiker bersuara tidak didukung di Status.' };
  }
  return { valid: true };
}

export function validateStickerPayload(
  sizeBytes: number,
  mimetype: string,
): ValidationResult {
  if (!mimetype || mimetype.toLowerCase() !== 'image/webp') {
    return { valid: false, error: 'Format stiker harus WebP.' };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, error: 'Data stiker kosong.' };
  }
  if (sizeBytes > MAX_STICKER_BYTES) {
    return {
      valid: false,
      error: `Ukuran stiker terlalu besar (${formatBytes(sizeBytes)}). Maksimal ${formatBytes(MAX_STICKER_BYTES)}.`,
    };
  }
  return { valid: true };
}

export function validateAudioPayload(
  sizeBytes: number,
  mimetype: string,
  duration?: number,
): ValidationResult {
  if (!mimetype || !mimetype.toLowerCase().startsWith('audio/')) {
    return { valid: false, error: 'Format suara harus berupa file audio.' };
  }
  if (!Number.isFinite(sizeBytes) || sizeBytes <= 0) {
    return { valid: false, error: 'Data audio kosong.' };
  }
  if (sizeBytes > MAX_AUDIO_BYTES) {
    const mb = (sizeBytes / (1024 * 1024)).toFixed(1);
    return {
      valid: false,
      error: `Ukuran audio terlalu besar (${mb} MB). Maksimal 16 MB.`,
    };
  }
  if (duration !== undefined && (!Number.isFinite(duration) || duration <= 0)) {
    return { valid: false, error: 'Durasi audio tidak valid.' };
  }
  return { valid: true };
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatDuration(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.round(seconds);
  const mins = Math.floor(total / 60);
  const secs = total % 60;
  return `${mins}:${secs.toString().padStart(2, '0')}`;
}