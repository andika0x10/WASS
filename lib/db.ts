export interface SavedSoundSticker {
  id: string;
  createdAt: number;
  name: string;
  stickerBlob: Blob;
  audioBlob: Blob;
  audioMimetype: string;
  audioDuration: number;
}

export interface ExtensionSettings {
  defaultPackName: string;
  defaultAuthor: string;
}

const DB_NAME = 'wa_sound_sticker_db';
const DB_VERSION = 1;
const STORE_NAME = 'stickers';

function openDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        const store = db.createObjectStore(STORE_NAME, { keyPath: 'id' });
        store.createIndex('createdAt', 'createdAt', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Gagal membuka IndexedDB.'));
  });
}

export async function listSavedStickers(): Promise<SavedSoundSticker[]> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readonly');
    const req = tx.objectStore(STORE_NAME).getAll();
    req.onsuccess = () => {
      const items = (req.result as SavedSoundSticker[]).sort(
        (a, b) => b.createdAt - a.createdAt,
      );
      resolve(items);
    };
    req.onerror = () => reject(req.error);
  });
}

export async function saveSoundSticker(
  item: Omit<SavedSoundSticker, 'id' | 'createdAt'>,
): Promise<SavedSoundSticker> {
  const db = await openDb();
  const record: SavedSoundSticker = {
    ...item,
    id: `stk_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`,
    createdAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error);
  });
}

export async function deleteSavedSticker(id: string): Promise<void> {
  const db = await openDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

const SETTINGS_KEY = 'wa_ssm_settings';

export async function loadSettings(): Promise<ExtensionSettings> {
  try {
    const res = await browser.storage.local.get(SETTINGS_KEY);
    const saved = res[SETTINGS_KEY] as Partial<ExtensionSettings> | undefined;
    return {
      defaultPackName: saved?.defaultPackName ?? '',
      defaultAuthor: saved?.defaultAuthor ?? '',
    };
  } catch {
    return { defaultPackName: '', defaultAuthor: '' };
  }
}

export async function saveSettings(settings: ExtensionSettings): Promise<void> {
  await browser.storage.local.set({ [SETTINGS_KEY]: settings });
}
