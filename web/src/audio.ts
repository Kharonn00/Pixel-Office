export class OfficeAudio {
  private ctx: AudioContext | null = null;
  private muted = false;
  private unlocked = false;

  constructor() {
    if (typeof window !== "undefined") {
      const unlock = () => {
        this.unlocked = true;
        const ctx = this.ensureUnlockedContext();
        if (ctx && ctx.state === "suspended") {
          void ctx.resume();
        }
        window.removeEventListener("pointerdown", unlock);
        window.removeEventListener("keydown", unlock);
      };
      window.addEventListener("pointerdown", unlock, { passive: true });
      window.addEventListener("keydown", unlock, { passive: true });
    }
  }

  isMuted(): boolean {
    return this.muted;
  }

  setMuted(muted: boolean): void {
    this.muted = muted;
    if (!this.ctx) return;
    if (muted && this.ctx.state === "running") {
      void this.ctx.suspend();
    } else if (!muted && this.unlocked && this.ctx.state === "suspended") {
      void this.ctx.resume();
    }
  }

  /** Create the context only in response to a user gesture. */
  private ensureUnlockedContext(): AudioContext | null {
    if (typeof window === "undefined") return null;
    if (!this.ctx) {
      const Ctor = window.AudioContext;
      if (!Ctor) return null;
      this.ctx = new Ctor();
    }
    return this.ctx;
  }

  private canPlay(): AudioContext | null {
    if (this.muted || !this.unlocked) return null;
    const ctx = this.ensureUnlockedContext();
    if (!ctx) return null;
    if (ctx.state !== "running") {
      // Do NOT schedule nodes on a suspended context: they would all fire as
      // a single burst on the first user gesture.
      return null;
    }
    return ctx;
  }

  private playTone(
    freq: number,
    durationSec: number,
    delaySec = 0,
    type: OscillatorType = "triangle"
  ): void {
    const ctx = this.canPlay();
    if (!ctx) return;
    const now = ctx.currentTime + delaySec;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, now);
    gain.gain.setValueAtTime(0.04, now);
    gain.gain.exponentialRampToValueAtTime(0.001, now + durationSec);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.onended = () => {
      osc.disconnect();
      gain.disconnect();
    };
    osc.start(now);
    osc.stop(now + durationSec);
  }

  playWalkIn(): void {
    this.playTone(523.25, 0.08, 0);
    this.playTone(659.25, 0.1, 0.07);
  }

  playLoopWarning(): void {
    this.playTone(330, 0.1, 0, "square");
    this.playTone(261.63, 0.14, 0.11, "square");
  }

  playCelebrate(): void {
    this.playTone(523.25, 0.08, 0);
    this.playTone(659.25, 0.08, 0.07);
    this.playTone(783.99, 0.14, 0.14);
  }

  playWhisper(): void {
    this.playTone(783.99, 0.06, 0, "sine");
  }

  close(): void {
    if (this.ctx && this.ctx.state !== "closed") {
      void this.ctx.close();
    }
    this.ctx = null;
  }
}
