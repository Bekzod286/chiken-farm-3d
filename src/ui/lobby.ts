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

export class LobbyUI {
  private readonly el: HTMLDivElement;
  private readonly bgVideo: HTMLVideoElement;
  private readonly soundBtn: HTMLButtonElement;
  private readonly contentEl: HTMLDivElement;
  private readonly cb: LobbyCallbacks;
  public mode: 'MENU' | 'LOBBY' | 'GAME' = 'MENU';
  private localPlayerId = '';
  private currentLobby: LobbyState | null = null;
  private errorMsg = '';
  private userMuted = false;
  private unlockBound = false;

  constructor(parent: HTMLElement, callbacks: LobbyCallbacks) {
    this.cb = callbacks;
    this.el = document.createElement('div');
    this.el.className = 'lobby-backdrop';

    // Persistent fullscreen looping preview video WITH sound behind Menu & Lobby cards
    this.bgVideo = document.createElement('video');
    this.bgVideo.className = 'lobby-bg-video';
    this.bgVideo.src = '/lobby-bg.mp4';
    this.bgVideo.autoplay = true;
    this.bgVideo.loop = true;
    this.bgVideo.muted = false;
    this.bgVideo.volume = 0.75;
    this.bgVideo.playsInline = true;
    this.bgVideo.preload = 'auto';
    this.el.appendChild(this.bgVideo);

    const scrim = document.createElement('div');
    scrim.className = 'lobby-bg-scrim';
    this.el.appendChild(scrim);

    this.contentEl = document.createElement('div');
    this.contentEl.className = 'lobby-content';
    this.el.appendChild(this.contentEl);

    this.soundBtn = document.createElement('button');
    this.soundBtn.type = 'button';
    this.soundBtn.className = 'lobby-sound-btn';
    this.soundBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      if (this.bgVideo.muted) {
        this.userMuted = false;
        this.bgVideo.muted = false;
        this.bgVideo.volume = 0.75;
        void this.bgVideo.play().catch(() => {});
      } else {
        this.userMuted = true;
        this.bgVideo.muted = true;
      }
      this.syncSoundBtn(false);
    });
    this.el.appendChild(this.soundBtn);

    parent.appendChild(this.el);
    this.renderMenu();
    this.startBgVideo();
  }

  private syncSoundBtn(needsUnmute: boolean): void {
    if (this.bgVideo.muted) {
      this.soundBtn.textContent = needsUnmute ? '🔇 Включить звук' : '🔇 Без звука';
      this.soundBtn.classList.toggle('needs-unmute', needsUnmute);
    } else {
      this.soundBtn.textContent = '🔊 Звук';
      this.soundBtn.classList.remove('needs-unmute');
    }
  }

  private armAudioUnlock(): void {
    if (this.unlockBound) return;
    this.unlockBound = true;
    const unlock = () => {
      this.unlockBound = false;
      window.removeEventListener('pointerdown', unlock);
      window.removeEventListener('keydown', unlock);
      if (this.mode === 'GAME' || this.userMuted) return;
      this.bgVideo.muted = false;
      this.bgVideo.volume = 0.75;
      void this.bgVideo.play().catch(() => {});
      this.syncSoundBtn(false);
    };
    window.addEventListener('pointerdown', unlock);
    window.addEventListener('keydown', unlock);
  }

  private startBgVideo(): void {
    this.bgVideo.muted = this.userMuted;
    this.bgVideo.volume = 0.75;
    const attempt = this.bgVideo.play();
    if (attempt && typeof attempt.then === 'function') {
      attempt
        .then(() => {
          this.syncSoundBtn(false);
        })
        .catch(() => {
          if (this.mode === 'GAME') return;
          // Autoplay blocked unmuted audio — play muted & unlock cleanly on first user gesture
          this.bgVideo.muted = true;
          void this.bgVideo.play().catch(() => {});
          this.syncSoundBtn(true);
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
    } else {
      this.startBgVideo();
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
