import {
  STICKER_FONTS,
  TEXT_STYLE_PRESETS,
  normalizeRotationDeg,
  type TextBgStyle,
} from '../../../lib/image/compositor';
import { formatDuration } from '../../../lib/validate';
import { icons } from '../icons';
import type { EditorStore, EditorTool } from './store';

export interface InspectorCallbacks {
  onUploadAudio: (file: File) => void;
  onToggleRecord: () => void;
  onUseVideoAudio: (enabled: boolean) => void;
  onClearAudio: () => void;
}

const COLOR_SWATCHES = [
  '#ffffff',
  '#0a0a0a',
  '#ffd60a',
  '#ff3b30',
  '#25d366',
  '#00c2b8',
];

export class InspectorView {
  readonly el: HTMLDivElement;
  private tabButtons = new Map<EditorTool, HTMLButtonElement>();
  private contentEl: HTMLDivElement;
  private audioInput: HTMLInputElement;
  private textInputEl: HTMLTextAreaElement | null = null;

  constructor(
    private store: EditorStore,
    private cb: InspectorCallbacks,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ssm-inspector';

    this.audioInput = document.createElement('input');
    this.audioInput.type = 'file';
    this.audioInput.accept = 'audio/*';
    this.audioInput.style.display = 'none';
    this.audioInput.onchange = () => {
      const f = this.audioInput.files?.[0];
      if (f) this.cb.onUploadAudio(f);
      this.audioInput.value = '';
    };

    const bar = document.createElement('div');
    bar.className = 'ssm-tool-bar';

    const tools: Array<{ id: EditorTool; label: string; icon: () => SVGSVGElement }> = [
      { id: 'crop', label: 'Crop', icon: () => icons.crop(14) },
      { id: 'text', label: 'Teks', icon: () => icons.text(14) },
      { id: 'audio', label: 'Suara', icon: () => icons.music(14) },
      { id: 'pack', label: 'Pack', icon: () => icons.info(14) },
    ];

    for (const t of tools) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ssm-tool-pill';
      btn.append(t.icon(), document.createTextNode(t.label));
      btn.onclick = () => this.store.setActiveTool(t.id);
      this.tabButtons.set(t.id, btn);
      bar.appendChild(btn);
    }

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'ssm-inspector-body';

    this.el.append(this.audioInput, bar, this.contentEl);

    this.store.subscribe((topics) => {
      if (
        topics.has('tool') ||
        topics.has('visual') ||
        topics.has('audio') ||
        topics.has('history') ||
        (topics.has('text') && this.store.activeTool === 'text')
      ) {
        // Avoid losing textarea focus when typing text
        if (
          this.store.activeTool === 'text' &&
          this.textInputEl &&
          this.textInputEl === this.getActiveShadowElement() &&
          topics.has('text') &&
          !topics.has('tool') &&
          !topics.has('history')
        ) {
          return;
        }
        this.render();
      }
    });

    this.render();
  }

  private getActiveShadowElement(): Element | null {
    const root = this.el.getRootNode();
    if (root instanceof ShadowRoot) return root.activeElement;
    return document.activeElement;
  }

  focusTextInput(): void {
    if (this.store.activeTool !== 'text') {
      this.store.setActiveTool('text');
    }
    window.setTimeout(() => {
      this.textInputEl?.focus();
      this.textInputEl?.select();
    }, 10);
  }

  triggerAudioPicker(): void {
    this.audioInput.click();
  }

  render(): void {
    for (const [id, btn] of this.tabButtons) {
      btn.classList.toggle('is-active', this.store.activeTool === id);
    }

    this.textInputEl = null;
    this.contentEl.innerHTML = '';

    switch (this.store.activeTool) {
      case 'crop':
        this.renderCropInspector();
        break;
      case 'text':
        this.renderTextInspector();
        break;
      case 'audio':
        this.renderAudioInspector();
        break;
      case 'pack':
        this.renderPackInspector();
        break;
    }
  }

  private renderCropInspector(): void {
    const hasVisual = Boolean(this.store.visual);

    const row1 = document.createElement('div');
    row1.className = 'ssm-insp-row';

    const seg = document.createElement('div');
    seg.className = 'ssm-segmented';

    const btnContain = document.createElement('button');
    btnContain.type = 'button';
    btnContain.className = `ssm-seg-btn${this.store.transform.fit === 'contain' ? ' is-active' : ''}`;
    btnContain.textContent = 'Utuh';
    btnContain.disabled = !hasVisual;
    btnContain.onclick = () =>
      this.store.updateTransform({ fit: 'contain', cx: 0.5, cy: 0.5 }, true);

    const btnCover = document.createElement('button');
    btnCover.type = 'button';
    btnCover.className = `ssm-seg-btn${this.store.transform.fit === 'cover' ? ' is-active' : ''}`;
    btnCover.textContent = 'Penuh';
    btnCover.disabled = !hasVisual;
    btnCover.onclick = () =>
      this.store.updateTransform({ fit: 'cover', cx: 0.5, cy: 0.5 }, true);

    seg.append(btnContain, btnCover);

    const quickGroup = document.createElement('div');
    quickGroup.className = 'ssm-insp-actions';

    const cropBoxBtn = document.createElement('button');
    cropBoxBtn.type = 'button';
    cropBoxBtn.className = `ssm-chip-btn${this.store.cropModeActive ? ' is-active' : ''}`;
    cropBoxBtn.disabled = !hasVisual;
    cropBoxBtn.append(icons.crop(13), document.createTextNode('Crop Box'));
    cropBoxBtn.onclick = () => {
      if (this.store.cropModeActive) this.store.cancelCropMode();
      else this.store.enterCropMode();
    };

    const rotBtn = document.createElement('button');
    rotBtn.type = 'button';
    rotBtn.className = 'ssm-chip-btn';
    rotBtn.title = 'Putar 90°';
    rotBtn.disabled = !hasVisual;
    rotBtn.appendChild(icons.rotateCw(14));
    rotBtn.onclick = () => {
      const next = normalizeRotationDeg(this.store.transform.rotationDeg + 90);
      this.store.updateTransform({ rotationDeg: next }, true);
    };

    const flipBtn = document.createElement('button');
    flipBtn.type = 'button';
    flipBtn.className = `ssm-chip-btn${this.store.transform.flipX ? ' is-active' : ''}`;
    flipBtn.title = 'Balik horizontal';
    flipBtn.disabled = !hasVisual;
    flipBtn.appendChild(icons.flipH(14));
    flipBtn.onclick = () => {
      this.store.updateTransform({ flipX: !this.store.transform.flipX }, true);
    };

    const resetBtn = document.createElement('button');
    resetBtn.type = 'button';
    resetBtn.className = 'ssm-chip-btn';
    resetBtn.title = 'Reset transformasi';
    resetBtn.disabled = !hasVisual;
    resetBtn.appendChild(icons.reset(13));
    resetBtn.onclick = () => this.store.resetTransform();

    quickGroup.append(cropBoxBtn, rotBtn, flipBtn, resetBtn);
    row1.append(seg, quickGroup);

    // Zoom slider row
    const row2 = document.createElement('div');
    row2.className = 'ssm-slider-row';

    const zLbl = document.createElement('span');
    zLbl.className = 'ssm-insp-label';
    zLbl.textContent = 'Zoom';

    const zVal = document.createElement('span');
    zVal.className = 'ssm-meta-text';
    zVal.textContent = `${Math.round(this.store.transform.zoom * 100)}%`;

    const zInput = document.createElement('input');
    zInput.type = 'range';
    zInput.className = 'ssm-range';
    zInput.min = '0.5';
    zInput.max = '4';
    zInput.step = '0.05';
    zInput.disabled = !hasVisual;
    zInput.value = String(this.store.transform.zoom);
    zInput.oninput = () => {
      const v = Number(zInput.value);
      zVal.textContent = `${Math.round(v * 100)}%`;
      this.store.updateTransform({ zoom: v }, false);
    };

    row2.append(zLbl, zInput, zVal);

    const hint = document.createElement('div');
    hint.className = 'ssm-insp-hint';
    hint.textContent = hasVisual
      ? 'Geser langsung di kanvas untuk atur posisi · Scroll mouse untuk zoom'
      : 'Unggah gambar, GIF, atau video dulu untuk mulai crop.';

    this.contentEl.append(row1, row2, hint);
  }

  private renderTextInspector(): void {
    const topRow = document.createElement('div');
    topRow.className = 'ssm-insp-row';

    const addBtn = document.createElement('button');
    addBtn.type = 'button';
    addBtn.className = 'ssm-chip-btn ssm-chip-primary';
    addBtn.append(icons.plus(13), document.createTextNode('Tambah Teks'));
    addBtn.onclick = () => {
      this.store.addTextLayer('TEKS STIKER');
      this.focusTextInput();
    };
    topRow.appendChild(addBtn);

    if (this.store.textLayers.length > 0) {
      const layerStrip = document.createElement('div');
      layerStrip.className = 'ssm-layer-strip';
      this.store.textLayers.forEach((layer, i) => {
        const pill = document.createElement('button');
        pill.type = 'button';
        pill.className = `ssm-layer-pill${layer.id === this.store.selectedTextId ? ' is-active' : ''}`;
        const label = layer.text.trim().slice(0, 12) || `Teks ${i + 1}`;
        pill.textContent = label;
        pill.onclick = () => this.store.selectTextLayer(layer.id);
        layerStrip.appendChild(pill);
      });
      topRow.appendChild(layerStrip);
    }

    this.contentEl.appendChild(topRow);

    const sel = this.store.getSelectedTextLayer();
    if (!sel) {
      const hint = document.createElement('div');
      hint.className = 'ssm-insp-hint';
      hint.textContent =
        'Klik "Tambah Teks" untuk menambah caption meme atau stiker, lalu drag langsung di kanvas.';
      this.contentEl.appendChild(hint);
      return;
    }

    // Text input
    const textarea = document.createElement('textarea');
    textarea.className = 'ssm-textarea';
    textarea.rows = 2;
    textarea.placeholder = 'Ketik teks stiker (Enter untuk baris baru)…';
    textarea.value = sel.text;
    textarea.oninput = () => {
      this.store.updateTextLayer(sel.id, { text: textarea.value }, false);
    };
    this.textInputEl = textarea;

    // 1-Click Presets
    const presetRow = document.createElement('div');
    presetRow.className = 'ssm-preset-row';
    for (const preset of TEXT_STYLE_PRESETS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'ssm-preset-chip';
      btn.style.background = preset.previewBg;
      btn.style.color = preset.previewColor;
      if (preset.previewBorder) btn.style.borderColor = preset.previewBorder;
      btn.textContent = preset.label;
      btn.onclick = () => this.store.updateTextLayer(sel.id, preset.patch, true);
      presetRow.appendChild(btn);
    }

    // Font selector
    const fontRow = document.createElement('div');
    fontRow.className = 'ssm-font-row';
    for (const f of STICKER_FONTS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `ssm-chip-btn${sel.fontId === f.id ? ' is-active' : ''}`;
      btn.style.fontFamily = f.family;
      btn.textContent = f.label;
      btn.onclick = () => this.store.updateTextLayer(sel.id, { fontId: f.id }, true);
      fontRow.appendChild(btn);
    }

    // Color & Stroke swatches
    const colorRow = document.createElement('div');
    colorRow.className = 'ssm-insp-row';

    const textColorWrap = document.createElement('div');
    textColorWrap.className = 'ssm-swatch-group';
    const tcLbl = document.createElement('span');
    tcLbl.className = 'ssm-insp-label';
    tcLbl.textContent = 'Warna';
    textColorWrap.appendChild(tcLbl);
    for (const hex of COLOR_SWATCHES) {
      const sw = document.createElement('button');
      sw.type = 'button';
      sw.className = `ssm-swatch${sel.color.toLowerCase() === hex ? ' is-active' : ''}`;
      sw.style.background = hex;
      sw.setAttribute('aria-label', `Warna teks ${hex}`);
      sw.onclick = () => this.store.updateTextLayer(sel.id, { color: hex }, true);
      textColorWrap.appendChild(sw);
    }
    const colorPicker = document.createElement('input');
    colorPicker.type = 'color';
    colorPicker.className = 'ssm-color-picker';
    colorPicker.value = sel.color;
    colorPicker.oninput = () =>
      this.store.updateTextLayer(sel.id, { color: colorPicker.value }, false);
    textColorWrap.appendChild(colorPicker);

    colorRow.appendChild(textColorWrap);

    // Outline width + Background style + Align
    const strokeRow = document.createElement('div');
    strokeRow.className = 'ssm-slider-row';

    const sLbl = document.createElement('span');
    sLbl.className = 'ssm-insp-label';
    sLbl.textContent = 'Outline';

    const sVal = document.createElement('span');
    sVal.className = 'ssm-meta-text';
    sVal.textContent = `${sel.strokeWidth}px`;

    const sInput = document.createElement('input');
    sInput.type = 'range';
    sInput.className = 'ssm-range';
    sInput.min = '0';
    sInput.max = '16';
    sInput.step = '1';
    sInput.value = String(sel.strokeWidth);
    sInput.oninput = () => {
      const v = Number(sInput.value);
      sVal.textContent = `${v}px`;
      this.store.updateTextLayer(sel.id, { strokeWidth: v }, false);
    };

    const sColor = document.createElement('input');
    sColor.type = 'color';
    sColor.className = 'ssm-color-picker';
    sColor.title = 'Warna outline';
    sColor.value = sel.strokeColor;
    sColor.oninput = () =>
      this.store.updateTextLayer(sel.id, { strokeColor: sColor.value }, false);

    strokeRow.append(sLbl, sInput, sVal, sColor);

    // Background box + Align + Delete
    const bottomRow = document.createElement('div');
    bottomRow.className = 'ssm-insp-row';

    const bgSeg = document.createElement('div');
    bgSeg.className = 'ssm-segmented';
    const bgOpts: Array<{ id: TextBgStyle; label: string }> = [
      { id: 'none', label: 'Polos' },
      { id: 'solid', label: 'Box' },
      { id: 'translucent', label: 'Kaca' },
    ];
    for (const opt of bgOpts) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ssm-seg-btn${sel.bgStyle === opt.id ? ' is-active' : ''}`;
      b.textContent = opt.label;
      b.onclick = () => this.store.updateTextLayer(sel.id, { bgStyle: opt.id }, true);
      bgSeg.appendChild(b);
    }

    const alignGroup = document.createElement('div');
    alignGroup.className = 'ssm-insp-actions';
    const aligns: Array<{ id: 'left' | 'center' | 'right'; icon: () => SVGSVGElement }> = [
      { id: 'left', icon: () => icons.alignLeft(13) },
      { id: 'center', icon: () => icons.alignCenter(13) },
      { id: 'right', icon: () => icons.alignRight(13) },
    ];
    for (const a of aligns) {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = `ssm-chip-btn${sel.align === a.id ? ' is-active' : ''}`;
      b.appendChild(a.icon());
      b.onclick = () => this.store.updateTextLayer(sel.id, { align: a.id }, true);
      alignGroup.appendChild(b);
    }

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'ssm-chip-btn ssm-chip-danger';
    delBtn.title = 'Hapus teks';
    delBtn.appendChild(icons.trash(13));
    delBtn.onclick = () => this.store.deleteTextLayer(sel.id);
    alignGroup.appendChild(delBtn);

    bottomRow.append(bgSeg, alignGroup);

    this.contentEl.append(
      textarea,
      presetRow,
      fontRow,
      colorRow,
      strokeRow,
      bottomRow,
    );
  }

  private renderAudioInspector(): void {
    const btnRow = document.createElement('div');
    btnRow.className = 'ssm-btn-row';

    const uploadBtn = document.createElement('button');
    uploadBtn.type = 'button';
    uploadBtn.className = 'ssm-btn is-full';
    uploadBtn.append(icons.upload(14), document.createTextNode('Unggah audio'));
    uploadBtn.onclick = () => this.audioInput.click();

    const recBtn = document.createElement('button');
    recBtn.type = 'button';
    recBtn.className = `ssm-btn is-full${this.store.isRecording ? ' ssm-btn-recording' : ''}`;
    if (this.store.isRecording) {
      recBtn.append(
        icons.square(12),
        document.createTextNode(`Stop (${formatDuration(this.store.recSeconds)})`),
      );
    } else {
      recBtn.append(icons.mic(14), document.createTextNode('Rekam suara'));
    }
    recBtn.onclick = () => this.cb.onToggleRecord();

    btnRow.append(uploadBtn, recBtn);
    this.contentEl.appendChild(btnRow);

    if (this.store.visual?.kind === 'video' && this.store.visual.hasVideoAudio) {
      const chkLabel = document.createElement('label');
      chkLabel.className = 'ssm-checkbox-row';
      const chk = document.createElement('input');
      chk.type = 'checkbox';
      chk.checked = this.store.useVideoAudio;
      chk.onchange = () => this.cb.onUseVideoAudio(chk.checked);
      chkLabel.append(chk, document.createTextNode('Pakai suara dari video'));
      this.contentEl.appendChild(chkLabel);
    }

    if (this.store.audio) {
      const row = document.createElement('div');
      row.className = 'ssm-insp-row';
      const meta = document.createElement('span');
      meta.className = 'ssm-insp-hint';
      const durLen = Math.max(0, this.store.audioEnd - this.store.audioStart);
      meta.textContent = `Potongan suara: ${this.store.audioStart.toFixed(1)}d–${this.store.audioEnd.toFixed(1)}d (${durLen.toFixed(1)}d) · Bebas atur di Timeline bawah`;
      const del = document.createElement('button');
      del.type = 'button';
      del.className = 'ssm-chip-btn ssm-chip-danger';
      del.append(icons.trash(13), document.createTextNode('Hapus'));
      del.onclick = () => this.cb.onClearAudio();
      row.append(meta, del);
      this.contentEl.appendChild(row);
    }
  }

  private renderPackInspector(): void {
    const grid = document.createElement('div');
    grid.className = 'ssm-pack-grid';

    const packInput = document.createElement('input');
    packInput.className = 'ssm-input';
    packInput.placeholder = 'Nama pack stiker';
    packInput.value = this.store.packName;
    packInput.oninput = () => {
      this.store.packName = packInput.value;
      this.store.lastBuiltSticker = null;
    };

    const authorInput = document.createElement('input');
    authorInput.className = 'ssm-input';
    authorInput.placeholder = 'Pembuat (author)';
    authorInput.value = this.store.author;
    authorInput.oninput = () => {
      this.store.author = authorInput.value;
      this.store.lastBuiltSticker = null;
    };

    const emojiInput = document.createElement('input');
    emojiInput.className = 'ssm-input';
    emojiInput.placeholder = 'Emoji kategori (mis. 😂🔊)';
    emojiInput.value = this.store.emojis;
    emojiInput.oninput = () => {
      this.store.emojis = emojiInput.value;
      this.store.lastBuiltSticker = null;
    };

    grid.append(packInput, authorInput, emojiInput);
    this.contentEl.appendChild(grid);
  }
}
