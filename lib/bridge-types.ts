export const BRIDGE_PREFIX_TO_PAGE = '__WA_SSM_TO_PAGE__:';
export const BRIDGE_PREFIX_TO_CONTENT = '__WA_SSM_TO_CONTENT__:';

export interface ActiveChatInfo {
  id: string;
  name: string;
  isSupported: boolean;
  unsupportedReason?: string;
}

export interface BridgeHealth {
  ready: boolean;
  missingModules: string[];
}

export interface SendSoundStickerParams {
  chatId: string;
  stickerBase64: string;
  audioBase64: string;
  audioMimetype: string;
  audioDuration?: number;
}

export interface SendSoundStickerResult {
  messageId: string;
}

export interface ExtractedStickerAudio {
  audioBase64: string;
  mimetype: string;
  duration?: number;
}

export type BridgeMethod =
  | 'health'
  | 'getActiveChat'
  | 'sendSoundSticker'
  | 'downloadStickerAudio';

export interface BridgeRequest {
  id: string;
  method: BridgeMethod;
  payload?: unknown;
}

export interface BridgeResponse {
  id: string;
  ok: boolean;
  result?: unknown;
  error?: string;
}

export function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result || '');
      const comma = result.indexOf(',');
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(new Error('Gagal membaca data biner.'));
    reader.readAsDataURL(blob);
  });
}

export function base64ToBlob(base64: string, mimetype: string): Blob {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes.buffer as ArrayBuffer], { type: mimetype });
}
