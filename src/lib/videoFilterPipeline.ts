import type { BeautyLevels, VideoFilterPreset } from '../components/VideoFilterOverlay';

export interface VideoFilterState {
  cssFilter: string;
  preset?: VideoFilterPreset;
  levels: BeautyLevels;
  mirror: boolean;
}

/**
 * Real-time Canvas video processing pipeline.
 * Renders the raw camera stream through CSS filters, studio beauty glows, and
 * AR overlay badges onto an offscreen canvas and exposes captureStream(24) so
 * WebRTC peers receive the exact filtered video effect sent by the caller.
 */
export class VideoFilterPipeline {
  private canvas: HTMLCanvasElement;
  private ctx: CanvasRenderingContext2D | null;
  private sourceVideo: HTMLVideoElement;
  private outputStream: MediaStream | null = null;
  private rafId: number | null = null;
  private running = false;
  private getState: () => VideoFilterState;

  constructor(getState: () => VideoFilterState) {
    this.getState = getState;
    this.canvas = document.createElement('canvas');
    this.canvas.width = 1280;
    this.canvas.height = 720;
    this.ctx = this.canvas.getContext('2d', { alpha: false });
    if (this.ctx) {
      this.ctx.imageSmoothingEnabled = true;
      this.ctx.imageSmoothingQuality = 'high';
    }
    this.sourceVideo = document.createElement('video');
    this.sourceVideo.muted = true;
    this.sourceVideo.playsInline = true;
    this.sourceVideo.autoplay = true;
  }

  start(rawVideoTrack: MediaStreamTrack): MediaStreamTrack | null {
    this.stop();
    if (!this.ctx || typeof this.canvas.captureStream !== 'function') {
      return null;
    }

    const inputStream = new MediaStream([rawVideoTrack]);
    this.sourceVideo.srcObject = inputStream;
    void this.sourceVideo.play().catch(() => {});

    const settings = rawVideoTrack.getSettings?.() || {};
    const targetW = Math.min(1280, Math.max(320, Number(settings.width) || 1280));
    const targetH = Math.min(720, Math.max(240, Number(settings.height) || 720));
    this.canvas.width = targetW;
    this.canvas.height = targetH;

    this.outputStream = this.canvas.captureStream(30);
    const outTrack = this.outputStream.getVideoTracks()[0] || null;
    if (outTrack) {
      try {
        if ('contentHint' in outTrack) outTrack.contentHint = 'motion';
      } catch {
        // ignore unsupported hint
      }
    }
    this.running = true;

    const renderFrame = () => {
      if (!this.running || !this.ctx) return;
      this.drawFrame(this.ctx, this.canvas.width, this.canvas.height);
      this.rafId = window.requestAnimationFrame(renderFrame);
    };
    this.rafId = window.requestAnimationFrame(renderFrame);

    return outTrack;
  }

  private drawFrame(ctx: CanvasRenderingContext2D, w: number, h: number) {
    const state = this.getState();

    // Adapt canvas dimensions once video metadata arrives while preserving aspect ratio up to 720p HD
    if (this.sourceVideo.videoWidth > 0 && this.sourceVideo.videoHeight > 0) {
      const srcW = this.sourceVideo.videoWidth;
      const srcH = this.sourceVideo.videoHeight;
      const maxEdge = 1280;
      const scaleDown = Math.min(1, maxEdge / Math.max(srcW, srcH));
      const vw = Math.round((srcW * scaleDown) / 2) * 2;
      const vh = Math.round((srcH * scaleDown) / 2) * 2;
      if (Math.abs(vw - w) > 8 || Math.abs(vh - h) > 8) {
        this.canvas.width = vw;
        this.canvas.height = vh;
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        w = vw;
        h = vh;
      }
    }

    ctx.save();
    ctx.fillStyle = '#080C0B';
    ctx.fillRect(0, 0, w, h);

    if (this.sourceVideo.readyState >= 2) {
      if (state.mirror) {
        ctx.translate(w, 0);
        ctx.scale(-1, 1);
      }
      ctx.filter = state.cssFilter && state.cssFilter !== 'none' ? state.cssFilter : 'none';
      ctx.drawImage(this.sourceVideo, 0, 0, w, h);
    }
    ctx.restore();

    ctx.save();
    ctx.filter = 'none';

    // Studio Ring Light radial glow
    const lightOpacity = Math.min(0.55, (state.levels.ringLight / 100) * 0.45);
    if (lightOpacity > 0.01) {
      const grad = ctx.createRadialGradient(
        w * 0.5,
        h * 0.42,
        Math.min(w, h) * 0.14,
        w * 0.5,
        h * 0.42,
        Math.max(w, h) * 0.65,
      );
      grad.addColorStop(0, `rgba(255,252,244,${(lightOpacity * 0.35).toFixed(2)})`);
      grad.addColorStop(0.55, `rgba(255,244,228,${(lightOpacity * 0.14).toFixed(2)})`);
      grad.addColorStop(1, `rgba(255,255,255,${(lightOpacity * 0.55).toFixed(2)})`);
      ctx.fillStyle = grad;
      ctx.fillRect(0, 0, w, h);
    }

    // Fair / complexion lift
    const fairOpacity = Math.min(0.18, (state.levels.fairGlow / 100) * 0.14);
    if (fairOpacity > 0.01) {
      const fairGrad = ctx.createRadialGradient(w * 0.5, h * 0.38, 10, w * 0.5, h * 0.38, Math.max(w, h) * 0.55);
      fairGrad.addColorStop(0, `rgba(255,240,235,${fairOpacity.toFixed(2)})`);
      fairGrad.addColorStop(1, 'rgba(255,240,235,0)');
      ctx.fillStyle = fairGrad;
      ctx.fillRect(0, 0, w, h);
    }

    // Mood & AR overlays baked directly into the outgoing WebRTC frame
    const kind = state.preset?.overlayKind;
    const scale = Math.min(w, h) / 480;
    const pulse = Math.sin(performance.now() / 420) * 6 * scale;

    if (kind === 'golden') {
      const g = ctx.createLinearGradient(0, h, w, 0);
      g.addColorStop(0, 'rgba(249,115,22,0.22)');
      g.addColorStop(0.5, 'rgba(252,211,77,0.10)');
      g.addColorStop(1, 'rgba(251,113,133,0.18)');
      ctx.fillStyle = g;
      ctx.fillRect(0, 0, w, h);
    } else if (kind === 'neon') {
      ctx.strokeStyle = 'rgba(0,229,255,0.65)';
      ctx.lineWidth = Math.max(6, 16 * scale);
      ctx.strokeRect(0, 0, w, h);
      ctx.strokeStyle = 'rgba(255,0,170,0.42)';
      ctx.lineWidth = Math.max(3, 8 * scale);
      ctx.strokeRect(10 * scale, 10 * scale, w - 20 * scale, h - 20 * scale);
    } else if (kind) {
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      if (kind === 'puppy') {
        ctx.font = `${Math.round(78 * scale)}px serif`;
        ctx.fillText('🐶', w * 0.34, h * 0.18 + pulse * 0.4);
        ctx.fillText('🐾', w * 0.66, h * 0.18 - pulse * 0.4);
        ctx.font = `${Math.round(52 * scale)}px serif`;
        ctx.fillText('👃', w * 0.5, h * 0.68);
      } else if (kind === 'shades') {
        ctx.font = `${Math.round(135 * scale)}px serif`;
        ctx.fillText('🕶️', w * 0.5, h * 0.44);
      } else if (kind === 'crown') {
        ctx.font = `${Math.round(96 * scale)}px serif`;
        ctx.fillText('👑', w * 0.5, h * 0.16 + pulse * 0.5);
        ctx.font = `${Math.round(32 * scale)}px serif`;
        ctx.fillText('✨', w * 0.34, h * 0.2);
        ctx.fillText('✨', w * 0.66, h * 0.2);
      } else if (kind === 'hearts') {
        ctx.font = `${Math.round(42 * scale)}px serif`;
        ['💗', '💕', '❤️', '💖', '💗'].forEach((emoji, idx) => {
          const x = w * (0.26 + idx * 0.12);
          const y = h * 0.14 + (idx % 2 === 0 ? pulse * 0.6 : -pulse * 0.6);
          ctx.fillText(emoji, x, y);
        });
      } else if (kind === 'butterfly') {
        ctx.font = `${Math.round(54 * scale)}px serif`;
        ctx.fillText('🦋', w * 0.16, h * 0.24 + pulse * 0.6);
        ctx.fillText('🦋', w * 0.84, h * 0.3 - pulse * 0.6);
        ctx.font = `${Math.round(28 * scale)}px serif`;
        ctx.fillText('✨', w * 0.2, h * 0.36);
        ctx.fillText('💫', w * 0.8, h * 0.42);
      } else if (kind === 'sparkle') {
        ctx.font = `${Math.round(78 * scale)}px serif`;
        ctx.fillText('😇', w * 0.5, h * 0.15 + pulse * 0.5);
        ctx.font = `${Math.round(42 * scale)}px serif`;
        ctx.fillText('✨', w * 0.16, h * 0.48);
        ctx.fillText('🌟', w * 0.84, h * 0.48);
      }
    }

    ctx.restore();
  }

  stop() {
    this.running = false;
    if (this.rafId !== null) {
      window.cancelAnimationFrame(this.rafId);
      this.rafId = null;
    }
    if (this.outputStream) {
      this.outputStream.getTracks().forEach((t) => {
        try {
          t.enabled = false;
          t.stop();
        } catch {
          // ignore
        }
      });
      this.outputStream = null;
    }
    this.sourceVideo.srcObject = null;
  }
}
