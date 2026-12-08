import type { StageCanvasView } from './stage-canvas';
import type { EditorStore } from './store';

/**
 * Coordinates synchronized playback & frame-accurate scrubbing between
 * the visual stage (video / animated GIF / static image) and trimmed AudioBuffer.
 */
export class SyncPlaybackController {
  private audioCtx: AudioContext | null = null;
  private audioSrc: AudioBufferSourceNode | null = null;
  private rafId: number | null = null;
  private startedAtPerf = 0;
  private startOffsetSec = 0;

  constructor(
    private store: EditorStore,
    private stage: StageCanvasView,
  ) {}

  toggle(): void {
    if (this.store.isPlaying) {
      this.pause();
    } else {
      this.play();
    }
  }

  play(): void {
    const totalDur = this.store.getPreviewDurationSec();
    if (!this.store.visual && !this.store.audio) return;

    this.stopAudioOnly();

    const startOffset =
      this.store.playheadSec >= totalDur - 0.05 ? 0 : this.store.playheadSec;
    this.startOffsetSec = startOffset;
    this.startedAtPerf = performance.now();
    this.store.isPlaying = true;
    this.store.playheadSec = startOffset;

    // Start trimmed audio if available and playhead is within audio range
    if (this.store.audio) {
      const audioDur = Math.max(0.1, this.store.audioEnd - this.store.audioStart);
      if (startOffset < audioDur - 0.03) {
        try {
          const ctx = new AudioContext();
          const src = ctx.createBufferSource();
          src.buffer = this.store.audio.buffer;
          src.connect(ctx.destination);
          const remaining = Math.max(0.05, audioDur - startOffset);
          src.start(0, this.store.audioStart + startOffset, remaining);
          this.audioCtx = ctx;
          this.audioSrc = src;
        } catch {
          // Ignore AudioContext startup restrictions if any
        }
      }
    }

    // Start video playback smoothly from synced offset
    const vid = this.stage.getVideoElement();
    if (vid && this.store.visual?.kind === 'video') {
      const animDur = Math.max(0.1, this.store.animEnd - this.store.animStart);
      const vTime = this.store.animStart + (startOffset % animDur);
      vid.currentTime = vTime;
      void vid.play().catch(() => {});
    }

    this.store.emit('playback');
    this.tick();
  }

  pause(): void {
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    this.stopAudioOnly();
    const vid = this.stage.getVideoElement();
    if (vid && !vid.paused) {
      vid.pause();
    }
    if (this.store.isPlaying) {
      this.store.isPlaying = false;
      this.store.emit('playback');
    }
  }

  stopAndReset(): void {
    this.pause();
    this.store.playheadSec = 0;
    if (this.store.hasAnimatedVisual()) {
      this.stage.seekVisualTo(this.store.animStart);
    }
    this.store.emit('playback');
  }

  scrubPreview(previewSec: number): void {
    if (this.store.isPlaying) {
      this.pause();
    }
    const totalDur = this.store.getPreviewDurationSec();
    const clamped = Math.max(0, Math.min(totalDur, previewSec));
    this.store.playheadSec = clamped;

    if (this.store.hasAnimatedVisual()) {
      const animDur = Math.max(0.1, this.store.animEnd - this.store.animStart);
      this.stage.seekVisualTo(this.store.animStart + (clamped % animDur));
    }
    this.store.emit('playback');
  }

  scrubVisualSourceTime(sourceSec: number): void {
    if (this.store.isPlaying) {
      this.pause();
    }
    this.stage.seekVisualTo(sourceSec);
  }

  private tick = (): void => {
    if (!this.store.isPlaying) return;

    const totalDur = this.store.getPreviewDurationSec();
    const elapsed = (performance.now() - this.startedAtPerf) / 1000;
    const nextPos = this.startOffsetSec + elapsed;

    if (nextPos >= totalDur) {
      this.stopAndReset();
      return;
    }

    this.store.playheadSec = nextPos;

    // Keep video looped cleanly inside [animStart, animEnd]
    const vid = this.stage.getVideoElement();
    if (vid && this.store.visual?.kind === 'video') {
      const animDur = Math.max(0.1, this.store.animEnd - this.store.animStart);
      const expectedVideoTime = this.store.animStart + (nextPos % animDur);
      if (
        vid.currentTime >= this.store.animEnd - 0.03 ||
        vid.currentTime < this.store.animStart - 0.05 ||
        Math.abs(vid.currentTime - expectedVideoTime) > 0.25
      ) {
        vid.currentTime = expectedVideoTime;
      }
      if (vid.paused) {
        void vid.play().catch(() => {});
      }
    }

    this.stage.requestDraw();
    this.store.emit('playback');
    this.rafId = window.requestAnimationFrame(this.tick);
  };

  private stopAudioOnly(): void {
    try {
      this.audioSrc?.stop();
    } catch {
      // ignore
    }
    if (this.audioCtx) {
      void this.audioCtx.close();
    }
    this.audioSrc = null;
    this.audioCtx = null;
  }
}
