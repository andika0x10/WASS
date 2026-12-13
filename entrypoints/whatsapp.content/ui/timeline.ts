import { MAX_ANIMATION_SECONDS, formatDuration } from '../../../lib/validate';
import { icons } from '../icons';
import type { SyncPlaybackController } from './playback-controller';
import type { EditorStore, HistorySnapshot } from './store';

export interface TimelineCallbacks {
  onUploadAudio: () => void;
  onToggleRecord: () => void;
  onUseVideoAudio: () => void;
}

type TrimDragState = {
  track: 'video' | 'audio';
  mode: 'left' | 'right' | 'slip';
  startClientX: number;
  trackWidth: number;
  origStart: number;
  origEnd: number;
  totalDur: number;
  snap: HistorySnapshot;
};

export class TimelineView {
  readonly el: HTMLDivElement;
  private playBtn!: HTMLButtonElement;
  private timeReadout!: HTMLSpanElement;
  private transportHintEl!: HTMLSpanElement;
  private tracksWrap!: HTMLDivElement;

  private videoTrackEl: HTMLDivElement | null = null;
  private videoRangeEl: HTMLDivElement | null = null;
  private videoMaskLeft: HTMLDivElement | null = null;
  private videoMaskRight: HTMLDivElement | null = null;
  private videoPlayheadEl: HTMLDivElement | null = null;
  private videoMetaEl: HTMLSpanElement | null = null;

  private audioTrackEl: HTMLDivElement | null = null;
  private audioRangeEl: HTMLDivElement | null = null;
  private audioMaskLeft: HTMLDivElement | null = null;
  private audioMaskRight: HTMLDivElement | null = null;
  private audioPlayheadEl: HTMLDivElement | null = null;
  private audioMetaEl: HTMLSpanElement | null = null;

  private drag: TrimDragState | null = null;

  constructor(
    private store: EditorStore,
    private playback: SyncPlaybackController,
    private cb: TimelineCallbacks,
  ) {
    this.el = document.createElement('div');
    this.el.className = 'ssm-timeline';

    const transport = this.buildTransportBar();
    this.tracksWrap = document.createElement('div');
    this.tracksWrap.className = 'ssm-timeline-tracks';

    this.el.append(transport, this.tracksWrap);

    this.store.subscribe((topics) => {
      if (topics.has('visual') || topics.has('audio')) {
        this.rebuildTracks();
      } else if (topics.has('timeline')) {
        this.syncTrimGeometry();
      }
      if (
        topics.has('playback') ||
        topics.has('timeline') ||
        topics.has('visual') ||
        topics.has('audio')
      ) {
        this.syncPlaybackUI();
      }
    });

    this.rebuildTracks();
    this.syncPlaybackUI();
  }

  private buildTransportBar(): HTMLDivElement {
    const bar = document.createElement('div');
    bar.className = 'ssm-transport-bar';

    const left = document.createElement('div');
    left.className = 'ssm-transport-left';

    this.playBtn = document.createElement('button');
    this.playBtn.type = 'button';
    this.playBtn.className = 'ssm-play-pill';
    this.playBtn.setAttribute('aria-label', 'Putar pratinjau');
    this.playBtn.onclick = () => this.playback.toggle();

    this.timeReadout = document.createElement('span');
    this.timeReadout.className = 'ssm-time-readout';
    this.timeReadout.textContent = '0.0d / 0.0d';

    left.append(this.playBtn, this.timeReadout);

    this.transportHintEl = document.createElement('span');
    this.transportHintEl.className = 'ssm-transport-hint';
    this.transportHintEl.textContent = 'Potongan video & suara independen';

    bar.append(left, this.transportHintEl);
    return bar;
  }

  private buildMiniRuler(totalDurSec: number): HTMLDivElement {
    const ruler = document.createElement('div');
    ruler.className = 'ssm-track-ruler';
    const mid = totalDurSec / 2;
    const marks = [0, mid, totalDurSec];
    for (const m of marks) {
      const sp = document.createElement('span');
      sp.textContent = `${m.toFixed(1)}d`;
      ruler.appendChild(sp);
    }
    return ruler;
  }

  private rebuildTracks(): void {
    this.tracksWrap.innerHTML = '';
    this.videoTrackEl = null;
    this.videoRangeEl = null;
    this.videoMaskLeft = null;
    this.videoMaskRight = null;
    this.videoPlayheadEl = null;
    this.videoMetaEl = null;
    this.audioTrackEl = null;
    this.audioRangeEl = null;
    this.audioMaskLeft = null;
    this.audioMaskRight = null;
    this.audioPlayheadEl = null;
    this.audioMetaEl = null;

    // Track 1: Visual (Video / GIF / Static)
    if (this.store.visual) {
      this.tracksWrap.appendChild(this.buildVisualTrackRow());
    }

    // Track 2: Audio (Waveform or quick add strip)
    this.tracksWrap.appendChild(this.buildAudioTrackRow());

    this.syncTrimGeometry();
  }

  private buildVisualTrackRow(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'ssm-track-card is-video';

    const head = document.createElement('div');
    head.className = 'ssm-track-head';
    const title = document.createElement('span');
    title.className = 'ssm-track-title';
    title.append(
      icons.film(12),
      document.createTextNode(
        this.store.hasAnimatedVisual() ? 'Klip Video / Animasi' : 'Visual',
      ),
    );
    const meta = document.createElement('span');
    meta.className = 'ssm-meta-text';
    this.videoMetaEl = meta;
    head.append(title, meta);

    const lane = document.createElement('div');
    lane.className = 'ssm-track-lane ssm-video-lane';
    this.videoTrackEl = lane;

    // Filmstrip thumbnails background
    const filmstrip = document.createElement('div');
    filmstrip.className = 'ssm-filmstrip-bg';
    const thumbs = this.store.filmstripThumbs;
    if (thumbs.length > 0) {
      for (const src of thumbs) {
        const img = document.createElement('img');
        img.src = src;
        img.alt = '';
        img.draggable = false;
        filmstrip.appendChild(img);
      }
    } else {
      const placeholder = document.createElement('div');
      placeholder.className = 'ssm-filmstrip-placeholder';
      placeholder.textContent = this.store.hasAnimatedVisual()
        ? 'Memuat pratinjau frame…'
        : 'Gambar statis';
      filmstrip.appendChild(placeholder);
    }
    lane.appendChild(filmstrip);

    if (this.store.hasAnimatedVisual()) {
      const maskL = document.createElement('div');
      maskL.className = 'ssm-trim-mask is-left';
      const maskR = document.createElement('div');
      maskR.className = 'ssm-trim-mask is-right';
      const range = this.buildTrimRangeBox('video');
      const playhead = document.createElement('div');
      playhead.className = 'ssm-playhead-line';

      this.videoMaskLeft = maskL;
      this.videoMaskRight = maskR;
      this.videoRangeEl = range;
      this.videoPlayheadEl = playhead;

      lane.append(maskL, maskR, range, playhead);

      // Click on lane to scrub
      lane.addEventListener('pointerdown', (e) => {
        if ((e.target as HTMLElement).closest('.ssm-trim-handle')) return;
        const rect = lane.getBoundingClientRect();
        const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
        const dur = Math.max(0.5, this.store.visual?.durationSec || 6);
        const clickedTime = ratio * dur;
        if (clickedTime >= this.store.animStart && clickedTime <= this.store.animEnd) {
          this.playback.scrubPreview(clickedTime - this.store.animStart);
        }
      });
    } else {
      const badge = document.createElement('span');
      badge.className = 'ssm-static-track-pill';
      badge.textContent = 'Gambar statis · 1:1';
      lane.appendChild(badge);
    }

    row.append(head, lane);
    if (this.store.hasAnimatedVisual() && this.store.visual) {
      row.appendChild(
        this.buildMiniRuler(Math.max(0.5, this.store.visual.durationSec)),
      );
    }
    return row;
  }

  private buildAudioTrackRow(): HTMLDivElement {
    const row = document.createElement('div');
    row.className = 'ssm-track-card is-audio';

    const head = document.createElement('div');
    head.className = 'ssm-track-head';
    const title = document.createElement('span');
    title.className = 'ssm-track-title';
    title.append(icons.volume(12), document.createTextNode('Klip Suara'));

    if (this.store.audio) {
      const srcBadge = document.createElement('span');
      srcBadge.className = 'ssm-track-source-badge';
      srcBadge.textContent =
        this.store.audioSourceKind === 'video'
          ? 'Dari video'
          : this.store.audioSourceKind === 'mic'
            ? 'Rekaman'
            : 'File audio';
      title.appendChild(srcBadge);
    }

    const meta = document.createElement('span');
    meta.className = 'ssm-meta-text';
    this.audioMetaEl = meta;
    head.append(title, meta);

    if (!this.store.audio) {
      const emptyLane = document.createElement('div');
      emptyLane.className = 'ssm-audio-empty-lane';

      const btnUp = document.createElement('button');
      btnUp.type = 'button';
      btnUp.className = 'ssm-chip-btn';
      btnUp.append(icons.upload(12), document.createTextNode('Unggah'));
      btnUp.onclick = () => this.cb.onUploadAudio();

      const btnRec = document.createElement('button');
      btnRec.type = 'button';
      btnRec.className = `ssm-chip-btn${this.store.isRecording ? ' ssm-btn-recording' : ''}`;
      btnRec.append(
        this.store.isRecording ? icons.square(11) : icons.mic(12),
        document.createTextNode(
          this.store.isRecording
            ? `Stop (${formatDuration(this.store.recSeconds)})`
            : 'Rekam',
        ),
      );
      btnRec.onclick = () => this.cb.onToggleRecord();

      emptyLane.append(btnUp, btnRec);

      if (this.store.visual?.kind === 'video' && this.store.visual.hasVideoAudio) {
        const btnVidAudio = document.createElement('button');
        btnVidAudio.type = 'button';
        btnVidAudio.className = 'ssm-chip-btn ssm-chip-primary';
        btnVidAudio.append(
          icons.music(12),
          document.createTextNode('Pakai suara video'),
        );
        btnVidAudio.onclick = () => this.cb.onUseVideoAudio();
        emptyLane.appendChild(btnVidAudio);
      }

      row.append(head, emptyLane);
      return row;
    }

    const lane = document.createElement('div');
    lane.className = 'ssm-track-lane ssm-audio-lane';
    this.audioTrackEl = lane;

    // Waveform bars
    const waveWrap = document.createElement('div');
    waveWrap.className = 'ssm-timeline-wave';
    for (const peak of this.store.audio.peaks) {
      const bar = document.createElement('div');
      bar.className = 'ssm-timeline-wave-bar';
      bar.style.height = `${Math.max(12, Math.round(peak * 92))}%`;
      waveWrap.appendChild(bar);
    }

    const maskL = document.createElement('div');
    maskL.className = 'ssm-trim-mask is-left';
    const maskR = document.createElement('div');
    maskR.className = 'ssm-trim-mask is-right';
    const range = this.buildTrimRangeBox('audio');
    const playhead = document.createElement('div');
    playhead.className = 'ssm-playhead-line';

    this.audioMaskLeft = maskL;
    this.audioMaskRight = maskR;
    this.audioRangeEl = range;
    this.audioPlayheadEl = playhead;

    lane.append(waveWrap, maskL, maskR, range, playhead);

    lane.addEventListener('pointerdown', (e) => {
      if ((e.target as HTMLElement).closest('.ssm-trim-handle')) return;
      if (!this.store.audio) return;
      const rect = lane.getBoundingClientRect();
      const ratio = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
      const clickedTime = ratio * this.store.audio.durationSec;
      if (clickedTime >= this.store.audioStart && clickedTime <= this.store.audioEnd) {
        this.playback.scrubPreview(clickedTime - this.store.audioStart);
      }
    });

    row.append(head, lane);

    // Mini ruler + optional one-shot quick actions (no locking!)
    const foot = document.createElement('div');
    foot.className = 'ssm-track-subbar';

    const ruler = this.buildMiniRuler(Math.max(0.2, this.store.audio.durationSec));
    const quickActions = document.createElement('div');
    quickActions.className = 'ssm-track-quick-actions';

    const fullBtn = document.createElement('button');
    fullBtn.type = 'button';
    fullBtn.className = 'ssm-mini-action';
    fullBtn.title = 'Pilih seluruh durasi suara (0 sampai akhir)';
    fullBtn.textContent = 'Penuh';
    fullBtn.onclick = () => this.store.resetAudioTrimFull();
    quickActions.appendChild(fullBtn);

    if (this.store.useVideoAudio && this.store.hasAnimatedVisual()) {
      const syncOnceBtn = document.createElement('button');
      syncOnceBtn.type = 'button';
      syncOnceBtn.className = 'ssm-mini-action';
      syncOnceBtn.title = 'Salin rentang waktu video sekali (tanpa mengunci)';
      syncOnceBtn.textContent = 'Samakan Video';
      syncOnceBtn.onclick = () => this.store.syncAudioTrimToVideoOnce();
      quickActions.appendChild(syncOnceBtn);
    }

    foot.append(ruler, quickActions);
    row.appendChild(foot);
    return row;
  }

  private buildTrimRangeBox(track: 'video' | 'audio'): HTMLDivElement {
    const box = document.createElement('div');
    box.className = `ssm-trim-box${track === 'audio' ? ' is-audio' : ''}`;

    const leftHandle = document.createElement('div');
    leftHandle.className = 'ssm-trim-handle is-left';
    leftHandle.title = 'Geser titik mulai';

    const slipBody = document.createElement('div');
    slipBody.className = 'ssm-trim-slip';
    slipBody.title = 'Geser jendela potongan';

    const rightHandle = document.createElement('div');
    rightHandle.className = 'ssm-trim-handle is-right';
    rightHandle.title = 'Geser titik akhir';

    const startDrag = (mode: 'left' | 'right' | 'slip', e: PointerEvent) => {
      e.stopPropagation();
      const lane = track === 'video' ? this.videoTrackEl : this.audioTrackEl;
      if (!lane) return;
      const totalDur =
        track === 'video'
          ? Math.max(0.5, this.store.visual?.durationSec || 6)
          : Math.max(0.2, this.store.audio?.durationSec || 1);
      const origStart = track === 'video' ? this.store.animStart : this.store.audioStart;
      const origEnd = track === 'video' ? this.store.animEnd : this.store.audioEnd;

      this.drag = {
        track,
        mode,
        startClientX: e.clientX,
        trackWidth: Math.max(1, lane.getBoundingClientRect().width),
        origStart,
        origEnd,
        totalDur,
        snap: this.store.captureSnapshot(),
      };

      const target = e.currentTarget as HTMLElement;
      try {
        target.setPointerCapture(e.pointerId);
      } catch {
        // ignore
      }

      const onMove = (ev: PointerEvent) => this.handleTrimPointerMove(ev);
      const onUp = () => {
        window.removeEventListener('pointermove', onMove);
        window.removeEventListener('pointerup', onUp);
        window.removeEventListener('pointercancel', onUp);
        if (this.drag) {
          this.store.pushHistory(this.drag.snap);
          this.drag = null;
        }
      };

      window.addEventListener('pointermove', onMove);
      window.addEventListener('pointerup', onUp);
      window.addEventListener('pointercancel', onUp);
    };

    leftHandle.addEventListener('pointerdown', (e) => startDrag('left', e));
    rightHandle.addEventListener('pointerdown', (e) => startDrag('right', e));
    slipBody.addEventListener('pointerdown', (e) => startDrag('slip', e));

    box.append(leftHandle, slipBody, rightHandle);
    return box;
  }

  private handleTrimPointerMove(e: PointerEvent): void {
    if (!this.drag) return;
    const dxPx = e.clientX - this.drag.startClientX;
    const dt = (dxPx / this.drag.trackWidth) * this.drag.totalDur;

    if (this.drag.track === 'video') {
      const minLen = 0.3;
      const maxLen = MAX_ANIMATION_SECONDS;
      let s = this.drag.origStart;
      let end = this.drag.origEnd;

      if (this.drag.mode === 'left') {
        s = Math.max(0, Math.min(end - minLen, this.drag.origStart + dt));
        if (end - s > maxLen) end = s + maxLen;
        this.playback.scrubVisualSourceTime(s);
      } else if (this.drag.mode === 'right') {
        end = Math.min(this.drag.totalDur, Math.max(s + minLen, this.drag.origEnd + dt));
        if (end - s > maxLen) s = end - maxLen;
        this.playback.scrubVisualSourceTime(end);
      } else {
        const span = this.drag.origEnd - this.drag.origStart;
        s = Math.max(0, Math.min(this.drag.totalDur - span, this.drag.origStart + dt));
        end = s + span;
        this.playback.scrubVisualSourceTime(s);
      }

      this.store.setAnimTrim(s, end);
    } else {
      const minLen = 0.2;
      let s = this.drag.origStart;
      let end = this.drag.origEnd;

      if (this.drag.mode === 'left') {
        s = Math.max(0, Math.min(end - minLen, this.drag.origStart + dt));
      } else if (this.drag.mode === 'right') {
        end = Math.min(this.drag.totalDur, Math.max(s + minLen, this.drag.origEnd + dt));
      } else {
        const span = this.drag.origEnd - this.drag.origStart;
        s = Math.max(0, Math.min(this.drag.totalDur - span, this.drag.origStart + dt));
        end = s + span;
      }

      this.store.setAudioTrim(s, end);
    }
  }

  private syncTrimGeometry(): void {
    if (this.store.hasAnimatedVisual() && this.store.visual) {
      const dur = Math.max(0.5, this.store.visual.durationSec);
      const startPct = (this.store.animStart / dur) * 100;
      const endPct = (this.store.animEnd / dur) * 100;
      const widthPct = Math.max(2, endPct - startPct);

      if (this.videoRangeEl) {
        this.videoRangeEl.style.left = `${startPct}%`;
        this.videoRangeEl.style.width = `${widthPct}%`;
      }
      if (this.videoMaskLeft) this.videoMaskLeft.style.width = `${startPct}%`;
      if (this.videoMaskRight) this.videoMaskRight.style.width = `${Math.max(0, 100 - endPct)}%`;
      if (this.videoMetaEl) {
        const len = Math.max(0, this.store.animEnd - this.store.animStart);
        this.videoMetaEl.textContent = `${this.store.animStart.toFixed(1)}d–${this.store.animEnd.toFixed(1)}d (${len.toFixed(1)}d / maks ${MAX_ANIMATION_SECONDS}d)`;
      }
    } else if (this.videoMetaEl) {
      this.videoMetaEl.textContent = 'Statis';
    }

    if (this.store.audio) {
      const dur = Math.max(0.2, this.store.audio.durationSec);
      const startPct = (this.store.audioStart / dur) * 100;
      const endPct = (this.store.audioEnd / dur) * 100;
      const widthPct = Math.max(2, endPct - startPct);

      if (this.audioRangeEl) {
        this.audioRangeEl.style.left = `${startPct}%`;
        this.audioRangeEl.style.width = `${widthPct}%`;
      }
      if (this.audioMaskLeft) this.audioMaskLeft.style.width = `${startPct}%`;
      if (this.audioMaskRight) this.audioMaskRight.style.width = `${Math.max(0, 100 - endPct)}%`;
      if (this.audioMetaEl) {
        const len = Math.max(0, this.store.audioEnd - this.store.audioStart);
        this.audioMetaEl.textContent = `${this.store.audioStart.toFixed(1)}d–${this.store.audioEnd.toFixed(1)}d (${len.toFixed(1)}d / ${dur.toFixed(1)}d)`;
      }
    } else if (this.audioMetaEl) {
      this.audioMetaEl.textContent = 'Belum ada suara';
    }
  }

  private syncPlaybackUI(): void {
    const canPlay = Boolean(this.store.audio || this.store.hasAnimatedVisual());
    this.playBtn.disabled = !canPlay;
    this.playBtn.innerHTML = '';
    this.playBtn.appendChild(
      this.store.isPlaying ? icons.pause(13) : icons.play(13),
    );

    const total = this.store.getPreviewDurationSec();
    this.timeReadout.textContent = canPlay
      ? `${this.store.playheadSec.toFixed(1)}d / ${total.toFixed(1)}d`
      : '0.0d / 0.0d';

    if (this.store.hasAnimatedVisual() && this.store.audio) {
      this.transportHintEl.textContent = 'Video & suara bebas diatur terpisah';
      this.transportHintEl.style.display = '';
    } else {
      this.transportHintEl.style.display = 'none';
    }

    // Move playhead needles smoothly
    if (this.videoPlayheadEl && this.store.hasAnimatedVisual() && this.store.visual) {
      const dur = Math.max(0.5, this.store.visual.durationSec);
      const animDur = Math.max(0.1, this.store.animEnd - this.store.animStart);
      const posSec = this.store.animStart + (this.store.playheadSec % animDur);
      this.videoPlayheadEl.style.left = `${(posSec / dur) * 100}%`;
    }

    if (this.audioPlayheadEl && this.store.audio) {
      const dur = Math.max(0.2, this.store.audio.durationSec);
      const audioDur = Math.max(0.1, this.store.audioEnd - this.store.audioStart);
      const posSec =
        this.store.audioStart + Math.min(audioDur, this.store.playheadSec);
      this.audioPlayheadEl.style.left = `${(posSec / dur) * 100}%`;
    }
  }
}
