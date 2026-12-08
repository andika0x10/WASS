import { loadSettings, saveSettings } from '../../lib/db';
import './style.css';

async function findWhatsappTab() {
  try {
    const tabs = await browser.tabs.query({ url: 'https://web.whatsapp.com/*' });
    return tabs[0] ?? null;
  } catch {
    return null;
  }
}

function sendMessageWithTimeout<T>(
  tabId: number,
  message: unknown,
  timeoutMs = 1500,
): Promise<T | null> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => resolve(null), timeoutMs);
    browser.tabs
      .sendMessage(tabId, message)
      .then((res) => {
        window.clearTimeout(timer);
        resolve(res as T);
      })
      .catch(() => {
        window.clearTimeout(timer);
        resolve(null);
      });
  });
}

function mountPopup() {
  const app = document.getElementById('app');
  if (!app) return;

  // Render immediately so the popup never collapses to 0px while awaiting tab status
  const wrap = document.createElement('div');
  wrap.className = 'popup';

  const header = document.createElement('div');
  header.className = 'header';

  const title = document.createElement('h1');
  title.className = 'title';
  title.textContent = 'Stiker bersuara';

  const status = document.createElement('span');
  status.className = 'status';
  const dot = document.createElement('span');
  dot.className = 'dot';
  const statusText = document.createTextNode('Memeriksa…');
  status.append(dot, statusText);

  header.append(title, status);

  const actionBtn = document.createElement('button');
  actionBtn.type = 'button';
  actionBtn.className = 'btn btn-primary';
  actionBtn.textContent = 'Buka WhatsApp Web';

  const section = document.createElement('div');
  section.className = 'section';

  const lbl = document.createElement('span');
  lbl.className = 'label';
  lbl.textContent = 'Metadata default';

  const packInput = document.createElement('input');
  packInput.className = 'input';
  packInput.placeholder = 'Nama pack default';

  const authorInput = document.createElement('input');
  authorInput.className = 'input';
  authorInput.placeholder = 'Nama pembuat default';

  const hint = document.createElement('div');
  hint.className = 'saved-hint';

  let saveTimer: number | null = null;
  const scheduleSave = () => {
    if (saveTimer) window.clearTimeout(saveTimer);
    saveTimer = window.setTimeout(async () => {
      await saveSettings({
        defaultPackName: packInput.value.trim(),
        defaultAuthor: authorInput.value.trim(),
      });
      hint.textContent = 'Tersimpan';
      window.setTimeout(() => {
        hint.textContent = '';
      }, 1200);
    }, 300);
  };

  packInput.oninput = scheduleSave;
  authorInput.oninput = scheduleSave;

  section.append(lbl, packInput, authorInput, hint);
  wrap.append(header, actionBtn, section);
  app.appendChild(wrap);

  // Hydrate settings and WA Web tab status asynchronously
  void loadSettings().then((settings) => {
    packInput.value = settings.defaultPackName;
    authorInput.value = settings.defaultAuthor;
  });

  void (async () => {
    const waTab = await findWhatsappTab();
    let isReady = false;
    let chatName = '';

    if (waTab?.id) {
      const res = await sendMessageWithTimeout<{
        ready?: boolean;
        activeChat?: { name?: string } | null;
      }>(waTab.id, { type: 'GET_STATUS' });
      isReady = Boolean(res?.ready);
      chatName = res?.activeChat?.name || '';
    }

    dot.classList.toggle('is-online', isReady);
    statusText.textContent = isReady ? 'Terhubung' : 'Belum terhubung';

    actionBtn.textContent =
      waTab?.id && isReady
        ? chatName
          ? `Buka editor (${chatName})`
          : 'Buka editor'
        : waTab?.id
          ? 'Buka tab WhatsApp Web'
          : 'Buka WhatsApp Web';

    actionBtn.onclick = async () => {
      if (waTab?.id) {
        await browser.tabs.update(waTab.id, { active: true });
        if (isReady) {
          await sendMessageWithTimeout(waTab.id, { type: 'OPEN_DRAWER' }, 1000);
        }
        window.close();
      } else {
        await browser.tabs.create({ url: 'https://web.whatsapp.com/' });
        window.close();
      }
    };
  })();
}

mountPopup();
