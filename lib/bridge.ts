import {
  BRIDGE_PREFIX_TO_CONTENT,
  BRIDGE_PREFIX_TO_PAGE,
  type ActiveChatInfo,
  type BridgeHealth,
  type BridgeMethod,
  type BridgeRequest,
  type BridgeResponse,
  type ExtractedStickerAudio,
  type SendSoundStickerParams,
  type SendSoundStickerResult,
} from './bridge-types';

interface PendingCall {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: number;
}

class WaBridgeClient {
  private initialized = false;
  private pending = new Map<string, PendingCall>();
  private counter = 0;

  async init(): Promise<void> {
    if (this.initialized) return;
    this.initialized = true;
    window.addEventListener('message', this.handleMessage);
  }

  private handleMessage = (event: MessageEvent) => {
    if (event.source !== window || typeof event.data !== 'string') return;
    if (!event.data.startsWith(BRIDGE_PREFIX_TO_CONTENT)) return;

    let res: BridgeResponse;
    try {
      res = JSON.parse(
        event.data.slice(BRIDGE_PREFIX_TO_CONTENT.length),
      ) as BridgeResponse;
    } catch {
      return;
    }

    const entry = this.pending.get(res.id);
    if (!entry) return;
    this.pending.delete(res.id);
    window.clearTimeout(entry.timer);

    if (res.ok) {
      entry.resolve(res.result);
    } else {
      entry.reject(
        new Error(res.error || 'Gagal berkomunikasi dengan WhatsApp Web.'),
      );
    }
  };

  private call<T>(
    method: BridgeMethod,
    payload?: unknown,
    timeoutMs = 30_000,
  ): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const id = `req_${++this.counter}_${Date.now()}`;
      const timer = window.setTimeout(() => {
        this.pending.delete(id);
        reject(new Error('Waktu tunggu habis saat menghubungi WhatsApp Web.'));
      }, timeoutMs);

      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });

      const req: BridgeRequest = { id, method, payload };
      // Pass a primitive string to avoid Firefox XrayWrapper cross-compartment object errors
      window.postMessage(BRIDGE_PREFIX_TO_PAGE + JSON.stringify(req), '*');
    });
  }

  async health(): Promise<BridgeHealth> {
    let lastErr: unknown;
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        return await this.call<BridgeHealth>('health', undefined, 2_000);
      } catch (err) {
        lastErr = err;
        await new Promise((r) => window.setTimeout(r, 250));
      }
    }
    throw lastErr instanceof Error
      ? lastErr
      : new Error('Bridge WhatsApp Web tidak merespons.');
  }

  getActiveChat(): Promise<ActiveChatInfo | null> {
    return this.call<ActiveChatInfo | null>('getActiveChat', undefined, 5_000);
  }

  sendSoundSticker(
    params: SendSoundStickerParams,
  ): Promise<SendSoundStickerResult> {
    return this.call<SendSoundStickerResult>('sendSoundSticker', params, 60_000);
  }

  downloadStickerAudio(msgId: string): Promise<ExtractedStickerAudio | null> {
    return this.call<ExtractedStickerAudio | null>(
      'downloadStickerAudio',
      msgId,
      30_000,
    );
  }
}

export const waBridge = new WaBridgeClient();
