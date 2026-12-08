import {
  DEFAULT_CROP_BOX,
  clampCropBox,
  computeMediaPlacement,
  getOrientedDimensions,
  hitTestTextLayerBody,
  measureTextLayer,
  renderStickerFrame,
  stagePointToTextLocal,
  type MediaPlacement,
  type NormalizedRect,
  type TextLayer,
  type VisualTransform,
} from '../../../lib/image/compositor';
import { STICKER_SIZE_PX } from '../../../lib/validate';
import { icons } from '../icons';
import type { EditorStore, HistorySnapshot } from './store';

interface DecodedGifFrame {
  canvas: HTMLCanvasElement;
  startSec: number;
  endSec: number;
}

type DragAction =
  | { kind: 'pan'; startX: number; startY: number; origCx: number; origCy: number; destW: number; destH: number; snap: HistorySnapshot }
  | { kind: 'text-move'; id: string; startX: number; startY: number; origX: number; origY: number; snap: HistorySnapshot }
  | { kind: 'text-scale'; id: string; startDist: number; origScale: number; snap: HistorySnapshot }
  | { kind: 'text-rotate'; id: string; startAngle: number; origRot: number; snap: HistorySnapshot }
  | { kind: 'crop-move'; startX: number; startY: number; origBox: NormalizedRect; mediaRect: { x: number; y: number; w: number; h: number } }
  | { kind: 'crop-resize'; handle: string; startX: number; startY: number; origBox: NormalizedRect; mediaRect: { x: number; y: number; w: number; h: number } };

export interface StageCanvasCallbacks {
  onPickVisualFile: (file: File) => void;
  onClearVisual: () => void;
  onFocusTextInput: () => void;
}

export class StageCanvasView {
  readonly el: HTMLDivElement;
  private fileInput: HTMLInputElement;
  private stageFrame: HTMLDivElement;
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D;
  private emptyEl: HTMLDivElement;
  private actionsEl: HTMLDivElement;
  private cropBarEl: HTMLDivElement;
  private cropFreeBtn!: HTMLButtonElement;
  private cropSquareBtn!: HTMLButtonElement;

  // Media backing elements
  private imgEl: HTMLImageElement | null = null;
  private videoEl: HTMLVideoElement | null = null;
  private gifFrames: DecodedGifFrame[] = [];
  private loadedUrl: string | null = null;

  // Interaction state
  private drag: DragAction | null = null;
  private snapLineX = false;
  private snapLineY = false;
  private rafPending = false;
  private lastPlacement: MediaPlacement | null = null;
  private lastCropMediaRect: { x: number; y: number; w: number; h: number } | null = null;

  constructor(
    private store: EditorStore,
    private cb: StageCanvasCallbacks,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ssm-stage-wrap';

    this.fileInput = document.createElement('input');
    this.fileInput.type = 'file';
    this.fileInput.accept =
      'image/png,image/jpeg,image/webp,image/gif,video/mp4,video/webm,video/quicktime';
    this.fileInput.style.display = 'none';
    this.fileInput.onchange = () => {
      const f = this.fileInput.files?.[0];
      if (f) this.cb.onPickVisualFile(f);
      this.fileInput.value = '';
    };

    this.stageFrame = document.createElement('div');
    this.stageFrame.className = 'ssm-stage-frame';

    this.canvas = document.createElement('canvas');
    this.canvas.width = STICKER_SIZE_PX;
    this.canvas.height = STICKER_SIZE_PX;
    this.canvas.className = 'ssm-stage-canvas';
    this.ctx = this.canvas.getContext('2d')!;

    this.emptyEl = this.buildEmptyDropzone();
    this.actionsEl = this.buildFloatingActions();
    this.cropBarEl = this.buildCropOverlayBar();

    this.stageFrame.append(
      this.canvas,
      this.emptyEl,
      this.actionsEl,
    );
    this.el.append(this.fileInput, this.stageFrame, this.cropBarEl);

    this.bindDropEvents();
    this.bindCanvasPointerEvents();

    this.store.subscribe((topics) => {
      if (topics.has('visual')) {
        void this.syncVisualSource();
      }
      if (
        topics.has('visual') ||
        topics.has('canvas') ||
        topics.has('text') ||
        topics.has('tool') ||
        topics.has('playback')
      ) {
        this.syncOverlayVisibility();
        this.requestDraw();
      }
    });

    this.syncOverlayVisibility();
  }

  triggerFilePicker(): void {
    this.fileInput.click();
  }

  getVideoElement(): HTMLVideoElement | null {
    return this.videoEl;
  }

  seekVisualTo(sourceTimeSec: number): void {
    if (this.videoEl && this.store.visual?.kind === 'video') {
      const clamped = Math.max(
        0,
        Math.min(
          this.videoEl.duration || this.store.visual.durationSec || 6,
          sourceTimeSec,
        ),
      );
      if (Math.abs(this.videoEl.currentTime - clamped) > 0.02) {
        this.videoEl.currentTime = clamped;
      }
    }
    this.requestDraw();
  }

  requestDraw(): void {
    if (this.rafPending) return;
    this.rafPending = true;
    window.requestAnimationFrame(() => {
      this.rafPending = false;
      this.draw();
    });
  }

  private buildEmptyDropzone(): HTMLDivElement {
    const empty = document.createElement('div');
    empty.className = 'ssm-stage-empty';
    empty.onclick = () => this.fileInput.click();

    const iconWrap = document.createElement('div');
    iconWrap.className = 'ssm-stage-empty-icon';
    iconWrap.appendChild(icons.upload(22));

    const title = document.createElement('div');
    title.className = 'ssm-dropzone-title';
    title.textContent = 'Tarik gambar, GIF, atau video ke sini';

    const hint = document.createElement('div');
    hint.className = 'ssm-dropzone-hint';
    hint.textContent = 'PNG, JPG, WEBP, GIF, MP4 · Paste Ctrl+V juga bisa';

    const pick = document.createElement('span');
    pick.className = 'ssm-pill-btn ssm-pill-primary';
    pick.style.marginTop = '6px';
    pick.textContent = 'Pilih Media';

    empty.append(iconWrap, title, hint, pick);
    return empty;
  }

  private buildFloatingActions(): HTMLDivElement {
    const actions = document.createElement('div');
    actions.className = 'ssm-preview-actions';

    const changeBtn = document.createElement('button');
    changeBtn.type = 'button';
    changeBtn.className = 'ssm-pill-btn';
    changeBtn.textContent = 'Ganti';
    changeBtn.onclick = (e) => {
      e.stopPropagation();
      this.fileInput.click();
    };

    const clearBtn = document.createElement('button');
    clearBtn.type = 'button';
    clearBtn.className = 'ssm-pill-btn';
    clearBtn.setAttribute('aria-label', 'Hapus media');
    clearBtn.appendChild(icons.trash(14));
    clearBtn.onclick = (e) => {
      e.stopPropagation();
      this.cb.onClearVisual();
    };

    actions.append(changeBtn, clearBtn);
    return actions;
  }

  private buildCropOverlayBar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'ssm-crop-overlay-bar';

    const seg = document.createElement('div');
    seg.className = 'ssm-segmented';

    this.cropFreeBtn = document.createElement('button');
    this.cropFreeBtn.type = 'button';
    this.cropFreeBtn.className = 'ssm-seg-btn is-active';
    this.cropFreeBtn.textContent = 'Bebas';
    this.cropFreeBtn.onclick = (e) => {
      e.stopPropagation();
      this.store.cropAspect = 'free';
      this.syncOverlayVisibility();
    };

    this.cropSquareBtn = document.createElement('button');
    this.cropSquareBtn.type = 'button';
    this.cropSquareBtn.className = 'ssm-seg-btn';
    this.cropSquareBtn.textContent = '1:1';
    this.cropSquareBtn.onclick = (e) => {
      e.stopPropagation();
      this.store.cropAspect = '1:1';
      this.enforceSquareCropBox();
      this.syncOverlayVisibility();
      this.requestDraw();
    };
    seg.append(this.cropFreeBtn, this.cropSquareBtn);

    const right = document.createElement('div');
    right.className = 'ssm-crop-overlay-actions';

    const cancelBtn = document.createElement('button');
    cancelBtn.type = 'button';
    cancelBtn.className = 'ssm-pill-btn';
    cancelBtn.textContent = 'Batal';
    cancelBtn.onclick = (e) => {
      e.stopPropagation();
      this.store.cancelCropMode();
    };

    const applyBtn = document.createElement('button');
    applyBtn.type = 'button';
    applyBtn.className = 'ssm-pill-btn ssm-pill-primary';
    applyBtn.append(icons.check(13), document.createTextNode('Terapkan'));
    applyBtn.onclick = (e) => {
      e.stopPropagation();
      this.store.applyCropMode();
    };

    right.append(cancelBtn, applyBtn);
    bar.append(seg, right);
    return bar;
  }

  private enforceSquareCropBox(): void {
    const dims = this.getCurrentFrameDims();
    if (!dims) return;
    const { orientedW, orientedH } = getOrientedDimensions(
      dims.w,
      dims.h,
      this.store.transform.rotationDeg,
    );
    const box = this.store.draftCropBox;
    const pxW = box.w * orientedW;
    const pxH = box.h * orientedH;
    const side = Math.min(pxW, pxH);
    const nw = side / orientedW;
    const nh = side / orientedH;
    const cx = box.x + box.w / 2;
    const cy = box.y + box.h / 2;
    this.store.draftCropBox = clampCropBox({
      x: cx - nw / 2,
      y: cy - nh / 2,
      w: nw,
      h: nh,
    });
  }

  private syncOverlayVisibility(): void {
    const hasVisual = Boolean(this.store.visual);
    this.stageFrame.classList.toggle('has-media', hasVisual);
    this.stageFrame.classList.toggle('is-crop-mode', this.store.cropModeActive);
    this.emptyEl.style.display = hasVisual ? 'none' : 'flex';
    this.canvas.style.display = hasVisual ? 'block' : 'none';
    this.actionsEl.style.display =
      hasVisual && !this.store.cropModeActive ? 'flex' : 'none';
    this.cropBarEl.style.display =
      hasVisual && this.store.cropModeActive ? 'flex' : 'none';
    this.cropFreeBtn.classList.toggle('is-active', this.store.cropAspect === 'free');
    this.cropSquareBtn.classList.toggle('is-active', this.store.cropAspect === '1:1');
  }

  private bindDropEvents(): void {
    this.stageFrame.ondragover = (e) => {
      e.preventDefault();
      this.stageFrame.classList.add('is-dragover');
    };
    this.stageFrame.ondragleave = () => {
      this.stageFrame.classList.remove('is-dragover');
    };
    this.stageFrame.ondrop = (e) => {
      e.preventDefault();
      this.stageFrame.classList.remove('is-dragover');
      const f = e.dataTransfer?.files?.[0];
      if (f) this.cb.onPickVisualFile(f);
    };
  }

  private async syncVisualSource(): Promise<void> {
    const visual = this.store.visual;
    if (!visual) {
      this.cleanupMedia();
      this.requestDraw();
      return;
    }
    if (this.loadedUrl === visual.previewUrl) return;
    this.cleanupMedia();
    this.loadedUrl = visual.previewUrl;

    if (visual.kind === 'video') {
      const vid = document.createElement('video');
      vid.muted = true;
      vid.playsInline = true;
      vid.preload = 'auto';
      vid.src = visual.previewUrl;
      vid.onloadeddata = () => {
        vid.currentTime = this.store.animStart;
        this.requestDraw();
      };
      vid.onseeked = () => this.requestDraw();
      this.videoEl = vid;
      return;
    }

    const img = new Image();
    img.src = visual.previewUrl;
    img.onload = () => this.requestDraw();
    this.imgEl = img;

    if (visual.kind === 'animated-image') {
      void this.decodeGifFrames(visual.file, visual.previewUrl);
    }
  }

  private async decodeGifFrames(file: File, expectedUrl: string): Promise<void> {
    const DecoderCtor = (globalThis as unknown as { ImageDecoder?: any })
      .ImageDecoder;
    if (!DecoderCtor) return;
    try {
      const buf = await file.arrayBuffer();
      if (this.loadedUrl !== expectedUrl) return;
      const decoder = new DecoderCtor({ data: buf, type: file.type });
      await decoder.tracks.ready;
      const count: number = Math.min(80, decoder.tracks.selectedTrack?.frameCount ?? 1);
      const frames: DecodedGifFrame[] = [];
      let elapsed = 0;
      for (let i = 0; i < count; i++) {
        if (this.loadedUrl !== expectedUrl) break;
        const res = await decoder.decode({ frameIndex: i });
        const img = res.image;
        const durSec = Math.max(0.02, (img.duration ?? 100_000) / 1_000_000);
        const c = document.createElement('canvas');
        c.width = img.displayWidth;
        c.height = img.displayHeight;
        c.getContext('2d')?.drawImage(img, 0, 0);
        img.close();
        frames.push({ canvas: c, startSec: elapsed, endSec: elapsed + durSec });
        elapsed += durSec;
      }
      decoder.close();
      if (this.loadedUrl === expectedUrl && frames.length > 1) {
        this.gifFrames = frames;
        this.requestDraw();
      }
    } catch {
      // Fallback to static imgEl
    }
  }

  private cleanupMedia(): void {
    if (this.videoEl) {
      this.videoEl.pause();
      this.videoEl.src = '';
      this.videoEl = null;
    }
    this.imgEl = null;
    this.gifFrames = [];
    this.loadedUrl = null;
  }

  private getCurrentFrame(): { source: CanvasImageSource; w: number; h: number } | null {
    const visual = this.store.visual;
    if (!visual) return null;

    if (visual.kind === 'video' && this.videoEl && this.videoEl.readyState >= 2) {
      return {
        source: this.videoEl,
        w: this.videoEl.videoWidth || STICKER_SIZE_PX,
        h: this.videoEl.videoHeight || STICKER_SIZE_PX,
      };
    }

    if (visual.kind === 'animated-image' && this.gifFrames.length > 0) {
      const animDur = Math.max(0.1, this.store.animEnd - this.store.animStart);
      const loopedOffset = this.store.playheadSec % animDur;
      const targetTime = this.store.animStart + loopedOffset;
      const found =
        this.gifFrames.find((f) => targetTime >= f.startSec && targetTime < f.endSec) ??
        this.gifFrames[this.gifFrames.length - 1]!;
      return {
        source: found.canvas,
        w: found.canvas.width,
        h: found.canvas.height,
      };
    }

    if (this.imgEl && this.imgEl.complete && this.imgEl.naturalWidth > 0) {
      return {
        source: this.imgEl,
        w: this.imgEl.naturalWidth,
        h: this.imgEl.naturalHeight,
      };
    }

    return null;
  }

  private getCurrentFrameDims(): { w: number; h: number } | null {
    const frame = this.getCurrentFrame();
    return frame ? { w: frame.w, h: frame.h } : null;
  }

  private draw(): void {
    const ctx = this.ctx;
    ctx.clearRect(0, 0, STICKER_SIZE_PX, STICKER_SIZE_PX);

    const frame = this.getCurrentFrame();
    if (!frame) return;

    if (this.store.cropModeActive) {
      this.drawCropMode(ctx, frame.source, frame.w, frame.h);
      return;
    }

    this.lastPlacement = renderStickerFrame(
      ctx,
      frame.source,
      frame.w,
      frame.h,
      this.store.transform,
      this.store.textLayers,
      STICKER_SIZE_PX,
    );

    // CapCut Cyan snap guides
    if (this.snapLineX || this.snapLineY) {
      ctx.save();
      ctx.strokeStyle = '#00c2b8';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      if (this.snapLineX) {
        ctx.beginPath();
        ctx.moveTo(STICKER_SIZE_PX / 2, 0);
        ctx.lineTo(STICKER_SIZE_PX / 2, STICKER_SIZE_PX);
        ctx.stroke();
      }
      if (this.snapLineY) {
        ctx.beginPath();
        ctx.moveTo(0, STICKER_SIZE_PX / 2);
        ctx.lineTo(STICKER_SIZE_PX, STICKER_SIZE_PX / 2);
        ctx.stroke();
      }
      ctx.restore();
    }

    // Selected text bounding box & CapCut handles
    const sel = this.store.getSelectedTextLayer();
    if (sel) {
      this.drawTextSelectionBox(ctx, sel);
    }
  }

  private drawCropMode(
    ctx: CanvasRenderingContext2D,
    source: CanvasImageSource,
    rawW: number,
    rawH: number,
  ): void {
    const previewTransform: VisualTransform = {
      ...this.store.transform,
      cx: 0.5,
      cy: 0.5,
      zoom: 0.88,
      fit: 'contain',
      cropBox: { ...DEFAULT_CROP_BOX },
    };
    const placement = renderStickerFrame(
      ctx,
      source,
      rawW,
      rawH,
      previewTransform,
      [],
      STICKER_SIZE_PX,
    );
    if (!placement) return;

    const mediaRect = {
      x: placement.fullX,
      y: placement.fullY,
      w: placement.fullW,
      h: placement.fullH,
    };
    this.lastCropMediaRect = mediaRect;

    const box = this.store.draftCropBox;
    const rx = mediaRect.x + box.x * mediaRect.w;
    const ry = mediaRect.y + box.y * mediaRect.h;
    const rw = box.w * mediaRect.w;
    const rh = box.h * mediaRect.h;

    // Translucent scrim outside crop box
    ctx.save();
    ctx.fillStyle = 'rgba(10, 10, 10, 0.42)';
    ctx.beginPath();
    ctx.rect(0, 0, STICKER_SIZE_PX, STICKER_SIZE_PX);
    ctx.rect(rx, ry, rw, rh);
    ctx.fill('evenodd');

    // Crisp crop border
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 2;
    ctx.strokeRect(rx, ry, rw, rh);

    // 3x3 Rule-of-thirds grid
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.45)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 2; i++) {
      ctx.beginPath();
      ctx.moveTo(rx + (rw * i) / 3, ry);
      ctx.lineTo(rx + (rw * i) / 3, ry + rh);
      ctx.stroke();
      ctx.beginPath();
      ctx.moveTo(rx, ry + (rh * i) / 3);
      ctx.lineTo(rx + rw, ry + (rh * i) / 3);
      ctx.stroke();
    }

    // Thick CapCut corner brackets & edge handles
    ctx.strokeStyle = '#ffffff';
    ctx.lineWidth = 4;
    const L = Math.min(18, rw * 0.25, rh * 0.25);
    const drawCorner = (x: number, y: number, dx: number, dy: number) => {
      ctx.beginPath();
      ctx.moveTo(x + dx * L, y);
      ctx.lineTo(x, y);
      ctx.lineTo(x, y + dy * L);
      ctx.stroke();
    };
    drawCorner(rx, ry, 1, 1);
    drawCorner(rx + rw, ry, -1, 1);
    drawCorner(rx, ry + rh, 1, -1);
    drawCorner(rx + rw, ry + rh, -1, -1);

    // Edge pill handles
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(rx + rw / 2 - 12, ry - 2.5, 24, 5);
    ctx.fillRect(rx + rw / 2 - 12, ry + rh - 2.5, 24, 5);
    ctx.fillRect(rx - 2.5, ry + rh / 2 - 12, 5, 24);
    ctx.fillRect(rx + rw - 2.5, ry + rh / 2 - 12, 5, 24);
    ctx.restore();
  }

  private getTextHandlePositions(layer: TextLayer): {
    halfW: number;
    halfH: number;
    del: { x: number; y: number };
    rot: { x: number; y: number };
    scale: { x: number; y: number };
  } {
    const metrics = measureTextLayer(layer, this.ctx);
    const halfW = (metrics.width * layer.scale) / 2 + 8;
    const halfH = (metrics.height * layer.scale) / 2 + 8;
    const cx = layer.x * STICKER_SIZE_PX;
    const cy = layer.y * STICKER_SIZE_PX;
    const cos = Math.cos(layer.rotationRad);
    const sin = Math.sin(layer.rotationRad);
    const toStage = (lx: number, ly: number) => ({
      x: cx + lx * cos - ly * sin,
      y: cy + lx * sin + ly * cos,
    });
    return {
      halfW,
      halfH,
      del: toStage(-halfW, -halfH),
      rot: toStage(halfW, -halfH),
      scale: toStage(halfW, halfH),
    };
  }

  private drawTextSelectionBox(ctx: CanvasRenderingContext2D, layer: TextLayer): void {
    const { halfW, halfH, del, rot, scale } = this.getTextHandlePositions(layer);
    const cx = layer.x * STICKER_SIZE_PX;
    const cy = layer.y * STICKER_SIZE_PX;

    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(layer.rotationRad);
    ctx.strokeStyle = '#00c2b8';
    ctx.lineWidth = 2;
    ctx.strokeRect(-halfW, -halfH, halfW * 2, halfH * 2);
    ctx.restore();

    const drawBadge = (
      pt: { x: number; y: number },
      bg: string,
      fg: string,
      symbol: string,
    ) => {
      ctx.save();
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, 13, 0, Math.PI * 2);
      ctx.fillStyle = bg;
      ctx.fill();
      ctx.lineWidth = 2;
      ctx.strokeStyle = '#0a0a0a';
      ctx.stroke();
      ctx.fillStyle = fg;
      ctx.font = 'bold 14px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(symbol, pt.x, pt.y + 0.5);
      ctx.restore();
    };

    drawBadge(del, '#ffffff', '#0a0a0a', '✕');
    drawBadge(rot, '#ffffff', '#0a0a0a', '↻');
    drawBadge(scale, '#0a0a0a', '#ffffff', '⤡');
  }

  private getStageCoords(e: PointerEvent | WheelEvent): { x: number; y: number } {
    const rect = this.canvas.getBoundingClientRect();
    const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * STICKER_SIZE_PX;
    const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * STICKER_SIZE_PX;
    return { x, y };
  }

  private bindCanvasPointerEvents(): void {
    this.canvas.addEventListener('pointerdown', (e) => {
      if (!this.store.visual) return;
      const pt = this.getStageCoords(e);

      if (this.store.cropModeActive) {
        this.handleCropPointerDown(e, pt);
        return;
      }

      // 1. Check handles of currently selected text layer
      const sel = this.store.getSelectedTextLayer();
      if (sel) {
        const handles = this.getTextHandlePositions(sel);
        const dist = (a: { x: number; y: number }, b: { x: number; y: number }) =>
          Math.hypot(a.x - b.x, a.y - b.y);

        if (dist(pt, handles.del) <= 18) {
          this.store.deleteTextLayer(sel.id);
          return;
        }
        if (dist(pt, handles.rot) <= 18) {
          const cx = sel.x * STICKER_SIZE_PX;
          const cy = sel.y * STICKER_SIZE_PX;
          this.drag = {
            kind: 'text-rotate',
            id: sel.id,
            startAngle: Math.atan2(pt.y - cy, pt.x - cx),
            origRot: sel.rotationRad,
            snap: this.store.captureSnapshot(),
          };
          this.canvas.setPointerCapture(e.pointerId);
          return;
        }
        if (dist(pt, handles.scale) <= 18) {
          const cx = sel.x * STICKER_SIZE_PX;
          const cy = sel.y * STICKER_SIZE_PX;
          this.drag = {
            kind: 'text-scale',
            id: sel.id,
            startDist: Math.max(12, Math.hypot(pt.x - cx, pt.y - cy)),
            origScale: sel.scale,
            snap: this.store.captureSnapshot(),
          };
          this.canvas.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 2. Hit-test any text layer body (top-most first)
      for (let i = this.store.textLayers.length - 1; i >= 0; i--) {
        const layer = this.store.textLayers[i]!;
        if (hitTestTextLayerBody(pt.x, pt.y, layer, this.ctx, STICKER_SIZE_PX)) {
          this.store.selectTextLayer(layer.id);
          this.drag = {
            kind: 'text-move',
            id: layer.id,
            startX: pt.x,
            startY: pt.y,
            origX: layer.x,
            origY: layer.y,
            snap: this.store.captureSnapshot(),
          };
          this.canvas.setPointerCapture(e.pointerId);
          return;
        }
      }

      // 3. Otherwise deselect text and start panning visual media
      this.store.selectTextLayer(null);
      const dims = this.getCurrentFrameDims();
      const placement =
        this.lastPlacement ??
        (dims
          ? computeMediaPlacement(dims.w, dims.h, this.store.transform, STICKER_SIZE_PX)
          : null);
      if (placement) {
        this.drag = {
          kind: 'pan',
          startX: pt.x,
          startY: pt.y,
          origCx: this.store.transform.cx,
          origCy: this.store.transform.cy,
          destW: Math.max(1, placement.destW),
          destH: Math.max(1, placement.destH),
          snap: this.store.captureSnapshot(),
        };
        this.canvas.setPointerCapture(e.pointerId);
      }
    });

    this.canvas.addEventListener('pointermove', (e) => {
      if (!this.drag) return;
      const pt = this.getStageCoords(e);
      this.snapLineX = false;
      this.snapLineY = false;

      if (this.drag.kind === 'pan') {
        const dx = pt.x - this.drag.startX;
        const dy = pt.y - this.drag.startY;
        let nextCx = Math.max(-0.5, Math.min(1.5, this.drag.origCx - dx / this.drag.destW));
        let nextCy = Math.max(-0.5, Math.min(1.5, this.drag.origCy - dy / this.drag.destH));
        if (Math.abs(nextCx - 0.5) < 0.018) {
          nextCx = 0.5;
          this.snapLineX = true;
        }
        if (Math.abs(nextCy - 0.5) < 0.018) {
          nextCy = 0.5;
          this.snapLineY = true;
        }
        this.store.updateTransform({ cx: nextCx, cy: nextCy }, false);
        return;
      }

      if (this.drag.kind === 'text-move') {
        const dx = (pt.x - this.drag.startX) / STICKER_SIZE_PX;
        const dy = (pt.y - this.drag.startY) / STICKER_SIZE_PX;
        let nx = Math.max(0.05, Math.min(0.95, this.drag.origX + dx));
        let ny = Math.max(0.05, Math.min(0.95, this.drag.origY + dy));
        if (Math.abs(nx - 0.5) < 0.022) {
          nx = 0.5;
          this.snapLineX = true;
        }
        if (Math.abs(ny - 0.5) < 0.022) {
          ny = 0.5;
          this.snapLineY = true;
        }
        this.store.updateTextLayer(this.drag.id, { x: nx, y: ny }, false);
        return;
      }

      if (this.drag.kind === 'text-scale') {
        const dragId = this.drag.id;
        const layer = this.store.textLayers.find((l) => l.id === dragId);
        if (!layer) return;
        const cx = layer.x * STICKER_SIZE_PX;
        const cy = layer.y * STICKER_SIZE_PX;
        const curDist = Math.max(12, Math.hypot(pt.x - cx, pt.y - cy));
        const nextScale = Math.max(
          0.35,
          Math.min(3.5, this.drag.origScale * (curDist / this.drag.startDist)),
        );
        this.store.updateTextLayer(dragId, { scale: nextScale }, false);
        return;
      }

      if (this.drag.kind === 'text-rotate') {
        const dragId = this.drag.id;
        const layer = this.store.textLayers.find((l) => l.id === dragId);
        if (!layer) return;
        const cx = layer.x * STICKER_SIZE_PX;
        const cy = layer.y * STICKER_SIZE_PX;
        const curAngle = Math.atan2(pt.y - cy, pt.x - cx);
        let nextRot = this.drag.origRot + (curAngle - this.drag.startAngle);
        // Gentle magnetic snap to 0, ±45, ±90 deg
        const step = Math.PI / 4;
        const nearest = Math.round(nextRot / step) * step;
        if (Math.abs(nextRot - nearest) < 0.07) {
          nextRot = nearest;
        }
        this.store.updateTextLayer(dragId, { rotationRad: nextRot }, false);
        return;
      }

      if (this.drag.kind === 'crop-move' || this.drag.kind === 'crop-resize') {
        this.handleCropPointerMove(pt);
      }
    });

    const endDrag = () => {
      if (!this.drag) return;
      if (
        this.drag.kind === 'pan' ||
        this.drag.kind === 'text-move' ||
        this.drag.kind === 'text-scale' ||
        this.drag.kind === 'text-rotate'
      ) {
        this.store.pushHistory(this.drag.snap);
      }
      this.drag = null;
      this.snapLineX = false;
      this.snapLineY = false;
      this.requestDraw();
    };

    this.canvas.addEventListener('pointerup', endDrag);
    this.canvas.addEventListener('pointercancel', endDrag);

    // Double-click text layer to jump straight into text editing
    this.canvas.addEventListener('dblclick', (e) => {
      if (this.store.cropModeActive) return;
      const rect = this.canvas.getBoundingClientRect();
      const x = ((e.clientX - rect.left) / Math.max(1, rect.width)) * STICKER_SIZE_PX;
      const y = ((e.clientY - rect.top) / Math.max(1, rect.height)) * STICKER_SIZE_PX;
      for (let i = this.store.textLayers.length - 1; i >= 0; i--) {
        const layer = this.store.textLayers[i]!;
        if (hitTestTextLayerBody(x, y, layer, this.ctx, STICKER_SIZE_PX)) {
          this.store.selectTextLayer(layer.id);
          this.cb.onFocusTextInput();
          return;
        }
      }
    });

    // Wheel-to-zoom directly on canvas
    this.canvas.addEventListener(
      'wheel',
      (e) => {
        if (!this.store.visual || this.store.cropModeActive) return;
        e.preventDefault();
        const factor = e.deltaY < 0 ? 1.07 : 0.93;
        const nextZoom = Math.max(
          0.5,
          Math.min(4, Number((this.store.transform.zoom * factor).toFixed(2))),
        );
        this.store.updateTransform({ zoom: nextZoom }, false);
      },
      { passive: false },
    );
  }

  private handleCropPointerDown(e: PointerEvent, pt: { x: number; y: number }): void {
    const mr = this.lastCropMediaRect;
    if (!mr) return;
    const b = this.store.draftCropBox;
    const rx = mr.x + b.x * mr.w;
    const ry = mr.y + b.y * mr.h;
    const rw = b.w * mr.w;
    const rh = b.h * mr.h;

    const hit = (hx: number, hy: number) => Math.hypot(pt.x - hx, pt.y - hy) <= 22;
    let handle = '';
    if (hit(rx, ry)) handle = 'nw';
    else if (hit(rx + rw, ry)) handle = 'ne';
    else if (hit(rx, ry + rh)) handle = 'sw';
    else if (hit(rx + rw, ry + rh)) handle = 'se';
    else if (hit(rx + rw / 2, ry)) handle = 'n';
    else if (hit(rx + rw / 2, ry + rh)) handle = 's';
    else if (hit(rx, ry + rh / 2)) handle = 'w';
    else if (hit(rx + rw, ry + rh / 2)) handle = 'e';

    if (handle) {
      this.drag = {
        kind: 'crop-resize',
        handle,
        startX: pt.x,
        startY: pt.y,
        origBox: { ...b },
        mediaRect: mr,
      };
      this.canvas.setPointerCapture(e.pointerId);
      return;
    }

    if (pt.x >= rx && pt.x <= rx + rw && pt.y >= ry && pt.y <= ry + rh) {
      this.drag = {
        kind: 'crop-move',
        startX: pt.x,
        startY: pt.y,
        origBox: { ...b },
        mediaRect: mr,
      };
      this.canvas.setPointerCapture(e.pointerId);
    }
  }

  private handleCropPointerMove(pt: { x: number; y: number }): void {
    if (!this.drag) return;
    if (this.drag.kind === 'crop-move') {
      const dx = (pt.x - this.drag.startX) / this.drag.mediaRect.w;
      const dy = (pt.y - this.drag.startY) / this.drag.mediaRect.h;
      const orig = this.drag.origBox;
      this.store.draftCropBox = {
        x: Math.max(0, Math.min(1 - orig.w, orig.x + dx)),
        y: Math.max(0, Math.min(1 - orig.h, orig.y + dy)),
        w: orig.w,
        h: orig.h,
      };
      this.requestDraw();
      return;
    }

    if (this.drag.kind === 'crop-resize') {
      const dx = (pt.x - this.drag.startX) / this.drag.mediaRect.w;
      const dy = (pt.y - this.drag.startY) / this.drag.mediaRect.h;
      const o = this.drag.origBox;
      let left = o.x;
      let top = o.y;
      let right = o.x + o.w;
      let bottom = o.y + o.h;
      const min = 0.08;

      if (this.drag.handle.includes('w')) left = Math.max(0, Math.min(right - min, o.x + dx));
      if (this.drag.handle.includes('e')) right = Math.min(1, Math.max(left + min, o.x + o.w + dx));
      if (this.drag.handle.includes('n')) top = Math.max(0, Math.min(bottom - min, o.y + dy));
      if (this.drag.handle.includes('s')) bottom = Math.min(1, Math.max(top + min, o.y + o.h + dy));

      let next = clampCropBox({
        x: left,
        y: top,
        w: right - left,
        h: bottom - top,
      });

      if (this.store.cropAspect === '1:1') {
        const aspect = this.drag.mediaRect.w / Math.max(1, this.drag.mediaRect.h);
        const sidePx = Math.min(
          next.w * this.drag.mediaRect.w,
          next.h * this.drag.mediaRect.h,
        );
        const nw = sidePx / this.drag.mediaRect.w;
        const nh = (sidePx / this.drag.mediaRect.w) * aspect;
        next = clampCropBox({
          x: this.drag.handle.includes('w') ? right - nw : left,
          y: this.drag.handle.includes('n') ? bottom - nh : top,
          w: nw,
          h: nh,
        });
      }

      this.store.draftCropBox = next;
      this.requestDraw();
    }
  }
}
