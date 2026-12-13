import {
  decodeAudioBlob,
  MicRecorder,
  prepareStickerAudio,
} from '../../../lib/audio/processor';
import { waBridge } from '../../../lib/bridge';
import { blobToBase64, type ActiveChatInfo } from '../../../lib/bridge-types';
import {
  deleteSavedSticker,
  listSavedStickers,
  loadSettings,
  saveSoundSticker,
  type SavedSoundSticker,
} from '../../../lib/db';
import {
  DEFAULT_CROP_BOX,
  DEFAULT_TRANSFORM,
} from '../../../lib/image/compositor';
import { generateFilmstrip } from '../../../lib/image/filmstrip';
import {
  buildAnimatedStickerWebp,
  buildStaticStickerWebp,
  inspectVisualFile,
} from '../../../lib/image/processor';
import {
  formatBytes,
  MAX_ANIMATION_SECONDS,
  MAX_STICKER_BYTES,
  validateAudioPayload,
  validateChatTarget,
  validateStickerPayload,
} from '../../../lib/validate';
import { icons } from '../icons';
import { InspectorView } from './inspector';
import { SyncPlaybackController } from './playback-controller';
import { StageCanvasView } from './stage-canvas';
import { EditorStore } from './store';
import { TimelineView } from './timeline';

type TabKey = 'create' | 'library';

export class SoundStickerDrawer {
  private root: HTMLElement;
  private backdropEl: HTMLDivElement;
  private drawer: HTMLDivElement;
  private subtitleEl!: HTMLParagraphElement;
  private tabCreateBtn!: HTMLButtonElement;
  private tabLibraryBtn!: HTMLButtonElement;
  private undoBtn!: HTMLButtonElement;
  private redoBtn!: HTMLButtonElement;
  private expandBtn!: HTMLButtonElement;
  private bodyEl!: HTMLDivElement;
  private createContainer!: HTMLDivElement;
  private libraryContainer!: HTMLDivElement;
  private noticeContainer!: HTMLDivElement;
  private errorBannerEl!: HTMLParagraphElement;
  private footerEl!: HTMLDivElement;
  private sizeBadgeEl!: HTMLSpanElement;
  private saveBtn!: HTMLButtonElement;
  private sendBtn!: HTMLButtonElement;

  private store = new EditorStore();
  private stageView!: StageCanvasView;
  private inspectorView!: InspectorView;
  private playback!: SyncPlaybackController;
  private timelineView!: TimelineView;

  private isOpen = false;
  private activeTab: TabKey = 'create';
  private activeChat: ActiveChatInfo | null = null;
  private bridgeUnsupportedMsg: string | null = null;

  private recorder = new MicRecorder();
  private recInterval: number | null = null;
  private filmstripAbort: AbortController | null = null;

  // Library cache
  private libraryItems: SavedSoundSticker[] = [];
  private libraryUrls: string[] = [];
  private hoverAudio: HTMLAudioElement | null = null;

  constructor(shadowRoot: ShadowRoot) {
    this.root = document.createElement('div');
    shadowRoot.appendChild(this.root);

    this.backdropEl = document.createElement('div');
    this.backdropEl.className = 'ssm-backdrop';
    this.backdropEl.onclick = () => this.store.setLayoutMode('drawer');
    this.root.appendChild(this.backdropEl);

    this.drawer = document.createElement('div');
    this.drawer.className = 'ssm-drawer';
    this.drawer.setAttribute('role', 'dialog');
    this.drawer.setAttribute('aria-label', 'Pembuat Stiker Bersuara');
    this.root.appendChild(this.drawer);

    this.buildShell();
    this.mountEditorModules();
    this.bindStoreEffects();
    this.bindGlobalShortcuts();
    void this.initDefaults();
  }

  private async initDefaults(): Promise<void> {
    const settings = await loadSettings();
    this.store.packName = settings.defaultPackName;
    this.store.author = settings.defaultAuthor;
  }

  private buildShell(): void {
    const header = document.createElement('div');
    header.className = 'ssm-header';

    const topRow = document.createElement('div');
    topRow.className = 'ssm-header-row';

    const titleWrap = document.createElement('div');
    titleWrap.className = 'ssm-title-wrap';

    const title = document.createElement('h2');
    title.className = 'ssm-title';
    title.textContent = 'Stiker bersuara';

    this.subtitleEl = document.createElement('p');
    this.subtitleEl.className = 'ssm-subtitle';
    this.subtitleEl.textContent = 'Pilih chat di WhatsApp Web';

    titleWrap.append(title, this.subtitleEl);

    const headerActions = document.createElement('div');
    headerActions.className = 'ssm-header-actions';

    this.undoBtn = document.createElement('button');
    this.undoBtn.type = 'button';
    this.undoBtn.className = 'ssm-icon-btn';
    this.undoBtn.title = 'Urungkan (Ctrl+Z)';
    this.undoBtn.setAttribute('aria-label', 'Urungkan');
    this.undoBtn.appendChild(icons.undo(15));
    this.undoBtn.onclick = () => this.store.undo();

    this.redoBtn = document.createElement('button');
    this.redoBtn.type = 'button';
    this.redoBtn.className = 'ssm-icon-btn';
    this.redoBtn.title = 'Ulangi (Ctrl+Shift+Z)';
    this.redoBtn.setAttribute('aria-label', 'Ulangi');
    this.redoBtn.appendChild(icons.redo(15));
    this.redoBtn.onclick = () => this.store.redo();

    this.expandBtn = document.createElement('button');
    this.expandBtn.type = 'button';
    this.expandBtn.className = 'ssm-icon-btn';
    this.expandBtn.title = 'Perluas ke mode Studio';
    this.expandBtn.setAttribute('aria-label', 'Ubah ukuran editor');
    this.expandBtn.appendChild(icons.expand(15));
    this.expandBtn.onclick = () => {
      this.store.setLayoutMode(
        this.store.layoutMode === 'drawer' ? 'modal' : 'drawer',
      );
    };

    const closeBtn = document.createElement('button');
    closeBtn.className = 'ssm-icon-btn';
    closeBtn.type = 'button';
    closeBtn.setAttribute('aria-label', 'Tutup panel');
    closeBtn.appendChild(icons.close(17));
    closeBtn.onclick = () => this.close();

    headerActions.append(this.undoBtn, this.redoBtn, this.expandBtn, closeBtn);
    topRow.append(titleWrap, headerActions);

    const tabs = document.createElement('div');
    tabs.className = 'ssm-tabs';

    this.tabCreateBtn = document.createElement('button');
    this.tabCreateBtn.type = 'button';
    this.tabCreateBtn.className = 'ssm-tab is-active';
    this.tabCreateBtn.textContent = 'Buat';
    this.tabCreateBtn.onclick = () => this.switchTab('create');

    this.tabLibraryBtn = document.createElement('button');
    this.tabLibraryBtn.type = 'button';
    this.tabLibraryBtn.className = 'ssm-tab';
    this.tabLibraryBtn.textContent = 'Koleksi';
    this.tabLibraryBtn.onclick = () => this.switchTab('library');

    tabs.append(this.tabCreateBtn, this.tabLibraryBtn);
    header.append(topRow, tabs);

    this.bodyEl = document.createElement('div');
    this.bodyEl.className = 'ssm-body';

    this.noticeContainer = document.createElement('div');
    this.noticeContainer.className = 'ssm-notice-wrap';
    this.noticeContainer.style.display = 'none';

    this.createContainer = document.createElement('div');
    this.createContainer.className = 'ssm-workspace';

    this.libraryContainer = document.createElement('div');
    this.libraryContainer.className = 'ssm-library-wrap';
    this.libraryContainer.style.display = 'none';

    this.errorBannerEl = document.createElement('p');
    this.errorBannerEl.className = 'ssm-error';
    this.errorBannerEl.style.display = 'none';

    this.bodyEl.append(
      this.noticeContainer,
      this.createContainer,
      this.libraryContainer,
    );

    this.footerEl = document.createElement('div');
    this.footerEl.className = 'ssm-footer';

    this.sizeBadgeEl = document.createElement('span');
    this.sizeBadgeEl.className = 'ssm-size-badge';
    this.sizeBadgeEl.textContent = `Maks ${formatBytes(MAX_STICKER_BYTES)}`;

    const actions = document.createElement('div');
    actions.className = 'ssm-footer-actions';

    this.saveBtn = document.createElement('button');
    this.saveBtn.type = 'button';
    this.saveBtn.className = 'ssm-btn';
    this.saveBtn.append(icons.bookmark(15), document.createTextNode('Simpan'));
    this.saveBtn.onclick = () => void this.handleSaveToLibrary();

    this.sendBtn = document.createElement('button');
    this.sendBtn.type = 'button';
    this.sendBtn.className = 'ssm-btn ssm-btn-primary';
    this.sendBtn.textContent = 'Kirim';
    this.sendBtn.onclick = () => void this.handleSend();

    actions.append(this.saveBtn, this.sendBtn);
    this.footerEl.append(this.sizeBadgeEl, actions);

    this.drawer.append(header, this.bodyEl, this.errorBannerEl, this.footerEl);
  }

  private mountEditorModules(): void {
    this.stageView = new StageCanvasView(this.store, {
      onPickVisualFile: (f) => void this.loadVisualFile(f),
      onClearVisual: () => this.clearVisual(),
      onFocusTextInput: () => this.inspectorView.focusTextInput(),
    });

    this.playback = new SyncPlaybackController(this.store, this.stageView);

    this.inspectorView = new InspectorView(this.store, {
      onUploadAudio: (f) => void this.loadAudioBlob(f, 'file'),
      onToggleRecord: () => void this.toggleRecording(),
      onUseVideoAudio: (enabled) => void this.handleToggleVideoAudio(enabled),
      onClearAudio: () => this.clearAudio(),
    });

    this.timelineView = new TimelineView(this.store, this.playback, {
      onUploadAudio: () => this.inspectorView.triggerAudioPicker(),
      onToggleRecord: () => void this.toggleRecording(),
      onUseVideoAudio: () => void this.handleToggleVideoAudio(true),
    });

    this.createContainer.append(
      this.stageView.el,
      this.inspectorView.el,
      this.timelineView.el,
    );
  }

  private bindStoreEffects(): void {
    this.store.subscribe((topics) => {
      if (topics.has('layout')) {
        const isModal = this.store.layoutMode === 'modal';
        this.drawer.classList.toggle('is-modal', isModal);
        this.backdropEl.classList.toggle('is-open', this.isOpen && isModal);
        this.expandBtn.innerHTML = '';
        this.expandBtn.appendChild(
          isModal ? icons.collapse(15) : icons.expand(15),
        );
        this.expandBtn.title = isModal
          ? 'Kembali ke mode Drawer'
          : 'Perluas ke mode Studio';
        this.stageView.requestDraw();
      }

      if (topics.has('history')) {
        this.undoBtn.disabled = !this.store.canUndo;
        this.redoBtn.disabled = !this.store.canRedo;
      }

      if (topics.has('error')) {
        this.errorBannerEl.textContent = this.store.errorMsg;
        this.errorBannerEl.style.display = this.store.errorMsg ? 'block' : 'none';
      }

      if (topics.has('footer') || topics.has('visual') || topics.has('audio')) {
        this.updateFooterState();
      }
    });

    this.undoBtn.disabled = true;
    this.redoBtn.disabled = true;
  }

  private bindGlobalShortcuts(): void {
    window.addEventListener('keydown', (e) => {
      if (!this.isOpen) return;

      const target = e.composedPath()[0] as HTMLElement | undefined;
      const isTyping =
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.isContentEditable;

      if (e.key === 'Escape') {
        if (this.store.cropModeActive) {
          this.store.cancelCropMode();
          return;
        }
        this.close();
        return;
      }

      if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') {
        if (this.canSend()) {
          e.preventDefault();
          void this.handleSend();
        }
        return;
      }

      if ((e.ctrlKey || e.metaKey) && !isTyping) {
        const k = e.key.toLowerCase();
        if (k === 'z' && !e.shiftKey) {
          if (this.store.undo()) e.preventDefault();
          return;
        }
        if ((k === 'z' && e.shiftKey) || k === 'y') {
          if (this.store.redo()) e.preventDefault();
          return;
        }
      }

      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        !isTyping &&
        this.activeTab === 'create' &&
        this.store.selectedTextId
      ) {
        e.preventDefault();
        this.store.deleteTextLayer(this.store.selectedTextId);
        return;
      }

      if (
        e.code === 'Space' &&
        this.activeTab === 'create' &&
        !isTyping &&
        (this.store.audio || this.store.hasAnimatedVisual())
      ) {
        e.preventDefault();
        this.playback.toggle();
      }
    });

    window.addEventListener('paste', (e) => {
      if (!this.isOpen || this.activeTab !== 'create') return;
      const items = e.clipboardData?.items;
      if (!items) return;
      for (const item of items) {
        if (item.type.startsWith('image/')) {
          const file = item.getAsFile();
          if (file) {
            e.preventDefault();
            void this.loadVisualFile(file);
            break;
          }
        }
      }
    });
  }

  async open(): Promise<void> {
    this.isOpen = true;
    this.drawer.classList.add('is-open');
    this.backdropEl.classList.toggle(
      'is-open',
      this.store.layoutMode === 'modal',
    );
    await this.refreshContext();
    this.syncMainView();
  }

  close(): void {
    this.isOpen = false;
    this.drawer.classList.remove('is-open');
    this.backdropEl.classList.remove('is-open');
    this.playback.pause();
    this.stopHoverAudio();
    if (this.store.isRecording) {
      this.recorder.cancel();
      this.store.isRecording = false;
      if (this.recInterval) window.clearInterval(this.recInterval);
      this.recInterval = null;
      this.store.emit('audio');
    }
  }

  toggle(): void {
    if (this.isOpen) this.close();
    else void this.open();
  }

  async refreshContext(): Promise<void> {
    try {
      const health = await waBridge.health();
      if (!health.ready) {
        this.bridgeUnsupportedMsg =
          health.missingModules.length > 0
            ? `WhatsApp Web belum siap atau versi belum didukung (${health.missingModules.slice(0, 3).join(', ')}).`
            : 'WhatsApp Web belum siap atau versi ini belum didukung.';
        this.activeChat = null;
      } else {
        this.bridgeUnsupportedMsg = null;
        this.activeChat = await waBridge.getActiveChat();
      }
    } catch (err) {
      this.bridgeUnsupportedMsg =
        err instanceof Error
          ? `Gagal terhubung ke WhatsApp Web: ${err.message}`
          : 'Gagal terhubung ke WhatsApp Web.';
      this.activeChat = null;
    }

    if (this.bridgeUnsupportedMsg) {
      this.subtitleEl.textContent = 'Tidak terhubung';
    } else if (!this.activeChat) {
      this.subtitleEl.textContent = 'Buka sebuah chat terlebih dahulu';
    } else if (!this.activeChat.isSupported) {
      this.subtitleEl.textContent =
        this.activeChat.unsupportedReason || 'Chat tidak didukung';
    } else {
      this.subtitleEl.textContent = `Kirim ke: ${this.activeChat.name}`;
    }

    this.updateFooterState();
  }

  private switchTab(tab: TabKey): void {
    this.activeTab = tab;
    this.tabCreateBtn.classList.toggle('is-active', tab === 'create');
    this.tabLibraryBtn.classList.toggle('is-active', tab === 'library');
    this.playback.pause();
    this.stopHoverAudio();

    if (tab === 'library') {
      void this.loadLibrary().then(() => this.syncMainView());
    } else {
      this.syncMainView();
    }
  }

  private syncMainView(): void {
    if (this.bridgeUnsupportedMsg) {
      this.noticeContainer.innerHTML = '';
      const box = document.createElement('div');
      box.className = 'ssm-notice';
      const msg = document.createElement('p');
      msg.className = 'ssm-notice-text';
      msg.textContent = this.bridgeUnsupportedMsg;
      const reloadBtn = document.createElement('button');
      reloadBtn.type = 'button';
      reloadBtn.className = 'ssm-btn';
      reloadBtn.textContent = 'Muat ulang WhatsApp Web';
      reloadBtn.onclick = () => window.location.reload();
      box.append(msg, reloadBtn);
      this.noticeContainer.appendChild(box);

      this.noticeContainer.style.display = 'block';
      this.createContainer.style.display = 'none';
      this.libraryContainer.style.display = 'none';
      this.footerEl.style.display = 'none';
      return;
    }

    this.noticeContainer.style.display = 'none';

    if (this.activeTab === 'library') {
      this.createContainer.style.display = 'none';
      this.libraryContainer.style.display = 'block';
      this.footerEl.style.display = 'none';
      this.renderLibrary();
      return;
    }

    this.libraryContainer.style.display = 'none';
    this.createContainer.style.display = '';
    this.footerEl.style.display = 'flex';
    this.updateFooterState();
    this.stageView.requestDraw();
  }

  private async loadLibrary(): Promise<void> {
    this.revokeLibraryUrls();
    try {
      this.libraryItems = await listSavedStickers();
    } catch {
      this.libraryItems = [];
    }
  }

  private revokeLibraryUrls(): void {
    for (const url of this.libraryUrls) URL.revokeObjectURL(url);
    this.libraryUrls = [];
  }

  private renderLibrary(): void {
    this.libraryContainer.innerHTML = '';

    if (this.libraryItems.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'ssm-empty-state';
      empty.textContent =
        'Belum ada stiker tersimpan. Buat stiker lalu klik Simpan untuk mengirim ulang kapan saja.';
      this.libraryContainer.appendChild(empty);
      return;
    }

    const grid = document.createElement('div');
    grid.className = 'ssm-library-grid';

    for (const item of this.libraryItems) {
      const card = document.createElement('div');
      card.className = 'ssm-lib-card';
      card.title = 'Klik untuk kirim ke chat aktif · Arahkan kursor untuk dengar';

      const imgUrl = URL.createObjectURL(item.stickerBlob);
      this.libraryUrls.push(imgUrl);

      const img = document.createElement('img');
      img.src = imgUrl;
      img.alt = item.name || 'Stiker bersuara';

      const delBtn = document.createElement('button');
      delBtn.type = 'button';
      delBtn.className = 'ssm-lib-del';
      delBtn.setAttribute('aria-label', 'Hapus dari koleksi');
      delBtn.appendChild(icons.trash(13));
      delBtn.onclick = async (e) => {
        e.stopPropagation();
        await deleteSavedSticker(item.id);
        await this.loadLibrary();
        this.renderLibrary();
      };

      card.onmouseenter = () => this.playHoverAudio(item.audioBlob);
      card.onmouseleave = () => this.stopHoverAudio();
      card.onclick = () => void this.sendSavedItem(item);

      card.append(img, delBtn);
      grid.appendChild(card);
    }

    this.libraryContainer.appendChild(grid);
  }

  private setError(msg: string): void {
    this.store.errorMsg = msg;
    this.store.emit('error');
  }

  private async loadVisualFile(file: File): Promise<void> {
    this.setError('');
    this.playback.stopAndReset();
    this.filmstripAbort?.abort();

    try {
      if (this.store.visual) URL.revokeObjectURL(this.store.visual.previewUrl);
      const visual = await inspectVisualFile(file);
      this.store.visual = visual;
      this.store.filmstripThumbs = [];
      this.store.transform = {
        ...DEFAULT_TRANSFORM,
        cropBox: { ...DEFAULT_CROP_BOX },
      };
      this.store.draftCropBox = { ...DEFAULT_CROP_BOX };
      this.store.cropModeActive = false;
      this.store.animStart = 0;
      this.store.animEnd = Math.min(
        visual.durationSec || MAX_ANIMATION_SECONDS,
        MAX_ANIMATION_SECONDS,
      );
      this.store.lastBuiltSticker = null;
      this.store.useVideoAudio = false;
      this.store.clearHistory();
      this.store.emit('visual', 'canvas', 'timeline', 'tool', 'footer');

      // Generate filmstrip thumbnails asynchronously
      const ac = new AbortController();
      this.filmstripAbort = ac;
      void generateFilmstrip(visual, 10, ac.signal).then((res) => {
        if (ac.signal.aborted || this.store.visual !== visual) return;
        this.store.filmstripThumbs = res.thumbnails;
        this.store.emit('visual');
      });
    } catch (err) {
      this.setError(
        err instanceof Error ? err.message : 'Gagal memuat file visual.',
      );
    }
  }

  private clearVisual(): void {
    this.playback.stopAndReset();
    this.filmstripAbort?.abort();
    if (this.store.visual) URL.revokeObjectURL(this.store.visual.previewUrl);
    this.store.visual = null;
    this.store.filmstripThumbs = [];
    this.store.cropModeActive = false;
    this.store.lastBuiltSticker = null;
    this.store.useVideoAudio = false;
    this.setError('');
    this.store.emit('visual', 'canvas', 'timeline', 'tool', 'footer');
  }

  private async loadAudioBlob(
    blob: Blob,
    sourceKind: 'video' | 'file' | 'mic' = 'file',
  ): Promise<void> {
    this.setError('');
    this.playback.stopAndReset();
    try {
      const decoded = await decodeAudioBlob(blob, 64);
      this.store.audio = decoded;
      this.store.audioSourceKind = sourceKind;
      this.store.useVideoAudio = sourceKind === 'video';
      // Always start with full audio range so user can freely trim anywhere
      // (including before video start or longer than 6s) without being locked to video.
      this.store.audioStart = 0;
      this.store.audioEnd = Number(Math.max(0.2, decoded.durationSec).toFixed(2));
      this.store.emit('audio', 'timeline', 'footer');
    } catch {
      this.setError('File tidak memiliki trek audio yang dapat diputar.');
      this.store.useVideoAudio = false;
      if (this.store.audioSourceKind === 'video') {
        this.store.audioSourceKind = 'none';
      }
      this.store.emit('audio');
    }
  }

  private async handleToggleVideoAudio(enabled: boolean): Promise<void> {
    this.store.useVideoAudio = enabled;
    if (enabled && this.store.visual) {
      await this.loadAudioBlob(this.store.visual.file, 'video');
    } else {
      if (this.store.audioSourceKind === 'video') {
        this.clearAudio();
      } else {
        this.store.emit('audio', 'timeline');
      }
    }
  }

  private clearAudio(): void {
    this.playback.stopAndReset();
    this.store.audio = null;
    this.store.useVideoAudio = false;
    this.store.audioSourceKind = 'none';
    this.store.emit('audio', 'timeline', 'footer');
  }

  private async toggleRecording(): Promise<void> {
    this.setError('');
    if (!this.store.isRecording) {
      try {
        await this.recorder.start();
        this.store.isRecording = true;
        this.store.recSeconds = 0;
        this.recInterval = window.setInterval(() => {
          this.store.recSeconds += 1;
          this.store.emit('audio');
        }, 1000);
        this.store.emit('audio');
      } catch {
        this.setError('Izin mikrofon ditolak atau mikrofon tidak tersedia.');
      }
    } else {
      if (this.recInterval) window.clearInterval(this.recInterval);
      this.recInterval = null;
      this.store.isRecording = false;
      try {
        const blob = await this.recorder.stop();
        await this.loadAudioBlob(blob, 'mic');
      } catch (err) {
        this.setError(
          err instanceof Error ? err.message : 'Gagal merekam suara.',
        );
        this.store.emit('audio');
      }
    }
  }

  private playHoverAudio(blob: Blob): void {
    this.stopHoverAudio();
    const url = URL.createObjectURL(blob);
    const audio = new Audio(url);
    audio.onended = () => URL.revokeObjectURL(url);
    this.hoverAudio = audio;
    void audio.play().catch(() => {});
  }

  private stopHoverAudio(): void {
    if (this.hoverAudio) {
      this.hoverAudio.pause();
      URL.revokeObjectURL(this.hoverAudio.src);
      this.hoverAudio = null;
    }
  }

  private canSend(): boolean {
    return Boolean(
      this.store.visual &&
        this.store.audio &&
        this.activeChat?.isSupported &&
        this.store.busyState === 'idle',
    );
  }

  private updateFooterState(): void {
    const maxLabel = formatBytes(MAX_STICKER_BYTES);
    if (this.store.lastBuiltSticker) {
      const over = this.store.lastBuiltSticker.size > MAX_STICKER_BYTES;
      this.sizeBadgeEl.textContent = `${formatBytes(this.store.lastBuiltSticker.size)} / ${maxLabel}`;
      this.sizeBadgeEl.classList.toggle('is-over', over);
    } else {
      this.sizeBadgeEl.textContent = `Maks ${maxLabel}`;
      this.sizeBadgeEl.classList.remove('is-over');
    }

    this.saveBtn.disabled =
      !this.store.visual || !this.store.audio || this.store.busyState !== 'idle';
    this.sendBtn.disabled = !this.canSend();
    this.sendBtn.classList.toggle('is-success', this.store.busyState === 'sent');

    this.sendBtn.innerHTML = '';
    if (this.store.busyState === 'processing') {
      this.sendBtn.textContent = 'Memproses…';
    } else if (this.store.busyState === 'uploading') {
      this.sendBtn.textContent = 'Mengunggah…';
    } else if (this.store.busyState === 'sent') {
      this.sendBtn.append(icons.check(15), document.createTextNode('Terkirim'));
    } else {
      this.sendBtn.textContent = 'Kirim';
    }
  }

  private async buildCurrentMedia(): Promise<{
    stickerBlob: Blob;
    audioBlob: Blob;
    audioMimetype: string;
    audioDuration: number;
  }> {
    if (!this.store.visual || !this.store.audio) {
      throw new Error('Pilih gambar dan suara terlebih dahulu.');
    }

    const meta = {
      packName: this.store.packName.trim() || undefined,
      author: this.store.author.trim() || undefined,
      emojis: this.store.emojis.trim()
        ? Array.from(this.store.emojis.trim()).slice(0, 3)
        : undefined,
    };

    let stickerBlob: Blob;
    try {
      stickerBlob =
        this.store.visual.kind === 'image'
          ? await buildStaticStickerWebp(
              this.store.visual.file,
              this.store.transform,
              meta,
              this.store.textLayers,
            )
          : await buildAnimatedStickerWebp(
              this.store.visual,
              this.store.transform,
              { startSec: this.store.animStart, endSec: this.store.animEnd },
              meta,
              undefined,
              this.store.textLayers,
            );
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : String(err || 'unknown');
      throw new Error(`Gagal memproses visual: ${detail}`);
    }

    this.store.lastBuiltSticker = stickerBlob;
    const stickerCheck = validateStickerPayload(stickerBlob.size, 'image/webp');
    if (!stickerCheck.valid) {
      throw new Error(
        this.store.visual.kind === 'image'
          ? stickerCheck.error
          : `${stickerCheck.error} Coba perpendek durasi animasi.`,
      );
    }

    let encodedAudio;
    try {
      encodedAudio = await prepareStickerAudio(
        this.store.audio,
        this.store.audioStart,
        this.store.audioEnd,
      );
    } catch (err) {
      const detail =
        err instanceof Error ? err.message : String(err || 'unknown');
      throw new Error(`Gagal memproses suara: ${detail}`);
    }

    const audioCheck = validateAudioPayload(
      encodedAudio.blob.size,
      encodedAudio.mimetype,
      encodedAudio.durationSec,
    );
    if (!audioCheck.valid) {
      throw new Error(audioCheck.error);
    }

    return {
      stickerBlob,
      audioBlob: encodedAudio.blob,
      audioMimetype: encodedAudio.mimetype,
      audioDuration: Math.max(1, Math.round(encodedAudio.durationSec)),
    };
  }

  private async handleSend(): Promise<void> {
    if (this.store.busyState !== 'idle') return;
    this.setError('');
    this.playback.pause();
    this.store.busyState = 'processing';
    this.updateFooterState();

    await this.refreshContext();

    const chatCheck = validateChatTarget(this.activeChat?.id || '');
    if (!chatCheck.valid || !this.activeChat) {
      this.store.busyState = 'idle';
      this.setError(chatCheck.error || 'Buka sebuah chat terlebih dahulu.');
      this.updateFooterState();
      return;
    }

    try {
      const built = await this.buildCurrentMedia();

      this.store.busyState = 'uploading';
      this.updateFooterState();

      await waBridge.sendSoundSticker({
        chatId: this.activeChat.id,
        stickerBase64: await blobToBase64(built.stickerBlob),
        audioBase64: await blobToBase64(built.audioBlob),
        audioMimetype: built.audioMimetype,
        audioDuration: built.audioDuration,
      });

      this.store.busyState = 'sent';
      this.updateFooterState();

      window.setTimeout(() => {
        this.store.busyState = 'idle';
        this.updateFooterState();
      }, 1500);
    } catch (err) {
      console.error('[SoundSticker:send]', err);
      this.store.busyState = 'idle';
      this.setError(
        err instanceof Error && err.message
          ? err.message
          : typeof (err as { message?: unknown })?.message === 'string' &&
              (err as { message: string }).message
            ? (err as { message: string }).message
            : `Gagal mengirim stiker bersuara (${String(err)}).`,
      );
      this.updateFooterState();
    }
  }

  private async handleSaveToLibrary(): Promise<void> {
    this.setError('');
    this.playback.pause();
    try {
      this.store.busyState = 'processing';
      this.updateFooterState();

      const built = await this.buildCurrentMedia();
      await saveSoundSticker({
        name: this.store.packName.trim() || this.store.visual?.file.name || 'Stiker',
        stickerBlob: built.stickerBlob,
        audioBlob: built.audioBlob,
        audioMimetype: built.audioMimetype,
        audioDuration: built.audioDuration,
      });

      this.store.busyState = 'idle';
      this.saveBtn.textContent = 'Tersimpan';
      window.setTimeout(() => {
        this.saveBtn.innerHTML = '';
        this.saveBtn.append(icons.bookmark(15), document.createTextNode('Simpan'));
        this.updateFooterState();
      }, 1400);
    } catch (err) {
      this.store.busyState = 'idle';
      this.setError(
        err instanceof Error ? err.message : 'Gagal menyimpan ke koleksi.',
      );
      this.updateFooterState();
    }
  }

  private async sendSavedItem(item: SavedSoundSticker): Promise<void> {
    if (this.store.busyState !== 'idle') return;
    this.store.busyState = 'uploading';
    await this.refreshContext();
    if (!this.activeChat?.isSupported) {
      this.store.busyState = 'idle';
      this.setError(
        this.activeChat?.unsupportedReason || 'Buka sebuah chat terlebih dahulu.',
      );
      this.switchTab('create');
      return;
    }

    try {
      await waBridge.sendSoundSticker({
        chatId: this.activeChat.id,
        stickerBase64: await blobToBase64(item.stickerBlob),
        audioBase64: await blobToBase64(item.audioBlob),
        audioMimetype: item.audioMimetype,
        audioDuration: item.audioDuration,
      });
    } catch (err) {
      console.error('[SoundSticker:librarySend]', err);
      this.setError(
        err instanceof Error && err.message
          ? err.message
          : `Gagal mengirim stiker dari koleksi (${String(err)}).`,
      );
      this.switchTab('create');
    } finally {
      this.store.busyState = 'idle';
    }
  }
}
