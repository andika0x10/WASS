import type { DecodedAudioInfo } from '../../../lib/audio/processor';
import {
  DEFAULT_CROP_BOX,
  DEFAULT_TRANSFORM,
  clampCropBox,
  createDefaultTextLayer,
  type NormalizedRect,
  type TextLayer,
  type VisualTransform,
} from '../../../lib/image/compositor';
import type { VisualSource } from '../../../lib/image/processor';
import { MAX_ANIMATION_SECONDS } from '../../../lib/validate';

export type LayoutMode = 'drawer' | 'modal';
export type EditorTool = 'crop' | 'text' | 'audio' | 'pack';
export type CropAspectMode = 'free' | '1:1';
export type BusyState = 'idle' | 'processing' | 'uploading' | 'sent';

export type StoreTopic =
  | 'layout'
  | 'tool'
  | 'visual'
  | 'canvas'
  | 'text'
  | 'timeline'
  | 'playback'
  | 'audio'
  | 'footer'
  | 'history'
  | 'error';

export interface HistorySnapshot {
  transform: VisualTransform;
  textLayers: TextLayer[];
  animStart: number;
  animEnd: number;
  audioStart: number;
  audioEnd: number;
}

function cloneSnapshot(s: HistorySnapshot): HistorySnapshot {
  return {
    transform: {
      ...s.transform,
      cropBox: { ...s.transform.cropBox },
    },
    textLayers: s.textLayers.map((l) => ({ ...l })),
    animStart: s.animStart,
    animEnd: s.animEnd,
    audioStart: s.audioStart,
    audioEnd: s.audioEnd,
  };
}

const MAX_HISTORY = 30;

export class EditorStore {
  layoutMode: LayoutMode = 'drawer';
  activeTool: EditorTool = 'crop';

  // Visual state
  visual: VisualSource | null = null;
  filmstripThumbs: string[] = [];
  transform: VisualTransform = {
    ...DEFAULT_TRANSFORM,
    cropBox: { ...DEFAULT_CROP_BOX },
  };

  // Interactive crop-box mode
  cropModeActive = false;
  cropAspect: CropAspectMode = 'free';
  draftCropBox: NormalizedRect = { ...DEFAULT_CROP_BOX };

  // Multi-layer text state
  textLayers: TextLayer[] = [];
  selectedTextId: string | null = null;

  // Timeline trim state (video & audio are always 100% independent)
  animStart = 0;
  animEnd = MAX_ANIMATION_SECONDS;
  audio: DecodedAudioInfo | null = null;
  audioStart = 0;
  audioEnd = 0;
  useVideoAudio = false;
  audioSourceKind: 'none' | 'video' | 'file' | 'mic' = 'none';

  // Playback & scrubber state (in preview timeline seconds, 0..previewDuration)
  playheadSec = 0;
  isPlaying = false;

  // Metadata
  packName = '';
  author = '';
  emojis = '';

  // Status
  errorMsg = '';
  busyState: BusyState = 'idle';
  lastBuiltSticker: Blob | null = null;
  isRecording = false;
  recSeconds = 0;

  // Undo / Redo stacks
  private undoStack: HistorySnapshot[] = [];
  private redoStack: HistorySnapshot[] = [];

  private listeners = new Set<(topics: Set<StoreTopic>) => void>();

  subscribe(fn: (topics: Set<StoreTopic>) => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  emit(...topics: StoreTopic[]): void {
    const set = new Set<StoreTopic>(topics);
    for (const fn of this.listeners) {
      fn(set);
    }
  }

  get canUndo(): boolean {
    return this.undoStack.length > 0;
  }

  get canRedo(): boolean {
    return this.redoStack.length > 0;
  }

  captureSnapshot(): HistorySnapshot {
    return cloneSnapshot({
      transform: this.transform,
      textLayers: this.textLayers,
      animStart: this.animStart,
      animEnd: this.animEnd,
      audioStart: this.audioStart,
      audioEnd: this.audioEnd,
    });
  }

  pushHistory(snapshot?: HistorySnapshot): void {
    this.undoStack.push(cloneSnapshot(snapshot ?? this.captureSnapshot()));
    if (this.undoStack.length > MAX_HISTORY) {
      this.undoStack.shift();
    }
    this.redoStack = [];
    this.emit('history');
  }

  undo(): boolean {
    const prev = this.undoStack.pop();
    if (!prev) return false;
    this.redoStack.push(this.captureSnapshot());
    this.applySnapshot(prev);
    return true;
  }

  redo(): boolean {
    const next = this.redoStack.pop();
    if (!next) return false;
    this.undoStack.push(this.captureSnapshot());
    this.applySnapshot(next);
    return true;
  }

  private applySnapshot(snap: HistorySnapshot): void {
    this.transform = {
      ...snap.transform,
      cropBox: { ...snap.transform.cropBox },
    };
    this.textLayers = snap.textLayers.map((l) => ({ ...l }));
    if (
      this.selectedTextId &&
      !this.textLayers.some((l) => l.id === this.selectedTextId)
    ) {
      this.selectedTextId = this.textLayers[this.textLayers.length - 1]?.id ?? null;
    }
    this.animStart = snap.animStart;
    this.animEnd = snap.animEnd;
    this.audioStart = snap.audioStart;
    this.audioEnd = snap.audioEnd;
    this.cropModeActive = false;
    this.lastBuiltSticker = null;
    this.emit('canvas', 'text', 'timeline', 'footer', 'history');
  }

  clearHistory(): void {
    this.undoStack = [];
    this.redoStack = [];
    this.emit('history');
  }

  setLayoutMode(mode: LayoutMode): void {
    if (this.layoutMode === mode) return;
    this.layoutMode = mode;
    this.emit('layout');
  }

  setActiveTool(tool: EditorTool): void {
    if (this.activeTool === tool && !this.cropModeActive) return;
    if (tool !== 'crop' && this.cropModeActive) {
      this.cropModeActive = false;
    }
    this.activeTool = tool;
    this.emit('tool', 'canvas');
  }

  enterCropMode(): void {
    if (!this.visual) return;
    this.activeTool = 'crop';
    this.cropModeActive = true;
    this.draftCropBox = { ...this.transform.cropBox };
    this.selectedTextId = null;
    this.emit('tool', 'canvas');
  }

  applyCropMode(): void {
    if (!this.cropModeActive) return;
    this.pushHistory();
    this.transform = {
      ...this.transform,
      cropBox: clampCropBox(this.draftCropBox),
      cx: 0.5,
      cy: 0.5,
      zoom: 1,
    };
    this.cropModeActive = false;
    this.lastBuiltSticker = null;
    this.emit('tool', 'canvas', 'footer');
  }

  cancelCropMode(): void {
    if (!this.cropModeActive) return;
    this.cropModeActive = false;
    this.emit('tool', 'canvas');
  }

  updateTransform(
    patch: Partial<VisualTransform>,
    recordHistory = false,
  ): void {
    if (recordHistory) this.pushHistory();
    this.transform = {
      ...this.transform,
      ...patch,
      cropBox: patch.cropBox
        ? clampCropBox(patch.cropBox)
        : { ...this.transform.cropBox },
    };
    this.lastBuiltSticker = null;
    this.emit('canvas', 'tool', 'footer');
  }

  resetTransform(): void {
    this.pushHistory();
    this.transform = {
      ...DEFAULT_TRANSFORM,
      cropBox: { ...DEFAULT_CROP_BOX },
    };
    this.draftCropBox = { ...DEFAULT_CROP_BOX };
    this.lastBuiltSticker = null;
    this.emit('canvas', 'tool', 'footer');
  }

  getSelectedTextLayer(): TextLayer | null {
    if (!this.selectedTextId) return null;
    return this.textLayers.find((l) => l.id === this.selectedTextId) ?? null;
  }

  addTextLayer(initialText = 'TEKS STIKER'): TextLayer {
    this.pushHistory();
    const layer = createDefaultTextLayer(initialText, this.textLayers.length);
    this.textLayers.push(layer);
    this.selectedTextId = layer.id;
    this.activeTool = 'text';
    this.cropModeActive = false;
    this.lastBuiltSticker = null;
    this.emit('text', 'tool', 'canvas', 'footer');
    return layer;
  }

  selectTextLayer(id: string | null): void {
    if (this.selectedTextId === id) return;
    this.selectedTextId = id;
    if (id && this.activeTool !== 'text') {
      this.activeTool = 'text';
      this.cropModeActive = false;
      this.emit('text', 'tool', 'canvas');
    } else {
      this.emit('text', 'canvas');
    }
  }

  updateTextLayer(
    id: string,
    patch: Partial<TextLayer>,
    recordHistory = false,
  ): void {
    const idx = this.textLayers.findIndex((l) => l.id === id);
    if (idx === -1) return;
    if (recordHistory) this.pushHistory();
    this.textLayers[idx] = { ...this.textLayers[idx]!, ...patch };
    this.lastBuiltSticker = null;
    this.emit('text', 'canvas', 'footer');
  }

  deleteTextLayer(id: string): void {
    const idx = this.textLayers.findIndex((l) => l.id === id);
    if (idx === -1) return;
    this.pushHistory();
    this.textLayers.splice(idx, 1);
    if (this.selectedTextId === id) {
      this.selectedTextId = this.textLayers[this.textLayers.length - 1]?.id ?? null;
    }
    this.lastBuiltSticker = null;
    this.emit('text', 'canvas', 'footer');
  }

  /**
   * Computes total preview duration in seconds:
   * - If audio exists, preview plays for the full trimmed audio duration (while visual loops if shorter).
   * - If only animated visual exists, preview plays for the trimmed visual duration.
   */
  getPreviewDurationSec(): number {
    const animDur = this.hasAnimatedVisual()
      ? Math.max(0.3, this.animEnd - this.animStart)
      : 0;
    const audioDur = this.audio
      ? Math.max(0.2, this.audioEnd - this.audioStart)
      : 0;
    return Math.max(animDur, audioDur, 0.1);
  }

  hasAnimatedVisual(): boolean {
    return Boolean(
      this.visual &&
        (this.visual.kind === 'video' || this.visual.kind === 'animated-image') &&
        this.visual.durationSec > 0.3,
    );
  }

  setAnimTrim(startSec: number, endSec: number): void {
    if (!this.visual) return;
    const maxDur = Math.max(0.5, this.visual.durationSec);
    const s = Math.max(0, Math.min(startSec, maxDur - 0.3));
    let e = Math.max(s + 0.3, Math.min(endSec, maxDur));
    if (e - s > MAX_ANIMATION_SECONDS) {
      e = Math.min(maxDur, s + MAX_ANIMATION_SECONDS);
    }
    this.animStart = Number(s.toFixed(2));
    this.animEnd = Number(e.toFixed(2));

    this.lastBuiltSticker = null;
    this.emit('timeline', 'canvas', 'footer');
  }

  setAudioTrim(startSec: number, endSec: number): void {
    if (!this.audio) return;
    const maxDur = Math.max(0.2, this.audio.durationSec);
    const s = Math.max(0, Math.min(startSec, maxDur - 0.2));
    const e = Math.max(s + 0.2, Math.min(endSec, maxDur));
    this.audioStart = Number(s.toFixed(2));
    this.audioEnd = Number(e.toFixed(2));

    this.emit('timeline', 'footer');
  }

  /** One-shot copy of current video trim range into audio trim without locking future edits. */
  syncAudioTrimToVideoOnce(): void {
    if (!this.audio || !this.hasAnimatedVisual()) return;
    this.pushHistory();
    const aMax = Math.max(0.2, this.audio.durationSec);
    const s = Math.max(0, Math.min(this.animStart, aMax - 0.2));
    const e = Math.max(s + 0.2, Math.min(this.animEnd, aMax));
    this.audioStart = Number(s.toFixed(2));
    this.audioEnd = Number(e.toFixed(2));
    this.emit('timeline', 'footer');
  }

  /** One-shot reset of audio trim to the full audio duration. */
  resetAudioTrimFull(): void {
    if (!this.audio) return;
    this.pushHistory();
    this.audioStart = 0;
    this.audioEnd = Number(Math.max(0.2, this.audio.durationSec).toFixed(2));
    this.emit('timeline', 'footer');
  }
}
