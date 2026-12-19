// Stage 2 Russian HUD: Hero & Authority, Victory Progress, Flock Loyalty Panel,
// Tactical Order Bar [1-4], Base & Spur Forge Modal [B], Diplomacy/Trade/Intrigue Modal [T],
// Alpine Compass, 2D Minimap, World-Projected 3D Prompts & Victory Modal.

import {
  ARMOR_TIERS,
  BUILDING_COSTS,
  WEAPON_TIERS,
  type BuildingType,
  type ClanId,
  type FlockOrder,
  type SimAction,
  type WorldState,
} from '../core/state';
import {
  BARN_POS,
  WORLD_HALF,
  WORLD_SIZE,
  getBiomeInfo,
} from '../world/terrain';

export interface HudCallbacks {
  onSkipHatch: () => void;
  onHatchTap: () => void;
  onToggleCamera: () => void;
  onCycleTime: () => void;
  onCycleQuality?: () => void;
  onToggleMute: () => void;
  onToggleHelp: () => void;
  onToggleBase: () => void;
  onToggleDiplo: () => void;
  onAction: (action: SimAction) => void;
  onDismissVictory: () => void;
  onRespondOffer: (offerId: string, accept: boolean) => void;
  onSendChat: (text: string) => void;
}

export class GameHUD {
  private readonly root: HTMLElement;
  private readonly callbacks: HudCallbacks;

  private readonly hatchOverlay: HTMLElement;
  private readonly hatchFill: HTMLElement;
  private readonly hatchCount: HTMLElement;
  private readonly gameplayHud: HTMLElement;

  private readonly stageBadge: HTMLElement;
  private readonly hpFill: HTMLElement;
  private readonly hpVal: HTMLElement;
  private readonly hungerFill: HTMLElement;
  private readonly hungerVal: HTMLElement;
  private readonly staminaFill: HTMLElement;
  private readonly staminaVal: HTMLElement;
  private readonly authorityVal: HTMLElement;
  private readonly gearLine: HTMLElement;
  private readonly victoryStrip: HTMLElement;

  private readonly questStep: HTMLElement;
  private readonly questTitle: HTMLElement;
  private readonly questDesc: HTMLElement;
  private readonly questFill: HTMLElement;
  private readonly questCounter: HTMLElement;

  private readonly flockCard: HTMLElement;
  private readonly flockHead: HTMLElement;
  private readonly flockList: HTMLElement;

  private readonly compassArrow: HTMLElement;
  private readonly compassDist: HTMLElement;
  private readonly timeLabel: HTMLElement;

  private readonly resGrain: HTMLElement;
  private readonly resWood: HTMLElement;
  private readonly resStone: HTMLElement;
  private readonly resGold: HTMLElement;
  private readonly resFlock: HTMLElement;

  private readonly camBtn: HTMLButtonElement;
  private readonly qualityBtn: HTMLButtonElement;
  private readonly muteBtn: HTMLButtonElement;
  private readonly eventBanner: HTMLElement;
  private lastEventSig = '';
  private readonly orderBtns: NodeListOf<HTMLButtonElement>;

  private readonly worldPrompt: HTMLElement;
  private readonly wpKey: HTMLElement;
  private readonly wpLabel: HTMLElement;

  private readonly toastStack: HTMLElement;
  private readonly helpModal: HTMLElement;
  private readonly baseModal: HTMLElement;
  private readonly baseModalBody: HTMLElement;
  private readonly diploModal: HTMLElement;
  private readonly diploModalBody: HTMLElement;
  private readonly victoryModal: HTMLElement;
  private readonly victoryBody: HTMLElement;
  private readonly heroNameEl: HTMLElement;
  private readonly mpBadgeEl: HTMLElement;
  private readonly offerStack: HTMLElement;
  private readonly chatWrap: HTMLElement;
  private readonly chatLog: HTMLElement;
  public readonly chatInput: HTMLInputElement;
  private lastOfferSig = '';
  private lastChatSig = '';
  public roomCode = '';

  public helpOpen = false;
  public baseOpen = false;
  public diploOpen = false;

  private readonly minimapCanvas: HTMLCanvasElement;
  private readonly minimapCtx: CanvasRenderingContext2D;
  private readonly minimapBg: HTMLCanvasElement;
  private readonly mapSize = 160;
  private lastToastSig = '';
  private lastFlockSig = '';
  private lastBaseSig = '';
  private lastDiploSig = '';
  private lastVictorySig = '';
  private lastStatsSig = '';
  private lastMinimapAt = 0;
  private lastModalAt = 0;

  constructor(root: HTMLElement, callbacks: HudCallbacks) {
    this.root = root;
    this.callbacks = callbacks;

    this.root.innerHTML = `
      <!-- HATCHING SCENE OVERLAY -->
      <div class="hatch-overlay" id="hatch-overlay">
        <div class="panel hatch-card">
          <div class="hatch-title">🥚 Рождение в Швейцарских Альпах</div>
          <div class="hatch-sub">Помоги «Пошкон лайф» проклюнуть тёплую скорлупу и увидеть Маттерхорн!</div>
          <div class="hatch-progress-track">
            <div class="hatch-progress-fill" id="hatch-fill"></div>
          </div>
          <div class="hatch-actions">
            <button class="hatch-key-pill" id="btn-hatch-tap">
              <span>Пробел</span>
              <span id="hatch-count">0 / 5</span>
            </button>
            <button class="btn-ghost" id="btn-skip-hatch">[Пропустить вылупление]</button>
          </div>
        </div>
      </div>

      <!-- GAMEPLAY HUD -->
      <div id="gameplay-hud" class="hidden">
        <!-- Top Left: Hero, Victory Strip, Quest & Flock Loyalty -->
        <div class="top-left-stack">
          <div class="panel hero-card">
            <div class="hero-header">
              <div class="hero-name" id="hero-name">Пошкон лайф</div>
              <div class="stage-badge" id="stage-badge">Цыплёнок</div>
            </div>
            <div class="stat-row">
              <span>Здоровье</span>
              <div class="stat-track"><div class="stat-fill stat-hp" id="hp-fill"></div></div>
              <span id="hp-val">100</span>
            </div>
            <div class="stat-row">
              <span>Сытость</span>
              <div class="stat-track"><div class="stat-fill stat-hunger" id="hunger-fill"></div></div>
              <span id="hunger-val">88</span>
            </div>
            <div class="stat-row">
              <span>Силы</span>
              <div class="stat-track"><div class="stat-fill stat-stamina" id="stamina-fill"></div></div>
              <span id="stamina-val">100</span>
            </div>
            <div class="gear-line">
              <span id="authority-val">👑 Авторитет: 20%</span>
              <span id="gear-val">⚔0 · 🛡0</span>
            </div>
            <div class="victory-strip" id="victory-strip">
              <span>⚔ 0/3</span><span>🤝 0/2</span><span>✨ 10/500</span>
            </div>
          </div>

          <div class="panel quest-card">
            <div class="quest-kicker">
              <span id="quest-step">Текущая цель · 1 / 4</span>
              <span id="quest-counter">0 / 10</span>
            </div>
            <div class="quest-title" id="quest-title">Собери 10 зерна у амбара</div>
            <div class="quest-desc" id="quest-desc">Иди по маяку и жми [E].</div>
            <div class="quest-bar"><div class="quest-bar-fill" id="quest-fill"></div></div>
          </div>

          <div class="panel flock-card hidden" id="flock-card">
            <div class="flock-head">
              <span>Покорность стаи</span>
              <span id="flock-cap">1 / 4</span>
            </div>
            <div id="flock-list"></div>
          </div>
        </div>

        <!-- Top Center: Compass & Time -->
        <div class="panel compass-wrap">
          <div class="compass-strip">
            <span class="compass-arrow" id="compass-arrow">▲</span>
            <span id="compass-dist">12 м · Зерно</span>
          </div>
          <div class="compass-divider"></div>
          <div class="time-pill" id="time-label">☀ День</div>
          <span class="mp-pill hidden" id="mp-badge">🌐 ALPS</span>
        </div>

        <!-- Top Right: Resources & Stage 2 Buttons -->
        <div class="top-right-stack">
          <div class="panel resource-bar">
            <div class="res-item"><span>🌾</span><div><span id="res-grain">6</span><span class="res-label">Зерно</span></div></div>
            <div class="res-item"><span>🪵</span><div><span id="res-wood">8</span><span class="res-label">Дерево</span></div></div>
            <div class="res-item"><span>🪨</span><div><span id="res-stone">6</span><span class="res-label">Камень</span></div></div>
            <div class="res-item"><span>✨</span><div><span id="res-gold">10</span><span class="res-label">Золото</span></div></div>
            <div class="compass-divider"></div>
            <div class="res-item"><span>🐔</span><div><span id="res-flock">1</span><span class="res-label">Стая</span></div></div>
          </div>
          <div class="action-btn-row">
            <button class="hud-btn" id="btn-cam">[V] Экшен</button>
            <button class="hud-btn" id="btn-base">[B] База</button>
            <button class="hud-btn" id="btn-diplo">[T] Кланы</button>
            <button class="hud-btn" id="btn-time">[N] День/Ночь</button>
            <button class="hud-btn" id="btn-quality">⚙ Авто</button>
            <button class="hud-btn" id="btn-mute">[M] Звук</button>
            <button class="hud-btn" id="btn-help">[H]</button>
          </div>
        </div>

        <!-- Dynamic Alpine Event Banner -->
        <div class="event-banner hidden" id="event-banner"></div>

        <!-- World-Projected 3D Prompt -->
        <div class="world-prompt hidden" id="world-prompt">
          <span class="wp-key" id="wp-key">E</span>
          <span id="wp-label">Собрать зерно</span>
        </div>

        <!-- Toasts -->
        <div class="toast-stack" id="toast-stack"></div>

        <!-- Live PvP Diplomacy/Trade Offer Popups -->
        <div class="offer-stack" id="pvp-offer-stack"></div>

        <!-- Clan Chat (visible in Multiplayer, Enter to focus) -->
        <div class="panel chat-wrap hidden" id="chat-wrap">
          <div class="chat-log" id="chat-log"></div>
          <input class="chat-input" id="chat-input" type="text" maxlength="160" placeholder="Enter — чат клана..." />
        </div>

        <!-- Tactical Orders Strip [1-4] -->
        <div class="panel order-strip">
          <button class="order-btn active" data-order="FOLLOW">[1] Следовать</button>
          <button class="order-btn" data-order="GATHER">[2] Собирать</button>
          <button class="order-btn" data-order="GUARD">[3] Охранять</button>
          <button class="order-btn" data-order="ATTACK">[4] Атаковать</button>
        </div>

        <!-- Bottom Center Keybind Bar -->
        <div class="panel keybind-bar">
          <span><span class="kbd">WASD</span>Ход</span>
          <span><span class="kbd">E</span>Корм/Сбор</span>
          <span><span class="kbd">C</span>Покорность</span>
          <span><span class="kbd">F</span>Удар</span>
          <span><span class="kbd">G</span>Подкуп</span>
          <span><span class="kbd">B</span>База</span>
          <span><span class="kbd">T</span>Кланы</span>
          <span><span class="kbd">V</span>Камера</span>
          <span><span class="kbd">N</span>Время</span>
        </div>

        <!-- Bottom Right Minimap -->
        <div class="panel minimap-panel">
          <canvas class="minimap-canvas" id="minimap" width="160" height="160"></canvas>
          <div class="minimap-caption">
            <span>4 клана Альп</span>
            <span>С ▲</span>
          </div>
        </div>
      </div>

      <!-- [B] BASE & FORGE MODAL -->
      <div class="modal-backdrop hidden" id="base-modal">
        <div class="panel modal-card modal-wide">
          <div class="modal-header">
            <h2>🏰 База, Укрепления и Кузня Шпор</h2>
            <button class="btn-ghost" id="btn-close-base">Закрыть [B]</button>
          </div>
          <div id="base-modal-body"></div>
        </div>
      </div>

      <!-- [T] DIPLOMACY, TRADE & INTRIGUE MODAL -->
      <div class="modal-backdrop hidden" id="diplo-modal">
        <div class="panel modal-card modal-wide">
          <div class="modal-header">
            <h2>🤝 Дипломатия, Торговля и Интриги (4 клана)</h2>
            <button class="btn-ghost" id="btn-close-diplo">Закрыть [T]</button>
          </div>
          <div id="diplo-modal-body"></div>
        </div>
      </div>

      <!-- HELP MODAL -->
      <div class="modal-backdrop hidden" id="help-modal">
        <div class="panel modal-card">
          <div class="modal-header">
            <h2>🏔 Чикен Фарм: Этап 2 из 3</h2>
            <button class="btn-ghost" id="btn-close-help">Закрыть [H]</button>
          </div>
          <div class="modal-grid">
            <div class="modal-box">
              <h3>Суровая иерархия и вербовка</h3>
              Крупные птицы агрессивны (0.7с предупреждение).<br />
              <b>[E]</b> — бросить корм (3🌾) чтобы поднять доверие.<br />
              <b>[C]</b> — проявить покорность, снять агрессию.<br />
              <b>[F]</b> — спарринг (победа даёт авторитет).<br />
              <b>[G]</b> — переманить чужого бойца за 5✨.
            </div>
            <div class="modal-box">
              <h3>База [B] и 3D-доспехи</h3>
              Строй Тёплый Насест, Амбар, Частокол → Бастион, Вышку, Кузню Шпор и Торговый Пост.<br />
              Выкованные когти, шпоры, нагрудник и <b>шлем-напёрсток</b> видны прямо на 3D-моделях стаи!
            </div>
            <div class="modal-box">
              <h3>Покорность и приказы [1-4]</h3>
              Если покорность <b>&lt; 35%</b> — предупреждение, при <b>&lt; 15%</b> птица дезертирует!<br />
              <b>1</b> Следовать · <b>2</b> Собирать · <b>3</b> Охранять · <b>4</b> Атаковать.
            </div>
            <div class="modal-box">
              <h3>Дипломатия [T] и 3 победы</h3>
              <b>Военная:</b> захватить базы 3 кланов.<br />
              <b>Дипломатическая:</b> 2 альянса + авторитет ≥ 80%.<br />
              <b>Экономическая:</b> 500✨ + Цитадель ур.3.
            </div>
          </div>
        </div>
      </div>

      <!-- VICTORY MODAL -->
      <div class="modal-backdrop hidden" id="victory-modal">
        <div class="panel modal-card" style="text-align:center;">
          <h2 style="color:#ffe47a;margin-bottom:8px;">🏆 ПОБЕДА В ШВЕЙЦАРСКИХ АЛЬПАХ!</h2>
          <p id="victory-body" style="color:#e5edf5;margin-bottom:16px;font-size:14px;"></p>
          <button class="hatch-key-pill" id="btn-victory-continue">Продолжить играть</button>
        </div>
      </div>
    `;

    this.hatchOverlay = root.querySelector('#hatch-overlay')!;
    this.hatchFill = root.querySelector('#hatch-fill')!;
    this.hatchCount = root.querySelector('#hatch-count')!;
    this.gameplayHud = root.querySelector('#gameplay-hud')!;

    this.stageBadge = root.querySelector('#stage-badge')!;
    this.hpFill = root.querySelector('#hp-fill')!;
    this.hpVal = root.querySelector('#hp-val')!;
    this.hungerFill = root.querySelector('#hunger-fill')!;
    this.hungerVal = root.querySelector('#hunger-val')!;
    this.staminaFill = root.querySelector('#stamina-fill')!;
    this.staminaVal = root.querySelector('#stamina-val')!;
    this.authorityVal = root.querySelector('#authority-val')!;
    this.gearLine = root.querySelector('#gear-val')!;
    this.victoryStrip = root.querySelector('#victory-strip')!;

    this.questStep = root.querySelector('#quest-step')!;
    this.questTitle = root.querySelector('#quest-title')!;
    this.questDesc = root.querySelector('#quest-desc')!;
    this.questFill = root.querySelector('#quest-fill')!;
    this.questCounter = root.querySelector('#quest-counter')!;

    this.flockCard = root.querySelector('#flock-card')!;
    this.flockHead = root.querySelector('#flock-cap')!;
    this.flockList = root.querySelector('#flock-list')!;

    this.compassArrow = root.querySelector('#compass-arrow')!;
    this.compassDist = root.querySelector('#compass-dist')!;
    this.timeLabel = root.querySelector('#time-label')!;

    this.resGrain = root.querySelector('#res-grain')!;
    this.resWood = root.querySelector('#res-wood')!;
    this.resStone = root.querySelector('#res-stone')!;
    this.resGold = root.querySelector('#res-gold')!;
    this.resFlock = root.querySelector('#res-flock')!;

    this.camBtn = root.querySelector('#btn-cam')!;
    this.qualityBtn = root.querySelector('#btn-quality')!;
    this.muteBtn = root.querySelector('#btn-mute')!;
    this.eventBanner = root.querySelector('#event-banner')!;
    this.orderBtns = root.querySelectorAll('.order-btn');

    this.worldPrompt = root.querySelector('#world-prompt')!;
    this.wpKey = root.querySelector('#wp-key')!;
    this.wpLabel = root.querySelector('#wp-label')!;

    this.toastStack = root.querySelector('#toast-stack')!;
    this.helpModal = root.querySelector('#help-modal')!;
    this.baseModal = root.querySelector('#base-modal')!;
    this.baseModalBody = root.querySelector('#base-modal-body')!;
    this.diploModal = root.querySelector('#diplo-modal')!;
    this.diploModalBody = root.querySelector('#diplo-modal-body')!;
    this.victoryModal = root.querySelector('#victory-modal')!;
    this.victoryBody = root.querySelector('#victory-body')!;
    this.heroNameEl = root.querySelector('#hero-name')!;
    this.mpBadgeEl = root.querySelector('#mp-badge')!;
    this.offerStack = root.querySelector('#pvp-offer-stack')!;
    this.chatWrap = root.querySelector('#chat-wrap')!;
    this.chatLog = root.querySelector('#chat-log')!;
    this.chatInput = root.querySelector('#chat-input')!;

    this.chatInput.addEventListener('keydown', (e) => {
      e.stopPropagation();
      if (e.key === 'Enter') {
        const txt = this.chatInput.value.trim();
        if (txt) {
          this.callbacks.onSendChat(txt);
          this.chatInput.value = '';
        }
        this.chatInput.blur();
      } else if (e.key === 'Escape') {
        this.chatInput.blur();
      }
    });

    this.offerStack.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-offer]') as HTMLButtonElement | null;
      if (!btn) return;
      this.callbacks.onRespondOffer(btn.dataset.offer!, btn.dataset.accept === '1');
    });

    this.minimapCanvas = root.querySelector('#minimap')!;
    this.minimapCtx = this.minimapCanvas.getContext('2d')!;
    this.minimapBg = this.buildMinimapBackground();

    // Wire buttons
    root.querySelector('#btn-skip-hatch')!.addEventListener('click', callbacks.onSkipHatch);
    root.querySelector('#btn-hatch-tap')!.addEventListener('click', callbacks.onHatchTap);
    this.camBtn.addEventListener('click', callbacks.onToggleCamera);
    root.querySelector('#btn-base')!.addEventListener('click', callbacks.onToggleBase);
    root.querySelector('#btn-diplo')!.addEventListener('click', callbacks.onToggleDiplo);
    root.querySelector('#btn-time')!.addEventListener('click', callbacks.onCycleTime);
    this.qualityBtn.addEventListener('click', () => callbacks.onCycleQuality?.());
    this.muteBtn.addEventListener('click', callbacks.onToggleMute);
    root.querySelector('#btn-help')!.addEventListener('click', callbacks.onToggleHelp);
    root.querySelector('#btn-close-help')!.addEventListener('click', callbacks.onToggleHelp);
    root.querySelector('#btn-close-base')!.addEventListener('click', callbacks.onToggleBase);
    root.querySelector('#btn-close-diplo')!.addEventListener('click', callbacks.onToggleDiplo);
    root.querySelector('#btn-victory-continue')!.addEventListener('click', callbacks.onDismissVictory);

    this.orderBtns.forEach((btn) => {
      btn.addEventListener('click', () => {
        const order = btn.dataset.order as FlockOrder;
        this.callbacks.onAction({ type: 'SET_FLOCK_ORDER', order });
      });
    });

    // Event delegation for dynamic modal action buttons
    this.baseModalBody.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (!btn || btn.disabled) return;
      const act = btn.dataset.act;
      if (act === 'build') {
        this.callbacks.onAction({ type: 'BUILD_STRUCTURE', building: btn.dataset.b as BuildingType });
      } else if (act === 'citadel') {
        this.callbacks.onAction({ type: 'UPGRADE_CITADEL' });
      } else if (act === 'weapon') {
        this.callbacks.onAction({ type: 'CRAFT_WEAPON', tier: Number(btn.dataset.tier) as 1 | 2 | 3 });
      } else if (act === 'armor') {
        this.callbacks.onAction({ type: 'CRAFT_ARMOR', tier: Number(btn.dataset.tier) as 1 | 2 | 3 });
      }
      this.lastBaseSig = '';
    });

    this.diploModalBody.addEventListener('click', (e) => {
      const btn = (e.target as HTMLElement).closest('button[data-act]') as HTMLButtonElement | null;
      if (!btn || btn.disabled) return;
      const act = btn.dataset.act;
      const clanId = btn.dataset.clan as ClanId;
      if (act === 'war') this.callbacks.onAction({ type: 'DIPLO_WAR', clanId });
      else if (act === 'peace') this.callbacks.onAction({ type: 'DIPLO_PEACE', clanId });
      else if (act === 'pact') this.callbacks.onAction({ type: 'DIPLO_TRADE_PACT', clanId });
      else if (act === 'alliance') this.callbacks.onAction({ type: 'DIPLO_ALLIANCE', clanId });
      else if (act === 'intrigue') this.callbacks.onAction({ type: 'RUN_INTRIGUE', clanId });
      else if (act === 'trade1') {
        this.callbacks.onAction({
          type: 'START_TRADE',
          clanId,
          offerType: 'GRAIN',
          offerAmount: 4,
          receiveType: 'GOLD_SEED',
          receiveAmount: 5,
        });
      } else if (act === 'trade2') {
        this.callbacks.onAction({
          type: 'START_TRADE',
          clanId,
          offerType: 'WOOD',
          offerAmount: 4,
          receiveType: 'STONE',
          receiveAmount: 5,
        });
      }
      this.lastDiploSig = '';
    });
  }

  public anyModalOpen(): boolean {
    return this.helpOpen || this.baseOpen || this.diploOpen;
  }

  public setHelpOpen(open: boolean): void {
    this.helpOpen = open;
    if (open) { this.baseOpen = false; this.diploOpen = false; }
    this.syncModals();
  }

  public setBaseOpen(open: boolean): void {
    this.baseOpen = open;
    if (open) {
      this.helpOpen = false;
      this.diploOpen = false;
      this.lastBaseSig = '';
      this.lastModalAt = 0;
    }
    this.syncModals();
  }

  public setDiploOpen(open: boolean): void {
    this.diploOpen = open;
    if (open) {
      this.helpOpen = false;
      this.baseOpen = false;
      this.lastDiploSig = '';
      this.lastModalAt = 0;
    }
    this.syncModals();
  }

  public closeAllModals(): void {
    this.helpOpen = false;
    this.baseOpen = false;
    this.diploOpen = false;
    this.syncModals();
  }

  private syncModals(): void {
    this.helpModal.classList.toggle('hidden', !this.helpOpen);
    this.baseModal.classList.toggle('hidden', !this.baseOpen);
    this.diploModal.classList.toggle('hidden', !this.diploOpen);
  }

  public setMuted(muted: boolean): void {
    this.muteBtn.textContent = muted ? '[M] Тихо' : '[M] Звук';
    this.muteBtn.classList.toggle('active', muted);
  }

  public setQualityLabel(label: string): void {
    this.qualityBtn.textContent = `⚙ ${label}`;
  }

  private renderBaseModal(state: WorldState): void {
    const camp = state.camps.find((c) => c.clanId === state.localClanId);
    const sig = `${state.inventory.grain}-${state.inventory.wood}-${state.inventory.stone}-${state.inventory.goldSeeds}-${camp?.buildings.join(',') ?? ''}-${camp?.citadelLevel ?? 1}-${state.unlockedWeaponTier}-${state.unlockedArmorTier}`;
    if (sig === this.lastBaseSig) return;
    this.lastBaseSig = sig;

    const built = new Set<BuildingType>(camp?.buildings ?? []);
    const hasForge = built.has('FORGE');
    const cLvl = camp?.citadelLevel ?? 1;

    const bHtml = (Object.keys(BUILDING_COSTS) as BuildingType[])
      .map((b) => {
        const s = BUILDING_COSTS[b];
        const done = built.has(b);
        return `
          <div class="struct-card ${done ? 'done' : ''}">
            <div class="struct-title">${s.label} ${done ? '✓' : ''}</div>
            <div style="color:#cad4de;">${s.desc}</div>
            <div class="struct-cost">🌾${s.grain} 🪵${s.wood} 🪨${s.stone} ✨${s.goldSeeds}</div>
            <button class="action-small" data-act="build" data-b="${b}" ${done ? 'disabled' : ''}>
              ${done ? 'Построено' : 'Построить'}
            </button>
          </div>
        `;
      })
      .join('');

    const wHtml = ([1, 2, 3] as const)
      .map((t) => {
        const s = WEAPON_TIERS[t];
        const done = state.unlockedWeaponTier >= t;
        return `
          <div class="struct-card ${done ? 'done' : ''}">
            <div class="struct-title">⚔ ур.${t} · ${s.label}</div>
            <div style="color:#cad4de;">Урон: ${s.dmg}${s.reqForge && !hasForge ? ' · Нужна Кузня' : ''}</div>
            <div class="struct-cost">🪵${s.wood} 🪨${s.stone} ✨${s.goldSeeds}</div>
            <button class="action-small" data-act="weapon" data-tier="${t}" ${done ? 'disabled' : ''}>
              ${done ? 'Надето' : 'Выковать'}
            </button>
          </div>
        `;
      })
      .join('');

    const aHtml = ([1, 2, 3] as const)
      .map((t) => {
        const s = ARMOR_TIERS[t];
        const done = state.unlockedArmorTier >= t;
        return `
          <div class="struct-card ${done ? 'done' : ''}">
            <div class="struct-title">🛡 ур.${t} · ${s.label}</div>
            <div style="color:#cad4de;">Защита: −${Math.round(s.reduce * 100)}%${s.reqForge && !hasForge ? ' · Нужна Кузня' : ''}</div>
            <div class="struct-cost">🌾${s.grain} 🪵${s.wood} 🪨${s.stone} ✨${s.goldSeeds}</div>
            <button class="action-small" data-act="armor" data-tier="${t}" ${done ? 'disabled' : ''}>
              ${done ? 'Надето' : 'Надеть'}
            </button>
          </div>
        `;
      })
      .join('');

    this.baseModalBody.innerHTML = `
      <div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;font-size:12.5px;">
        <span>Ресурсы: <b>🌾${state.inventory.grain} 🪵${state.inventory.wood} 🪨${state.inventory.stone} ✨${state.inventory.goldSeeds}</b></span>
        <button class="action-small green" data-act="citadel" ${cLvl >= 3 ? 'disabled' : ''}>
          ${cLvl >= 3 ? 'Цитадель МАКС (ур.3)' : `Улучшить Цитадель → ур.${cLvl + 1}`}
        </button>
      </div>
      <div class="section-label">Укрепления и постройки лагеря</div>
      <div class="struct-grid">${bHtml}</div>
      <div class="section-label">3D-Оружие (Когти и Шпоры)</div>
      <div class="struct-grid">${wHtml}</div>
      <div class="section-label">3D-Броня (Щиток, Нагрудник, Шлем-напёрсток)</div>
      <div class="struct-grid">${aHtml}</div>
    `;
  }

  private renderDiploModal(state: WorldState): void {
    const allIds: ClanId[] = ['ALPINE_SUN', 'BROOK_VALLEY', 'PINE_RIDGE', 'MATTERHORN_CREST'];
    const rivals = allIds.filter((id) => id !== state.localClanId);
    const sig = `${state.localClanId}-${state.inventory.grain}-${state.inventory.wood}-${state.inventory.goldSeeds}-${rivals.map((id) => `${id}:${state.clans[id].relation}:${Math.round(state.clans[id].trustScore)}:${Math.round(state.clans[id].baseHp)}:${state.clans[id].capturedBy ?? ''}:${state.humanClans.includes(id) ? 1 : 0}`).join('|')}`;
    if (sig === this.lastDiploSig) return;
    this.lastDiploSig = sig;

    const statusLabel = {
      WAR: 'ВОЙНА',
      NEUTRAL: 'НЕЙТРАЛИТЕТ',
      TRADE_PACT: 'ТОРГОВЫЙ ПАКТ',
      ALLIANCE: 'АЛЬЯНС',
    };
    const archLabel = {
      PLAYER: 'Игрок',
      MILITARIST: 'Милитаристы',
      TRADER: 'Торговцы',
      SABOTEUR: 'Диверсанты',
    };

    const cards = rivals
      .map((id) => {
        const c = state.clans[id];
        const captured = c.capturedBy !== null;
        return `
          <div class="clan-card" style="border-left:4px solid ${c.color};">
            <div class="clan-head">
              <span>${c.name} <small style="color:#9eb0c2;">(${state.humanClans.includes(id) ? `👤 Игрок: ${state.clanMeta[id]?.leaderName ?? ''}` : archLabel[c.archetype]})</small></span>
              <span class="status-pill status-${c.relation}">${captured ? 'ПОКОРЁН' : statusLabel[c.relation]}</span>
            </div>
            <div style="color:#cbd5e1;">Доверие: <b>${Math.round(c.trustScore)} / 100</b> · База HP: <b>${Math.round(c.baseHp)} / ${c.maxBaseHp}</b></div>
            <div class="btn-row">
              ${captured ? '<span style="color:#4ade80;">Клан под вашим контролем</span>' : `
                <button class="action-small green" data-act="alliance" data-clan="${id}" ${c.relation === 'ALLIANCE' ? 'disabled' : ''}>Альянс (4✨, дов.45+)</button>
                <button class="action-small blue" data-act="pact" data-clan="${id}" ${c.relation === 'TRADE_PACT' || c.relation === 'ALLIANCE' ? 'disabled' : ''}>Торг. пакт (3🌾1✨)</button>
                <button class="action-small blue" data-act="peace" data-clan="${id}" ${c.relation !== 'WAR' ? 'disabled' : ''}>Мир (4🌾2✨)</button>
                <button class="action-small red" data-act="war" data-clan="${id}" ${c.relation === 'WAR' ? 'disabled' : ''}>Война</button>
              `}
            </div>
            ${captured ? '' : `
            <div class="btn-row">
              <button class="action-small" data-act="trade1" data-clan="${id}" ${c.relation === 'WAR' ? 'disabled' : ''}>📦 Курьер: 4🌾 → 5✨</button>
              <button class="action-small" data-act="trade2" data-clan="${id}" ${c.relation === 'WAR' ? 'disabled' : ''}>📦 Курьер: 4🪵 → 5🪨</button>
              <button class="action-small red" data-act="intrigue" data-clan="${id}">🗡 Интрига (4✨)</button>
            </div>
            `}
          </div>
        `;
      })
      .join('');

    this.diploModalBody.innerHTML = `
      <div style="margin-bottom:10px;font-size:12px;color:#dbe7f3;">
        Авторитет: <b>${Math.round(state.authority)}%</b> · Ресурсы: <b>🌾${state.inventory.grain} 🪵${state.inventory.wood} 🪨${state.inventory.stone} ✨${state.inventory.goldSeeds}</b>
      </div>
      <div style="display:flex;flex-direction:column;gap:9px;">${cards}</div>
    `;
  }

  private buildMinimapBackground(): HTMLCanvasElement {
    const c = document.createElement('canvas');
    c.width = this.mapSize;
    c.height = this.mapSize;
    const ctx = c.getContext('2d')!;
    const img = ctx.createImageData(this.mapSize, this.mapSize);

    for (let py = 0; py < this.mapSize; py++) {
      const wz = (py / this.mapSize) * WORLD_SIZE - WORLD_HALF;
      for (let px = 0; px < this.mapSize; px++) {
        const wx = (px / this.mapSize) * WORLD_SIZE - WORLD_HALF;
        const bio = getBiomeInfo(wx, wz);
        let r = 82, g = 142, b = 64;
        if (bio.isWater) { r = 56; g = 162; b = 205; }
        else if (bio.isWheatField) { r = 212; g = 172; b = 68; }
        else if (bio.isPath) { r = 168; g = 138; b = 96; }
        else if (bio.snowFactor > 0.35) { r = 232; g = 240; b = 248; }
        else if (bio.rockFactor > 0.35) { r = 122; g = 128; b = 136; }
        const idx = (py * this.mapSize + px) * 4;
        img.data[idx] = r; img.data[idx + 1] = g; img.data[idx + 2] = b; img.data[idx + 3] = 255;
      }
    }
    ctx.putImageData(img, 0, 0);
    return c;
  }

  private worldToMap(wx: number, wz: number): { x: number; y: number } {
    return {
      x: ((wx + WORLD_HALF) / WORLD_SIZE) * this.mapSize,
      y: ((wz + WORLD_HALF) / WORLD_SIZE) * this.mapSize,
    };
  }

  private drawMinimap(state: WorldState): void {
    const ctx = this.minimapCtx;
    ctx.drawImage(this.minimapBg, 0, 0);

    for (const zone of state.clanZones) {
      const clan = state.clans[zone.id];
      const mp = this.worldToMap(zone.x, zone.z);
      const mr = (zone.radius / WORLD_SIZE) * this.mapSize;
      ctx.strokeStyle = clan.capturedBy === 'ALPINE_SUN' ? '#34d399' : zone.color;
      ctx.globalAlpha = 0.8;
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.arc(mp.x, mp.y, mr, 0, Math.PI * 2);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    const barnP = this.worldToMap(BARN_POS.x, BARN_POS.z);
    ctx.fillStyle = '#c85a3a';
    ctx.fillRect(barnP.x - 3, barnP.y - 3, 6, 6);

    for (const camp of state.camps) {
      const cp = this.worldToMap(camp.x, camp.z);
      ctx.fillStyle = '#ffd24d';
      ctx.strokeStyle = '#3d2400';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cp.x, cp.y, 4, 0, Math.PI * 2);
      ctx.fill();
      ctx.stroke();
    }

    for (const c of state.chickens) {
      if (c.role === 'PLAYER') continue;
      const p = this.worldToMap(c.x, c.z);
      ctx.fillStyle =
        c.role === 'COURIER' ? '#ffe066' :
        c.role === 'ALLY' ? '#34d399' :
        c.role === 'CLAN_UNIT' && c.clanId ? state.clans[c.clanId].color :
        c.role === 'BULLY' ? '#ff4747' : '#ffffff';
      ctx.beginPath();
      ctx.arc(p.x, p.y, c.role === 'COURIER' ? 3.5 : c.role === 'BULLY' ? 3.0 : 2.1, 0, Math.PI * 2);
      ctx.fill();
    }

    const player = state.chickens.find((c) => c.id === state.localPlayerId) ?? state.chickens[0];
    const pp = this.worldToMap(player.x, player.z);
    ctx.save();
    ctx.translate(pp.x, pp.y);
    ctx.rotate(-player.yaw);
    ctx.fillStyle = '#ffe159';
    ctx.strokeStyle = '#1b1b1b';
    ctx.lineWidth = 1.2;
    ctx.beginPath();
    ctx.moveTo(0, -5); ctx.lineTo(3.8, 4); ctx.lineTo(0, 2); ctx.lineTo(-3.8, 4);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();
  }

  public update(
    state: WorldState,
    cameraYaw: number,
    promptScreen: { visible: boolean; x: number; y: number },
    inGame = true,
  ): void {
    if (!inGame) {
      this.hatchOverlay.classList.add('hidden');
      this.gameplayHud.classList.add('hidden');
      return;
    }

    const isHatching = state.phase === 'HATCHING';
    this.hatchOverlay.classList.toggle('hidden', !isHatching);
    this.gameplayHud.classList.toggle('hidden', isHatching);

    if (isHatching) {
      const pct = Math.min(100, (state.hatchProgress / state.hatchTarget) * 100);
      this.hatchFill.style.width = `${pct}%`;
      this.hatchCount.textContent = `${state.hatchProgress} / ${state.hatchTarget}`;
      return;
    }

    const player = state.chickens.find((c) => c.id === state.localPlayerId) ?? state.chickens[0];
    this.heroNameEl.textContent = player.name;
    const stageNames = { CHICK: 'Цыплёнок', JUVENILE: 'Подросток', LEADER: 'Вожак', EMPEROR: '👑 Император' };
    this.stageBadge.textContent = stageNames[player.growthStage];

    // Active Alpine World Event Banner (dirty-checked!)
    const ev = state.worldEvent;
    if (ev) {
      const rem = Math.max(0, Math.ceil(ev.remaining));
      const eSig = `${ev.id}:${rem}`;
      if (eSig !== this.lastEventSig) {
        this.lastEventSig = eSig;
        const icon = ev.type === 'GOLDEN_HARVEST' ? '🌾' : ev.type === 'HAWK_SHADOW' ? '🦅' : '🛡';
        this.eventBanner.className = `event-banner event-${ev.type}`;
        this.eventBanner.innerHTML = `<span>${icon}</span><div><b>${ev.title}</b> · <span style="opacity:0.88">${ev.subtitle}</span></div><span class="event-banner-timer">${rem}с</span>`;
      }
    } else if (this.lastEventSig !== '') {
      this.lastEventSig = '';
      this.eventBanner.className = 'event-banner hidden';
    }

    this.mpBadgeEl.classList.toggle('hidden', !state.isMultiplayer);
    if (state.isMultiplayer) {
      this.mpBadgeEl.textContent = `🌐 ${this.roomCode} · ${state.humanClans.length}/4`;
    }
    this.chatWrap.classList.toggle('hidden', !state.isMultiplayer);

    // Incoming PvP Offer popups
    const incoming = state.pendingOffers.filter((o) => o.toClan === state.localClanId);
    const oSig = incoming.map((o) => o.id).join(',');
    if (oSig !== this.lastOfferSig) {
      this.lastOfferSig = oSig;
      this.offerStack.innerHTML = incoming
        .map((o) => {
          const text =
            o.kind === 'ALLIANCE'
              ? `Предлагает АЛЬЯНС кланов!`
              : `Бартер: ${o.offerAmount} ${o.offerType} ↔ ${o.receiveAmount} ${o.receiveType}`;
          return `
            <div class="panel offer-card">
              <div style="font-weight:800;color:#ffe69b;margin-bottom:3px;">📨 ${o.fromName}</div>
              <div style="font-size:11.5px;color:#dce6f0;margin-bottom:7px;">${text}</div>
              <div style="display:flex;gap:6px;justify-content:center;">
                <button class="action-small green" data-offer="${o.id}" data-accept="1">[Принять]</button>
                <button class="action-small red" data-offer="${o.id}" data-accept="0">[Отклонить]</button>
              </div>
            </div>
          `;
        })
        .join('');
    }

    // Clan chat log
    const cSig = state.chatMessages.map((m) => m.id).join(',');
    if (cSig !== this.lastChatSig) {
      this.lastChatSig = cSig;
      this.chatLog.innerHTML = state.chatMessages
        .slice(-12)
        .map((m) => {
          const col = state.clans[m.clanId]?.color ?? '#f5b942';
          return `<div class="chat-line"><b style="color:${col};">${m.sender}:</b> ${m.text}</div>`;
        })
        .join('');
      this.chatLog.scrollTop = this.chatLog.scrollHeight;
    }

    const allies = state.chickens.filter((c) => c.role === 'ALLY');
    const hpR = Math.round(player.hp);
    const huR = Math.round(player.hunger);
    const stR = Math.round(player.stamina);
    const authR = Math.round(state.authority);
    const q = state.quest;
    const statsSig = `${player.name}|${player.growthStage}|${hpR}/${player.maxHp}|${huR}/${player.maxHunger}|${stR}/${player.maxStamina}|${authR}|${player.weaponTier}|${player.armorTier}|${state.inventory.grain}|${state.inventory.wood}|${state.inventory.stone}|${state.inventory.goldSeeds}|${allies.length}|${q.currentStep}|${q.completedAllOnboarding ? 1 : 0}|${Math.floor(q.progress)}/${q.target}|${q.bullyResolved ? 1 : 0}`;
    if (statsSig !== this.lastStatsSig) {
      this.lastStatsSig = statsSig;
      this.hpFill.style.width = `${(player.hp / player.maxHp) * 100}%`;
      this.hpVal.textContent = String(hpR);
      this.hungerFill.style.width = `${(player.hunger / player.maxHunger) * 100}%`;
      this.hungerVal.textContent = String(huR);
      this.staminaFill.style.width = `${(player.stamina / player.maxStamina) * 100}%`;
      this.staminaVal.textContent = String(stR);

      this.authorityVal.textContent = `👑 Авторитет: ${authR}%`;
      this.gearLine.textContent = `⚔${player.weaponTier} · 🛡${player.armorTier}`;

      this.questStep.textContent = q.completedAllOnboarding ? '4 Клана · Цели победы' : `Текущая цель · ${q.stepIndex} / 4`;
      this.questTitle.textContent = q.title;
      this.questDesc.textContent = q.description;
      this.questCounter.textContent = q.currentStep === 'DEAL_WITH_BULLY' ? (q.bullyResolved ? 'Готово' : 'Укрытие / Бой') : `${Math.floor(q.progress)} / ${q.target}`;
      this.questFill.style.width = `${Math.min(100, (q.progress / Math.max(1, q.target)) * 100)}%`;

      this.resGrain.textContent = String(state.inventory.grain);
      this.resWood.textContent = String(state.inventory.wood);
      this.resStone.textContent = String(state.inventory.stone);
      this.resGold.textContent = String(state.inventory.goldSeeds);
      this.resFlock.textContent = String(1 + allies.length);
    }

    const vSig = `${state.victory.military}|${state.victory.diplomaticAllies}|${state.victory.goldSeeds}|${state.victory.citadelLevel}`;
    if (vSig !== this.lastVictorySig) {
      this.lastVictorySig = vSig;
      this.victoryStrip.innerHTML = `<span>⚔ ${state.victory.military}/3</span><span>🤝 ${state.victory.diplomaticAllies}/2</span><span>✨ ${state.victory.goldSeeds}/500 · Ц${state.victory.citadelLevel}</span>`;
    }

    // Flock Loyalty Panel
    this.flockCard.classList.toggle('hidden', allies.length === 0);
    if (allies.length > 0) {
      this.flockHead.textContent = `${allies.length} / ${state.maxFlockSize}`;
      const fSig = allies.map((a) => `${a.id}:${Math.round(a.loyalty)}`).join(',');
      if (fSig !== this.lastFlockSig) {
        this.lastFlockSig = fSig;
        this.flockList.innerHTML = allies
          .map((a) => {
            const pct = Math.round(a.loyalty);
            const low = pct < 35;
            return `
              <div class="flock-row ${low ? 'warn' : ''}">
                <span>${low ? '⚠ ' : ''}${a.name}</span>
                <div class="loyalty-track"><div class="loyalty-fill ${low ? 'low' : ''}" style="width:${pct}%"></div></div>
                <span>${pct}%</span>
              </div>
            `;
          })
          .join('');
      }
    }

    // Active tactical order button
    this.orderBtns.forEach((b) => b.classList.toggle('active', b.dataset.order === state.flockOrder));

    // Compass & Time
    if (state.beacon) {
      const dx = state.beacon.x - player.x;
      const dz = state.beacon.z - player.z;
      const dist = Math.round(Math.hypot(dx, dz));
      const relDeg = ((cameraYaw - Math.atan2(-dx, -dz)) * 180) / Math.PI;
      this.compassArrow.style.transform = `rotate(${relDeg}deg)`;
      this.compassDist.textContent = `${dist} м · ${state.beacon.label}`;
    } else {
      this.compassDist.textContent = 'Долина свободна!';
    }

    const tod = state.timeOfDay;
    if (tod >= 0.2 && tod < 0.38) this.timeLabel.textContent = '🌅 Утро';
    else if (tod >= 0.38 && tod < 0.65) this.timeLabel.textContent = '☀ Полдень';
    else if (tod >= 0.65 && tod < 0.82) this.timeLabel.textContent = '🌇 Закат';
    else this.timeLabel.textContent = '🌙 Ночь';

    this.camBtn.textContent = state.cameraMode === 'STRATEGIST' ? '[V] Стратег' : '[V] Экшен';
    this.camBtn.classList.toggle('active', state.cameraMode === 'STRATEGIST');

    if (state.activePrompt && promptScreen.visible) {
      this.worldPrompt.classList.remove('hidden', 'accent-red', 'accent-green');
      if (state.activePrompt.accent === 'red') this.worldPrompt.classList.add('accent-red');
      if (state.activePrompt.accent === 'green') this.worldPrompt.classList.add('accent-green');
      this.wpKey.textContent = state.activePrompt.key;
      this.wpLabel.textContent = state.activePrompt.label;
      this.worldPrompt.style.left = `${promptScreen.x}px`;
      this.worldPrompt.style.top = `${promptScreen.y}px`;
    } else {
      this.worldPrompt.classList.add('hidden');
    }

    const nowMs = performance.now();
    if ((this.baseOpen || this.diploOpen) && nowMs - this.lastModalAt >= 160) {
      this.lastModalAt = nowMs;
      if (this.baseOpen) this.renderBaseModal(state);
      if (this.diploOpen) this.renderDiploModal(state);
    }

    // Victory modal
    const showVictory = state.victory.achieved !== null && !state.victory.dismissed;
    this.victoryModal.classList.toggle('hidden', !showVictory);
    if (showVictory) {
      const vNames = {
        MILITARY: 'Военная победа — все 3 вражеских клана покорены!',
        DIPLOMATIC: 'Дипломатическая победа — Великий Альпийский Альянс!',
        ECONOMIC: 'Экономическая победа — 500 Золотых семян и Цитадель ур.3!',
      };
      this.victoryBody.textContent = vNames[state.victory.achieved!];
    }

    const sig = state.toasts.map((t) => t.id).join(',');
    if (sig !== this.lastToastSig) {
      this.lastToastSig = sig;
      this.toastStack.innerHTML = state.toasts
        .map(
          (t) => `<div class="toast ${t.accent}"><div class="toast-title">${t.title}</div><div class="toast-sub">${t.subtitle}</div></div>`,
        )
        .join('');
    }

    if (nowMs - this.lastMinimapAt >= 80) {
      this.lastMinimapAt = nowMs;
      this.drawMinimap(state);
    }
  }
}
