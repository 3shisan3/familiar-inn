import { AUDIO_MANIFEST } from './config.js';

export class SoundManager {
  constructor(initialMuted = false) {
    this.muted = Boolean(initialMuted);
    this.ctx = null;
    this.buffers = new Map();
    this.rawBuffers = new Map();
    this.htmlFallbacks = new Map();
    this.loaded = false;
  }

  async preload() {
    const entries = Object.entries(AUDIO_MANIFEST);
    const batchSize = 4;
    for (let i = 0; i < entries.length; i += batchSize) {
      const batch = entries.slice(i, i + batchSize);
      await Promise.all(
        batch.map(async ([key, url]) => {
          try {
            const res = await fetch(url);
            if (!res.ok) return;
            const arr = await res.arrayBuffer();
            this.rawBuffers.set(key, arr);
          } catch {
            // Prepare HTMLAudioElement fallback if fetch fails (e.g. restricted protocol).
            const audio = new Audio(url);
            audio.preload = 'auto';
            this.htmlFallbacks.set(key, audio);
          }
        }),
      );
    }
    this.loaded = true;
  }

  unlock() {
    if (this.muted) return;
    const AudioCtx = window.AudioContext || window.webkitAudioContext;
    if (!AudioCtx) return;
    if (!this.ctx) {
      try {
        this.ctx = new AudioCtx();
      } catch {
        return;
      }
    }
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
    this._decodePending();
  }

  _decodePending() {
    if (!this.ctx || this.rawBuffers.size === 0) return;
    for (const [key, arr] of this.rawBuffers.entries()) {
      if (this.buffers.has(key)) continue;
      // Copy buffer before decodeAudioData detaches it.
      const copy = arr.slice(0);
      this.ctx
        .decodeAudioData(copy)
        .then((decoded) => {
          this.buffers.set(key, decoded);
        })
        .catch(() => {
          const fallback = new Audio(AUDIO_MANIFEST[key]);
          fallback.preload = 'auto';
          this.htmlFallbacks.set(key, fallback);
        });
    }
    this.rawBuffers.clear();
  }

  setMuted(nextMuted) {
    this.muted = Boolean(nextMuted);
    if (!this.muted) {
      this.unlock();
    }
  }

  play(key, { volume = 0.72, rate = 1.0 } = {}) {
    if (this.muted) return;
    if (!this.ctx) {
      this.unlock();
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }

    const buf = this.buffers.get(key);
    if (this.ctx && buf) {
      try {
        const src = this.ctx.createBufferSource();
        const gain = this.ctx.createGain();
        src.buffer = buf;
        src.playbackRate.value = Math.max(0.6, Math.min(1.6, rate));
        gain.gain.value = Math.max(0, Math.min(1, volume));
        src.connect(gain);
        gain.connect(this.ctx.destination);
        src.start(0);
        return;
      } catch {
        // Fallback below.
      }
    }

    const fb = this.htmlFallbacks.get(key);
    if (fb) {
      try {
        const clone = fb.cloneNode(true);
        clone.volume = Math.max(0, Math.min(1, volume));
        clone.play().catch(() => {});
      } catch {
        // Ignore autoplay restrictions before user gesture.
      }
    }
  }
}
