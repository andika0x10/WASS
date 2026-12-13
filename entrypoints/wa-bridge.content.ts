import {
  base64ToBlob,
  blobToBase64,
  BRIDGE_PREFIX_TO_CONTENT,
  BRIDGE_PREFIX_TO_PAGE,
  type ActiveChatInfo,
  type BridgeHealth,
  type BridgeRequest,
  type BridgeResponse,
  type ExtractedStickerAudio,
  type SendSoundStickerParams,
  type SendSoundStickerResult,
} from '../lib/bridge-types';

/**
 * Centralized registry of WhatsApp Web internal module names.
 * Keep all module identifiers here so updates to WA Web only touch this table.
 */
const WA_MODULES = {
  collections: 'WAWebCollections',
  chatGetters: 'WAWebChatGetters',
  userPrefs: 'WAWebUserPrefsMeUser',
  msgKey: 'WAWebMsgKey',
  widFactory: 'WAWebWidFactory',
  ephemeralUtils: 'WAWebGetEphemeralFieldsMsgActionsUtils',
  sendMsgAction: 'WAWebSendMsgChatAction',
  uploadManager: 'WAWebUploadManager',
  uploadQpl: 'WAWebStartMediaUploadQpl',
  opaqueData: 'WAWebMediaOpaqueData',
  prepRawMedia: 'WAWebPrepRawMedia',
  mediaStorage: 'WAWebMediaStorage',
  mmsMediaTypes: 'WAWebMmsMediaTypes',
  mediaDataUtils: 'WAWebMediaDataUtils',
  mediaBlobCache: 'WAWebMediaInMemoryBlobCache',
  mmsV4Upload: 'WAWebMediaMmsV4Upload',
  downloadManager: 'WAWebDownloadManager',
  downloadQpl: 'WAWebStartMediaDownloadQpl',
} as const;

type WaRequire = (name: string) => Record<string, any>;

function getWaRequire(): WaRequire | null {
  const req = (window as unknown as { require?: WaRequire }).require;
  return typeof req === 'function' ? req : null;
}

function tryRequire(name: string): Record<string, any> | null {
  const req = getWaRequire();
  if (!req) return null;
  try {
    return req(name) ?? null;
  } catch {
    return null;
  }
}

function checkHealth(): BridgeHealth {
  const req = getWaRequire();
  if (!req) {
    return { ready: false, missingModules: ['window.require'] };
  }
  const missing: string[] = [];
  for (const modName of Object.values(WA_MODULES)) {
    if (!tryRequire(modName)) {
      missing.push(modName);
    }
  }
  return { ready: missing.length === 0, missingModules: missing };
}

function getActiveChat(): ActiveChatInfo | null {
  const collections = tryRequire(WA_MODULES.collections);
  const chatGetters = tryRequire(WA_MODULES.chatGetters);
  if (!collections?.Chat) return null;

  const active =
    typeof collections.Chat.getActive === 'function'
      ? collections.Chat.getActive()
      : collections.Chat.getModelsArray?.().find((c: any) => c?.active);

  if (!active || !active.id) return null;

  const serializedId: string = active.id._serialized ?? String(active.id);
  const name: string =
    active.formattedTitle ||
    active.name ||
    active.contact?.pushname ||
    active.contact?.name ||
    active.id.user ||
    'Chat aktif';

  const isNewsletter =
    Boolean(chatGetters?.getIsNewsletter?.(active)) ||
    /@\w*newsletter\b/.test(serializedId);
  const isBroadcast =
    Boolean(chatGetters?.getIsBroadcast?.(active)) ||
    /@\w*broadcast\b/.test(serializedId);

  if (isNewsletter) {
    return {
      id: serializedId,
      name,
      isSupported: false,
      unsupportedReason: 'Stiker bersuara tidak didukung di Channel.',
    };
  }
  if (isBroadcast) {
    return {
      id: serializedId,
      name,
      isSupported: false,
      unsupportedReason: 'Stiker bersuara tidak didukung di Status.',
    };
  }

  return { id: serializedId, name, isSupported: true };
}

async function sha256Base64(blob: Blob): Promise<string> {
  const buf = await blob.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buf);
  const bytes = new Uint8Array(digest);
  let binary = '';
  for (let i = 0; i < bytes.length; i++) {
    binary += String.fromCharCode(bytes[i]!);
  }
  return btoa(binary);
}

function randomMediaKey(length = 32): string {
  const chars =
    'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
  const rand = new Uint8Array(length);
  crypto.getRandomValues(rand);
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[rand[i]! % chars.length];
  }
  return out;
}

async function uploadStickerBlob(stickerBlob: Blob): Promise<Record<string, any>> {
  const uploadManager = tryRequire(WA_MODULES.uploadManager);
  const uploadQpl = tryRequire(WA_MODULES.uploadQpl);
  if (!uploadManager || !uploadQpl) {
    throw new Error('Modul upload stiker WhatsApp tidak tersedia.');
  }

  const file = new File([stickerBlob], 'sticker.webp', {
    type: 'image/webp',
  });
  const filehash = await sha256Base64(file);
  const mediaKey = randomMediaKey(32);
  const controller = new AbortController();

  const uploaded = await uploadManager.encryptAndUpload({
    blob: file,
    type: 'sticker',
    signal: controller.signal,
    mediaKey,
    uploadQpl: uploadQpl.startMediaUploadQpl({ entryPoint: 'MediaUpload' }),
  });

  return {
    ...uploaded,
    clientUrl: uploaded.url,
    deprecatedMms3Url: uploaded.url,
    uploadhash: uploaded.encFilehash,
    size: file.size,
    type: 'sticker',
    filehash,
  };
}

function extFromAudioMimetype(mimetype: string): string {
  const lower = mimetype.toLowerCase();
  if (lower.includes('ogg') || lower.includes('opus')) return 'ogg';
  if (lower.includes('wav')) return 'wav';
  if (lower.includes('mp4') || lower.includes('m4a') || lower.includes('aac')) {
    return 'm4a';
  }
  if (lower.includes('webm')) return 'webm';
  return 'mp3';
}

async function uploadAudioBlob(
  audioBlob: Blob,
  mimetype: string,
): Promise<Record<string, any>> {
  const OpaqueData = tryRequire(WA_MODULES.opaqueData);
  const prepRawMediaMod = tryRequire(WA_MODULES.prepRawMedia);
  const mediaStorage = tryRequire(WA_MODULES.mediaStorage);
  const mmsMediaTypes = tryRequire(WA_MODULES.mmsMediaTypes);
  const mediaDataUtils = tryRequire(WA_MODULES.mediaDataUtils);
  const mediaBlobCache = tryRequire(WA_MODULES.mediaBlobCache);
  const mmsV4Upload = tryRequire(WA_MODULES.mmsV4Upload);

  if (
    !OpaqueData ||
    !prepRawMediaMod ||
    !mediaStorage ||
    !mmsMediaTypes ||
    !mediaDataUtils ||
    !mediaBlobCache ||
    !mmsV4Upload
  ) {
    throw new Error('Modul upload audio WhatsApp tidak tersedia.');
  }

  const ext = extFromAudioMimetype(mimetype);
  const file = new File([audioBlob], `sticker_audio.${ext}`, {
    type: mimetype,
  });

  const opaque = await OpaqueData.createFromData(file, mimetype);
  const prep = prepRawMediaMod.prepRawMedia(opaque, {
    asSticker: false,
    asGif: false,
    isPtt: false,
    asDocument: false,
  });
  const mediaData = await prep.waitForPrep();

  if (!mediaData.filehash) {
    throw new Error('Gagal menyiapkan hash audio untuk diunggah.');
  }

  const mediaObject = mediaStorage.getOrCreateMediaObject(mediaData.filehash);
  if (mediaData.type && mediaData.type !== 'audio' && mediaData.type !== 'ptt') {
    console.warn(
      '[SoundSticker:bridge] prepRawMedia classified audio as',
      mediaData.type,
      'for mimetype',
      mimetype,
      '— forcing audio mediaType for HKDF encryption.',
    );
  }
  // Always encrypt stickerAudio using WhatsApp Audio Keys ('audio'), never 'document'
  const mediaType = mmsMediaTypes.msgToMediaType({
    type: 'audio',
    isGif: false,
    isNewsletter: false,
  });

  if (!(mediaData.mediaBlob instanceof (OpaqueData as any))) {
    mediaData.mediaBlob = await OpaqueData.createFromData(
      mediaData.mediaBlob,
      mediaData.mediaBlob.type || mimetype,
    );
  }

  mediaData.renderableUrl = mediaData.mediaBlob.url();
  mediaObject.consolidate(mediaData.toJSON());
  mediaData.mediaBlob.autorelease();

  const shouldCache = mediaDataUtils.shouldUseMediaCache(
    mmsMediaTypes.castToV4(mediaType),
  );
  if (shouldCache && mediaData.mediaBlob instanceof (OpaqueData as any)) {
    mediaBlobCache.InMemoryMediaBlobCache.put(
      mediaObject.filehash,
      mediaData.mediaBlob.formData(),
    );
  }

  const effectiveMimetype = mimetype || mediaData.mimetype || 'audio/ogg; codecs=opus';

  const uploaded = await mmsV4Upload.uploadMedia({
    mimetype: effectiveMimetype,
    mediaObject,
    mediaType,
  });

  const entry = uploaded?.mediaEntry;
  if (!entry) {
    throw new Error('Gagal mengunggah audio ke server WhatsApp.');
  }

  return {
    directPath: entry.directPath,
    deprecatedMms3Url:
      entry.deprecatedMms3Url || entry.mmsUrl || entry.clientUrl,
    mediaKey: entry.mediaKey,
    mediaKeyTimestamp: entry.mediaKeyTimestamp,
    filehash: mediaObject.filehash,
    encFilehash: entry.encFilehash,
    size: mediaObject.size ?? audioBlob.size,
    mimetype: effectiveMimetype,
  };
}

async function sendSoundSticker(
  params: SendSoundStickerParams,
): Promise<SendSoundStickerResult> {
  const health = checkHealth();
  if (!health.ready) {
    throw new Error(
      `WhatsApp Web belum siap atau versi belum didukung (modul hilang: ${health.missingModules.join(', ')}).`,
    );
  }

  const collections = tryRequire(WA_MODULES.collections)!;
  const userPrefs = tryRequire(WA_MODULES.userPrefs)!;
  const MsgKey = tryRequire(WA_MODULES.msgKey)!;
  const widFactory = tryRequire(WA_MODULES.widFactory)!;
  const ephemeralUtils = tryRequire(WA_MODULES.ephemeralUtils)!;
  const sendMsgAction = tryRequire(WA_MODULES.sendMsgAction)!;

  const chat =
    collections.Chat.get(params.chatId) || collections.Chat.getActive?.();
  if (!chat) {
    throw new Error('Chat tujuan tidak ditemukan.');
  }

  const stickerBlob = base64ToBlob(params.stickerBase64, 'image/webp');
  const audioBlob = base64ToBlob(params.audioBase64, params.audioMimetype);

  const [stickerMedia, audioMedia] = await Promise.all([
    uploadStickerBlob(stickerBlob),
    uploadAudioBlob(audioBlob, params.audioMimetype),
  ]);

  const lidUser = userPrefs.getMaybeMeLidUser();
  const pnUser = userPrefs.getMaybeMePnUser();
  const newId = await MsgKey.newId();

  let from = chat.id.isLid?.() ? lidUser : pnUser;
  let participant: unknown;

  if (typeof chat.id?.isGroup === 'function' && chat.id.isGroup()) {
    from = chat.groupMetadata?.isLidAddressingMode ? lidUser : pnUser;
    participant = widFactory.asUserWidOrThrow(from);
  }

  const msgKey = new (MsgKey as any)({
    from,
    to: chat.id,
    id: newId,
    participant,
    selfDir: 'out',
  });

  const ephemeralFields = ephemeralUtils.getEphemeralFields(chat) || {};

  const messagePayload: Record<string, any> = {
    id: msgKey,
    ack: 0,
    body: undefined,
    from,
    to: chat.id,
    local: true,
    self: 'out',
    t: Math.floor(Date.now() / 1000),
    isNewMsg: true,
    type: 'sticker',
    ...ephemeralFields,
    ...stickerMedia,
    stickerAudio: {
      directPath: audioMedia.directPath,
      deprecatedMms3Url: audioMedia.deprecatedMms3Url,
      mediaKey: audioMedia.mediaKey,
      mediaKeyTimestamp: audioMedia.mediaKeyTimestamp,
      filehash: audioMedia.filehash,
      encFilehash: audioMedia.encFilehash,
      size: audioMedia.size,
      mimetype: audioMedia.mimetype || params.audioMimetype,
      duration:
        params.audioDuration !== undefined
          ? Math.max(1, Math.round(params.audioDuration))
          : undefined,
    },
  };

  if (messagePayload.__x_id) {
    delete messagePayload.__x_id;
  }

  const [msgPromise, sendResultPromise] = sendMsgAction.addAndSendMsgToChat(
    chat,
    messagePayload,
  );
  await msgPromise;
  await sendResultPromise;

  return {
    messageId: msgKey._serialized || String(newId),
  };
}

async function downloadStickerAudio(
  msgId: string,
): Promise<ExtractedStickerAudio | null> {
  const collections = tryRequire(WA_MODULES.collections);
  const downloadManagerMod = tryRequire(WA_MODULES.downloadManager);
  const downloadQplMod = tryRequire(WA_MODULES.downloadQpl);

  if (!collections?.Msg || !downloadManagerMod || !downloadQplMod) {
    throw new Error('Modul unduh audio WhatsApp tidak tersedia.');
  }

  let msg = collections.Msg.get(msgId);
  if (!msg && typeof collections.Msg.getMessagesById === 'function') {
    const res = await collections.Msg.getMessagesById([msgId]);
    msg = res?.messages?.[0];
  }

  const audio = msg?.stickerAudio;
  if (
    !audio?.directPath ||
    !audio.mediaKey ||
    !audio.filehash ||
    !audio.encFilehash ||
    !audio.mimetype
  ) {
    return null;
  }

  const qpl = downloadQplMod.startMediaDownloadQpl({
    entryPoint: 'StickerAudioDownload',
  });

  try {
    const buffer: ArrayBuffer =
      await downloadManagerMod.downloadManager.downloadAndMaybeDecrypt({
        directPath: audio.directPath,
        encFilehash: audio.encFilehash,
        filehash: audio.filehash,
        mediaKey: audio.mediaKey,
        mediaKeyTimestamp: audio.mediaKeyTimestamp,
        type: 'audio',
        mimetype: audio.mimetype,
        signal: new AbortController().signal,
        downloadQpl: qpl,
        userDownloadAttemptCount: 0,
      });
    qpl.endSuccess();
    const audioBase64 = await blobToBase64(
      new Blob([buffer], { type: audio.mimetype }),
    );
    return {
      audioBase64,
      mimetype: audio.mimetype,
      duration: audio.duration > 0 ? audio.duration : undefined,
    };
  } catch (err) {
    qpl.endFailWithError('download_failed', String(err));
    throw err;
  }
}

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  world: 'MAIN',
  runAt: 'document_start',

  main() {
    const win = window as unknown as {
      __WA_SSM_BRIDGE_AC__?: AbortController;
    };
    // Abort any previous bridge listener (e.g., after extension reload without page refresh)
    win.__WA_SSM_BRIDGE_AC__?.abort();
    const ac = new AbortController();
    win.__WA_SSM_BRIDGE_AC__ = ac;

    const seenIds = new Set<string>();

    window.addEventListener(
      'message',
      async (event: MessageEvent) => {
        if (event.source !== window || typeof event.data !== 'string') return;
        if (!event.data.startsWith(BRIDGE_PREFIX_TO_PAGE)) return;

        let req: BridgeRequest;
        try {
          req = JSON.parse(
            event.data.slice(BRIDGE_PREFIX_TO_PAGE.length),
          ) as BridgeRequest;
        } catch {
          return;
        }

        if (seenIds.has(req.id)) return;
        seenIds.add(req.id);
        if (seenIds.size > 200) {
          const first = seenIds.values().next().value;
          if (first) seenIds.delete(first);
        }

        const reply = (ok: boolean, result?: unknown, error?: string) => {
          const response: BridgeResponse = {
            id: req.id,
            ok,
            result,
            error,
          };
          window.postMessage(
            BRIDGE_PREFIX_TO_CONTENT + JSON.stringify(response),
            '*',
          );
        };

        try {
          switch (req.method) {
            case 'health':
              reply(true, checkHealth());
              break;
            case 'getActiveChat':
              reply(true, getActiveChat());
              break;
            case 'sendSoundSticker':
              reply(
                true,
                await sendSoundSticker(req.payload as SendSoundStickerParams),
              );
              break;
            case 'downloadStickerAudio':
              reply(true, await downloadStickerAudio(req.payload as string));
              break;
            default:
              reply(false, undefined, `Metode bridge tidak dikenal: ${req.method}`);
          }
        } catch (err) {
          const message =
            err instanceof Error
              ? err.message
              : typeof (err as { message?: unknown })?.message === 'string'
                ? String((err as { message: string }).message)
                : String(err || 'Terjadi kesalahan internal.');
          console.error('[SoundSticker:bridge]', err);
          reply(false, undefined, message);
        }
      },
      { signal: ac.signal },
    );
  },
});
