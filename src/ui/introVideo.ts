// Fullscreen cinematic intro video overlay for multiplayer match start.
// Smooth fade-to-black -> smooth brightness fade-in with audio locked ON.
// Unskippable and unmutable until the video finishes playing completely.

export class IntroVideoOverlay {
  private readonly backdrop: HTMLDivElement;
  private readonly video: HTMLVideoElement;
  private readonly unmutePrompt: HTMLDivElement;
  public active = false;
  private primed = false;
  private autoplayBlocked = false;
  private onComplete: (() => void) | null = null;
  private revealTimer: ReturnType<typeof setTimeout> | null = null;
  private fadeTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(parent: HTMLElement, src = '/mp-intro.mp4') {
    this.backdrop = document.createElement('div');
    this.backdrop.className = 'intro-video-backdrop hidden';
    this.backdrop.innerHTML = `
      <div class="intro-video-stage">
        <video class="intro-video-el" playsinline preload="none" disablepictureinpicture controlslist="nodownload noplaybackrate nofullscreen"></video>
      </div>
      <div class="intro-unmute-prompt hidden">🔊 Нажмите на экран, чтобы включить звук</div>
    `;
    parent.appendChild(this.backdrop);

    this.video = this.backdrop.querySelector('.intro-video-el') as HTMLVideoElement;
    this.video.src = src;
    this.unmutePrompt = this.backdrop.querySelector('.intro-unmute-prompt') as HTMLDivElement;

    this.backdrop.addEventListener('contextmenu', (e) => {
      e.preventDefault();
    });

    // If a browser strictly blocked unmuted autoplay, any click unlocks sound and locks it ON
    this.backdrop.addEventListener('click', () => {
      if (!this.active || !this.autoplayBlocked) return;
      this.autoplayBlocked = false;
      this.unmutePrompt.classList.add('hidden');
      this.video.muted = false;
      this.video.volume = 1;
      void this.video.play().catch(() => {});
    });

    // Prevent muting or lowering volume while the video is active
    this.video.addEventListener('volumechange', () => {
      if (this.active && !this.autoplayBlocked && (this.video.muted || this.video.volume < 0.99)) {
        this.video.muted = false;
        this.video.volume = 1;
      }
    });

    // Prevent pausing before the video finishes naturally
    this.video.addEventListener('pause', () => {
      if (this.active && !this.video.ended) {
        void this.video.play().catch(() => {});
      }
    });

    this.video.addEventListener('ended', () => {
      this.finish();
    });

    this.video.addEventListener('error', () => {
      if (this.active) this.finish();
    });
  }

  /**
   * Call during user gestures in the Lobby to unlock media playback
   * for unmuted playback when MATCH_START arrives from the server.
   */
  public prime(): void {
    if (this.primed || this.active) return;
    this.primed = true;
    try {
      this.video.load();
      this.video.muted = true;
      const p = this.video.play();
      if (p && typeof p.then === 'function') {
        p.then(() => {
          if (!this.active) {
            this.video.pause();
            this.video.currentTime = 0;
            this.video.muted = false;
          }
        }).catch(() => {
          if (!this.active) {
            this.video.muted = false;
          }
        });
      }
    } catch {
      // Ignore preload errors in restricted environments
    }
  }

  public play(onBlack: () => void, onComplete: () => void): void {
    this.clearTimers();
    this.onComplete = onComplete;
    this.active = true;
    this.autoplayBlocked = false;
    this.unmutePrompt.classList.add('hidden');

    // Stage 1: quickly & smoothly fade the current screen (Lobby) into solid pure black
    this.backdrop.classList.remove('hidden', 'visible', 'revealed', 'fading');
    void this.backdrop.offsetWidth; // trigger reflow for smooth transition
    this.backdrop.classList.add('visible');

    // Stage 2: once screen is 100% solid pure black (~360ms), swap to Game behind the curtain,
    // start video with sound locked ON, and smoothly fade video brightness in
    this.revealTimer = setTimeout(() => {
      this.revealTimer = null;
      if (!this.active) return;

      onBlack();

      try {
        this.video.currentTime = 0;
      } catch {
        // Metadata may not be loaded yet
      }
      this.video.muted = false;
      this.video.volume = 1;

      const attempt = this.video.play();
      if (attempt && typeof attempt.catch === 'function') {
        attempt.catch(() => {
          if (!this.active) return;
          // Autoplay policy blocked unmuted playback — play muted and prompt user click to unlock audio
          this.autoplayBlocked = true;
          this.video.muted = true;
          this.unmutePrompt.classList.remove('hidden');
          const mutedAttempt = this.video.play();
          if (mutedAttempt && typeof mutedAttempt.catch === 'function') {
            mutedAttempt.catch(() => {
              if (this.active) this.finish();
            });
          }
        });
      }

      this.backdrop.classList.add('revealed');
    }, 360);
  }

  public stop(): void {
    this.clearTimers();
    this.active = false;
    this.autoplayBlocked = false;
    this.onComplete = null;
    this.unmutePrompt.classList.add('hidden');
    this.video.pause();
    try {
      this.video.currentTime = 0;
    } catch {
      // Ignore reset errors
    }
    this.backdrop.classList.remove('visible', 'revealed', 'fading');
    this.backdrop.classList.add('hidden');
  }

  private clearTimers(): void {
    if (this.revealTimer) {
      clearTimeout(this.revealTimer);
      this.revealTimer = null;
    }
    if (this.fadeTimer) {
      clearTimeout(this.fadeTimer);
      this.fadeTimer = null;
    }
  }

  private finish(): void {
    if (!this.active) return;
    this.clearTimers();
    this.active = false;
    this.autoplayBlocked = false;
    this.unmutePrompt.classList.add('hidden');
    const cb = this.onComplete;
    this.onComplete = null;

    this.backdrop.classList.remove('revealed');
    this.backdrop.classList.add('fading');
    this.fadeTimer = setTimeout(() => {
      this.fadeTimer = null;
      this.video.pause();
      try {
        this.video.currentTime = 0;
      } catch {
        // Ignore reset errors
      }
      this.backdrop.classList.remove('visible', 'revealed', 'fading');
      this.backdrop.classList.add('hidden');
    }, 450);

    cb?.();
  }
}
