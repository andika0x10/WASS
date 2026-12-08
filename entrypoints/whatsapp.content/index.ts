import { waBridge } from '../../lib/bridge';
import { icons } from './icons';
import styles from './styles.css?inline';
import { SoundStickerDrawer } from './ui/panel';

const TRIGGER_ID = 'wa-ssm-composer-trigger';

function createComposerButton(onClick: () => void): HTMLButtonElement {
  const btn = document.createElement('button');
  btn.id = TRIGGER_ID;
  btn.type = 'button';
  btn.title = 'Stiker bersuara';
  btn.setAttribute('aria-label', 'Buat stiker bersuara');
  Object.assign(btn.style, {
    display: 'inline-flex',
    alignItems: 'center',
    justifyContent: 'center',
    width: '36px',
    height: '36px',
    padding: '0',
    margin: '0 4px 0 0',
    border: 'none',
    borderRadius: '50%',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    flexShrink: '0',
    alignSelf: 'center',
    position: 'relative',
    zIndex: '1',
    opacity: '0.78',
    transition: 'opacity 120ms ease-out, background 120ms ease-out',
  });

  btn.addEventListener('mouseenter', () => {
    btn.style.opacity = '1';
    btn.style.background = 'rgba(0, 0, 0, 0.06)';
  });
  btn.addEventListener('mouseleave', () => {
    btn.style.opacity = '0.78';
    btn.style.background = 'transparent';
  });
  btn.addEventListener('click', (e) => {
    e.stopPropagation();
    onClick();
  });

  btn.appendChild(icons.stickerSound(20));
  return btn;
}

function getDirectChildContaining(
  ancestor: Element,
  descendant: Element,
): Element | null {
  let cur: Element | null = descendant;
  while (cur && cur.parentElement !== ancestor) {
    cur = cur.parentElement;
  }
  return cur;
}

function findSharedHorizontalRow(
  elA: Element,
  elB: Element,
  stopAt: Element,
): { row: Element; childA: Element; childB: Element } | null {
  const ancestorsA = new Set<Element>();
  let cur: Element | null = elA.parentElement;
  while (cur && cur !== stopAt.parentElement) {
    ancestorsA.add(cur);
    cur = cur.parentElement;
  }

  let candidate: Element | null = elB.parentElement;
  while (candidate && candidate !== stopAt.parentElement) {
    if (ancestorsA.has(candidate)) {
      const cs = window.getComputedStyle(candidate);
      const isHorizontalFlex =
        (cs.display === 'flex' || cs.display === 'inline-flex') &&
        cs.flexDirection !== 'column' &&
        cs.flexDirection !== 'column-reverse';

      if (isHorizontalFlex) {
        const childA = getDirectChildContaining(candidate, elA);
        const childB = getDirectChildContaining(candidate, elB);
        if (childA && childB && childA !== childB) {
          return { row: candidate, childA, childB };
        }
      }
    }
    candidate = candidate.parentElement;
  }
  return null;
}

function tryInjectComposerButton(onClick: () => void): void {
  if (document.getElementById(TRIGGER_ID)) return;

  const footer = document.querySelector('footer');
  if (!footer) return;

  const inputBox = footer.querySelector('[contenteditable="true"]');
  const attachBtn =
    footer.querySelector('[data-icon="plus"]')?.closest('button') ||
    footer.querySelector('[data-icon="clip"]')?.closest('button') ||
    footer.querySelector('[data-icon="attach-menu-plus"]')?.closest('button') ||
    footer.querySelector('[aria-label*="Attach"]')?.closest('button') ||
    footer.querySelector('[aria-label*="Lampirkan"]')?.closest('button');

  const btn = createComposerButton(onClick);

  // Best placement: inside the shared horizontal flex row of attach + text input, right before the input slot
  if (attachBtn && inputBox) {
    const shared = findSharedHorizontalRow(attachBtn, inputBox, footer);
    if (shared) {
      shared.childB.insertAdjacentElement('beforebegin', btn);
      return;
    }
  }

  if (inputBox?.parentElement) {
    inputBox.parentElement.insertAdjacentElement('beforebegin', btn);
    return;
  }

  const firstRow = footer.querySelector('div');
  if (firstRow) firstRow.prepend(btn);
}

export default defineContentScript({
  matches: ['https://web.whatsapp.com/*'],
  runAt: 'document_idle',

  async main() {
    document.getElementById('wa-ssm-root')?.remove();
    document.getElementById(TRIGGER_ID)?.remove();

    await waBridge.init();

    const host = document.createElement('div');
    host.id = 'wa-ssm-root';
    document.body.appendChild(host);

    const shadow = host.attachShadow({ mode: 'open' });
    const styleEl = document.createElement('style');
    styleEl.textContent = styles;
    shadow.appendChild(styleEl);

    const drawer = new SoundStickerDrawer(shadow);

    tryInjectComposerButton(() => drawer.toggle());
    const observer = new MutationObserver(() => {
      tryInjectComposerButton(() => drawer.toggle());
    });
    observer.observe(document.body, { childList: true, subtree: true });

    browser.runtime.onMessage.addListener((message, _sender, sendResponse) => {
      if (message?.type === 'OPEN_DRAWER') {
        void drawer.open().then(() => sendResponse({ ok: true }));
        return true;
      }
      if (message?.type === 'GET_STATUS') {
        void waBridge
          .health()
          .then(async (health) => {
            const chat = health.ready ? await waBridge.getActiveChat() : null;
            sendResponse({ ready: health.ready, activeChat: chat });
          })
          .catch(() => sendResponse({ ready: false, activeChat: null }));
        return true;
      }
      return false;
    });
  },
});
