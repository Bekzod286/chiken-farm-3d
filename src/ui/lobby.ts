// Start Screen & Multiplayer Lobby overlay floating cleanly over the rotating 3D Alps panorama.

import { PROTAGONIST_NAME, type ClanId } from '../core/state';
import type { LobbyState } from '../net/protocol';

export interface LobbyCallbacks {
  onSingleplayer: () => void;
  onCreateRoom: (name: string) => void;
  onJoinRoom: (code: string, name: string) => void;
  onUpdatePlayer: (opts: { name?: string; clanId?: ClanId; ready?: boolean }) => void;
  onStartMatch: () => void;
  onBackToMenu: () => void;
}

const CLAN_DISPLAY: Record<ClanId, { label: string; color: string; desc: string }> = {
  ALPINE_SUN: { label: 'Пошкон лайф', color: '#34d399', desc: 'Баланс и лидерство' },
  BROOK_VALLEY: { label: 'Альпийские Клювы', color: '#3b9eff', desc: 'Торговля и дипломатия' },
  PINE_RIDGE: { label: 'Горные Тени', color: '#a855f7', desc: 'Интриги и разведка' },
  MATTERHORN_CREST: { label: 'Железный Гребень', color: '#e5484d', desc: 'Война и штурм' },
};

const VOL_STORAGE_KEY = 'chiken_lobby_vol';

export class LobbyUI {
  private readonly el: HTMLDivElement;
  private readonly bgVideo: HTMLVideoElement;
  private readonly bgAudio: HTMLAudioElement;
  private readonly audioBar: HTMLDivElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly volSlider: HTMLInputElement;
  private readonly volPct: HTMLSpanElement;
  private readonly contentEl: HTMLDivElement;
  private readonly cb: LobbyCallbacks;
  public mode: 'MENU' | 'LOBBY' | 'GAME' = 'MENU';
  private localPlayerId = '';
  private currentLobby: LobbyState | null = null;
  private errorMsg = '';
  private volume = 0.55;
  private userMuted = false;
  private unlockBound = false;

  constructor(parent: HTMLElement, callbacks: LobbyCallbacks) {
    this.cb = callbacks;
    this.el = document.createElement('div');
    this.el.className = 'lobby-backdrop';

    try {
      const saved = localStorage.getItem(VOL_STORAGE_KEY);
      if (saved !== null) {
        const parsed = Number(saved);
        if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 1) {
          this.volume = parsed;
        }
      }
    } catch {
      // Ignore storage errors in restricted environments
    }

    // Persistent fullscreen looping preview video (PERMANENTLY MUTED — visuals only!)
    this.bgVideo = document.createElement('video');
    this.bgVideo.className = 'lobby-bg-video';
    this.bgVideo.src = '/lobby-bg.mp4';
    this.bgVideo.autoplay = true;
    this.bgVideo.loop = true;
    this.bgVideo.muted = true;
    this.bgVideo.volume = 0;
    this.bgVideo.playsInline = true;
    this.bgVideo.preload = 'auto';
    this.el.appendChild(this.bgVideo);

    // Persistent looping background lobby music track (starts immediately on load)
    this.bgAudio = document.createElement('audio');
    this.bgAudio.src = '/lobby-music.m4a';
    this.bgAudio.autoplay = true;
    this.bgAudio.loop = true;
    this.bgAudio.preload = 'auto';
    this.bgAudio.volume = this.volume;
    this.bgAudio.addEventListener('canplay', () => {
      if (this.mode !== 'GAME' && !this.userMuted && this.volume > 0 && this.bgAudio.paused) {
        this.startBgMedia();
      }
    });
    this.el.appendChild(this.bgAudio);

    const scrim = document.createElement('div');
    scrim.className = 'lobby-bg-scrim';
    this.el.appendChild(scrim);

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'lobby-content';
    this.el.appendChild(this.contentEl);

    // Sleek bottom-right volume bar (mute toggle + slider + %)
    this.audioBar = document.createElement('div');
    this.audioBar.className = 'lobby-audio-bar';
    this.audioBar.innerHTML = `
      <button type="button" id="lobby-mute-btn" class="lobby-mute-icon" title="Звук музыки">🔊</button>
      <input type="range" min="0" max="100" value="${Math.round(this.volume * 100)}" class="lobby-vol-slider" aria-label="Громкость музыки в лобби" />
      <span class="lobby-vol-pct">${Math.round(this.volume * 100)}%</span>
    `;
    this.muteBtn = this.audioBar.querySelector('#lobby-mute-btn') as HTMLButtonElement;
    this.volSlider = this.audioBar.querySelector('.lobby-vol-slider') as HTMLInputElement;
    this.volPct = this.audioBar.querySelector('.lobby-vol-pct') as HTMLSpanElement;

    this.audioBar.addEventListener('click', (e) => e.stopPropagation());
    this.audioBar.addEventListener('pointerdown', (e) => e.stopPropagation());

    this.muteBtn.addEventListener('click', () => {
      if (this.userMuted || this.volume === 0) {
        this.userMuted = false;
        if (this.volume === 0) this.volume = 0.55;
        this.applyVolume();
        void this.bgAudio.play().catch(() => {});
        this.syncAudioUI(false);
      } else {
        this.userMuted = true;
        this.applyVolume();
        this.syncAudioUI(false);
      }
    });

    this.volSlider.addEventListener('input', () => {
      const val = Number(this.volSlider.value) / 100;
      this.volume = Math.max(0, Math.min(1, val));
      if (this.volume > 0) this.userMuted = false;
      this.applyVolume();
      try {
        localStorage.setItem(VOL_STORAGE_KEY, String(this.volume));
      } catch {
        // Ignore storage errors
      }
      if (this.mode !== 'GAME' && !this.userMuted && this.volume > 0 && this.bgAudio.paused) {
        void this.bgAudio.play().catch(() => {});
      }
      this.syncAudioUI(false);
    });

    this.el.appendChild(this.audioBar);

    parent.appendChild(this.el);
    this.renderMenu();
    this.syncAudioUI(false);
    this.startBgMedia();
  }

  private applyVolume(): void {
    this.bgAudio.muted = this.userMuted || this.volume === 0;
    this.bgAudio.volume = this.volume;
    this.volSlider.value = String(Math.round((this.userMuted ? 0 : this.volume) * 100));
    this.volPct.textContent = `${Math.round((this.userMuted ? 0 : this.volume) * 100)}%`;
  }

  private syncAudioUI(needsUnmute: boolean): void {
    const effectiveMuted = this.userMuted || this.volume === 0 || this.bgAudio.muted;
    this.muteBtn.textContent = effectiveMuted ? '🔇' : this.volume < 0.45 ? '🔉' : '🔊';
    this.audioBar.classList.toggle('needs-unmute', needsUnmute);
  }

  private armAudioUnlock(): void {
    if (this.unlockBound) return;
    this.unlockBound = true;
    const events = ['pointerdown', 'mousedown', 'click', 'touchstart', 'keydown'] as const;
    const unlock = () => {
      this.unlockBound = false;
      for (const ev of events) window.removeEventListener(ev, unlock, true);
      if (this.mode === 'GAME' || this.userMuted || this.volume === 0) return;
      this.applyVolume();
      void this.bgAudio.play().then(() => this.syncAudioUI(false)).catch(() => {});
    };
    for (const ev of events) window.addEventListener(ev, unlock, true);
  }

  private startBgMedia(): void {
    // Video is permanently silent
    this.bgVideo.muted = true;
    this.bgVideo.volume = 0;
    void this.bgVideo.play().catch(() => {});

    // Audio music track plays looped with saved volume
    this.applyVolume();
    if (this.userMuted || this.volume === 0) {
      this.syncAudioUI(false);
      return;
    }
    const attempt = this.bgAudio.play();
    if (attempt && typeof attempt.then === 'function') {
      attempt
        .then(() => {
          this.syncAudioUI(false);
        })
        .catch(() => {
          if (this.mode === 'GAME') return;
          this.syncAudioUI(true);
          this.armAudioUnlock();
        });
    }
  }

  public setPlayerId(id: string): void {
    this.localPlayerId = id;
  }

  public setMode(mode: 'MENU' | 'LOBBY' | 'GAME'): void {
    this.mode = mode;
    this.el.classList.toggle('hidden', mode === 'GAME');
    if (mode === 'GAME') {
      this.bgVideo.pause();
      this.bgAudio.pause();
    } else {
      this.startBgMedia();
    }
    if (mode === 'MENU') this.renderMenu();
    else if (mode === 'LOBBY' && this.currentLobby) this.renderLobby(this.currentLobby);
  }

  public showError(msg: string): void {
    this.errorMsg = msg;
    const errEl = this.contentEl.querySelector('#lobby-err');
    if (errEl) errEl.textContent = msg;
  }

  public updateLobby(lobby: LobbyState): void {
    this.currentLobby = lobby;
    this.errorMsg = '';
    this.setMode('LOBBY');
  }

  private renderMenu(): void {
    this.contentEl.innerHTML = `
      <div class="panel menu-card">
        <div class="menu-kicker">ШВЕЙЦАРСКИЕ АЛЬПЫ · 3D 4X</div>
        <h1 class="menu-title">Чикен Фарм:<br />Альпийская Цивилизация</h1>
        <p class="menu-sub">От вылупления под Маттерхорном до войны, альянсов и торговли до 4 игроков.</p>

        <div class="menu-field">
          <label>Имя вашего вожака</label>
          <input id="inp-name" type="text" maxlength="22" value="${PROTAGONIST_NAME}" placeholder="Пошкон лайф" />
        </div>

        <div class="menu-actions">
          <button class="hatch-key-pill" id="btn-sp" style="width:100%;justify-content:center;">🥚 Одиночная игра</button>
          <button class="action-small green menu-big-btn" id="btn-create">🌐 Создать комнату (до 4 игроков)</button>
        </div>

        <div class="menu-join-row">
          <input id="inp-code" type="text" maxlength="4" placeholder="Код (напр. ALPS)" style="text-transform:uppercase;" />
          <button class="action-small blue menu-big-btn" id="btn-join">🔑 Войти по коду</button>
        </div>

        <div id="lobby-err" class="lobby-error">${this.errorMsg}</div>
      </div>
    `;

    const nameInp = this.contentEl.querySelector('#inp-name') as HTMLInputElement;
    const codeInp = this.contentEl.querySelector('#inp-code') as HTMLInputElement;

    this.contentEl.querySelector('#btn-sp')!.addEventListener('click', () => this.cb.onSingleplayer());
    this.contentEl.querySelector('#btn-create')!.addEventListener('click', () => {
      this.cb.onCreateRoom(nameInp.value.trim() || PROTAGONIST_NAME);
    });
    this.contentEl.querySelector('#btn-join')!.addEventListener('click', () => {
      const code = codeInp.value.trim().toUpperCase();
      if (code.length < 3) {
        this.showError('Введите 4-значный код комнаты.');
        return;
      }
      this.cb.onJoinRoom(code, nameInp.value.trim() || 'Альпийский Вожак');
    });
  }

  private renderLobby(lobby: LobbyState): void {
    const me = lobby.slots.find((s) => s.playerId === this.localPlayerId);
    const isHost = lobby.hostId === this.localPlayerId;
    const humans = lobby.slots.filter((s) => s.playerId !== null).length;

    const slotsHtml = lobby.slots
      .map((s) => {
        const meta = CLAN_DISPLAY[s.clanId];
        const isMine = s.playerId === this.localPlayerId;
        const isFree = s.playerId === null;
        return `
          <div class="lobby-slot ${isMine ? 'mine' : ''}" style="border-left:4px solid ${meta.color};">
            <div style="display:flex;justify-content:space-between;align-items:center;">
              <b style="color:#fff4cc;">${meta.label}</b>
              <span class="status-pill ${s.isBot ? 'status-NEUTRAL' : s.ready ? 'status-ALLIANCE' : 'status-TRADE_PACT'}">
                ${s.isBot ? '🤖 ИИ-клан' : s.ready ? '✓ Готов' : 'Думает'}
              </span>
            </div>
            <div style="font-size:11.5px;color:#cfdbe8;margin:4px 0;">
              ${s.isBot ? meta.desc : `${s.isHost ? '👑 ' : '👤 '}${s.name}`}
            </div>
            ${
              isFree
                ? `<button class="action-small blue" data-pick-clan="${s.clanId}">Выбрать клан</button>`
                : isMine
                ? `<span style="font-size:10.5px;color:#86efac;">Ваш слот</span>`
                : ''
            }
          </div>
        `;
      })
      .join('');

    this.contentEl.innerHTML = `
      <div class="panel menu-card lobby-card-wide">
        <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:10px;">
          <div>
            <div class="menu-kicker">ЛОББИ · СВОБОДНЫЕ СЛОТЫ ЗАЙМУТ ИИ-КЛАНЫ</div>
            <h2 style="font-size:20px;color:#ffe9a8;">Код комнаты: <span class="room-code-badge">${lobby.code}</span></h2>
          </div>
          <span style="font-size:12px;color:#cfe2f4;">Игроков: <b>${humans} / 4</b></span>
        </div>

        <div class="menu-field" style="margin-bottom:10px;">
          <label>Имя вожака (применить Enter)</label>
          <input id="lobby-name" type="text" maxlength="22" value="${me?.name ?? PROTAGONIST_NAME}" />
        </div>

        <div class="lobby-grid">${slotsHtml}</div>

        <div class="lobby-footer">
          <button class="btn-ghost" id="btn-back">← Назад</button>
          <div style="display:flex;gap:8px;">
            <button class="action-small blue menu-big-btn" id="btn-ready">${me?.ready ? 'Снять готовность' : '✓ Готов'}</button>
            ${
              isHost
                ? `<button class="hatch-key-pill" id="btn-start">Начать матч (${humans} + ${4 - humans} ИИ)</button>`
                : `<span style="font-size:12px;color:#cbd5e1;align-self:center;">Ждём старта от хоста...</span>`
            }
          </div>
        </div>
        <div id="lobby-err" class="lobby-error">${this.errorMsg}</div>
      </div>
    `;

    this.contentEl.querySelectorAll('button[data-pick-clan]').forEach((btn) => {
      btn.addEventListener('click', () => {
        const clanId = (btn as HTMLButtonElement).dataset.pickClan as ClanId;
        this.cb.onUpdatePlayer({ clanId });
      });
    });

    const nameInp = this.contentEl.querySelector('#lobby-name') as HTMLInputElement;
    nameInp.addEventListener('change', () => this.cb.onUpdatePlayer({ name: nameInp.value.trim() }));
    this.contentEl.querySelector('#btn-ready')!.addEventListener('click', () => {
      this.cb.onUpdatePlayer({ ready: !(me?.ready ?? false) });
    });
    this.contentEl.querySelector('#btn-back')!.addEventListener('click', () => this.cb.onBackToMenu());
    this.contentEl.querySelector('#btn-start')?.addEventListener('click', () => this.cb.onStartMatch());
  }
}
