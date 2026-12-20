import type { GameState, PointReason } from '../game/types'
import type { FootworkPoint } from '../character/footwork'
import type { BodyState, Footwork, PlayerState, ShotAim } from '../character/types'
import type { ShotDirection, ShotType } from '../character/shotSynthesis'
import { RACKETS, SHOT_NAMES, SHOT_ORDER, charge01 } from '../character/stroke'
import { rhythmLabel } from '../character/rhythm'
import { getMatchPoint } from '../game/match'
import { PERSONAS, getPersona, type PersonaId } from '../ai/personas'
import { getLegalShots } from '../ai/tactical'
import type { ShotOpportunity } from '../character/interception'
import type { GamepadStatus } from '../input/gamepad'
import './ui.css'
import './touchControls.css'

export interface SessionOptions {
  mode: 'training' | 'match'
  aiVsAi: boolean
  persona: PersonaId
  difficulty: 'easy' | 'medium' | 'hard'
  style: 'attacker' | 'rally' | 'placement'
  loadout: 'balanced' | 'power' | 'control'
}

interface PlayCallbacks {
  start: (options: SessionOptions) => void
  pause: () => void
  restart: () => void
  nextSet: () => void
  menu: () => void
  record: () => void
  sound: (enabled: boolean) => void
  prediction: (enabled: boolean) => void
}

const FOOTWORK: Record<Footwork, string> = {
  ready: '准备', start: '启动', chasse: '并步', cross: '交叉步',
  lunge: '跨步', retreat: '后退', recover: '回位',
}
const FOOTWORK_POINT: Record<FootworkPoint, string> = {
  'front-left': '左前场', 'front-right': '右前场',
  'mid-left': '左中场', 'mid-right': '右中场',
  'back-left': '左后场', 'back-right': '右后场',
}
const BODY_PHASE: Record<BodyState['phase'], string> = {
  grounded: '站稳', loading: '蓄力', airborne: '腾空', landing: '落地恢复',
}
const BODY_ACTION: Record<NonNullable<BodyState['action']>, string> = { jump: '起跳', scissor: '蹬转' }
const SHOT_CONTROLS: Record<ShotType, { key: string; condition: string }> = {
  CLEAR: { key: 'J', condition: '高点 / 中高力度' },
  DROP: { key: 'L', condition: '下压 / 轻力度' },
  SMASH: { key: 'L', condition: '头顶高点 / 强力度' },
  DRIVE: { key: 'K', condition: '平击方向' },
  NET_DROP: { key: 'L', condition: '网前低球 / 轻力度' },
  LIFT: { key: 'J', condition: '低手来球' },
}

/** 球路配色：环上圆键、桌面球路条与"可打"高亮共用一套，一眼分辨球路家族。 */
const SHOT_ACCENTS: Record<ShotType, string> = {
  CLEAR: '#e4f279', DROP: '#7ee8b2', SMASH: '#ff7a6b', DRIVE: '#6fd8ff', NET_DROP: '#b39bff', LIFT: '#ffcf6b',
}

/**
 * 力量条视图（纯函数，便于单测）：蓄力中按按住时长上涨，出拍后停在本次实际力量 swing.charge01 上，
 * 挥拍结束回到 ready 就熄灭。UI 只负责把这三个字段写进 DOM。
 */
export function chargeView(swing: PlayerState['swing'] | undefined): { active: boolean; value: number; label: string } {
  if (!swing || swing.phase === 'ready') return { active: false, value: 0, label: '力量' }
  const value = swing.phase === 'preparing' ? charge01(swing.elapsed) : swing.charge01
  return { active: true, value, label: `${swing.phase === 'preparing' ? '蓄力' : swing.phase === 'queued' ? '已准备' : '力量'} ${Math.round(value * 100)}%` }
}

/** 触屏瞄准读数（纯函数）：把连续落点翻译成拇指能读的一句话，写在瞄准区上方。 */
export function aimReadoutView(shot: ShotType, aim: ShotAim): string {
  const lateral = Math.abs(aim.lateral) < 0.02 ? '中路' : `${aim.lateral < 0 ? '左路' : '右路'} ${Math.round(Math.abs(aim.lateral) * 100)}%`
  const depth = aim.depth <= 0.02 ? '标准深度' : `深 ${Math.round(aim.depth * 100)}%`
  return `${SHOT_NAMES[shot]} · ${lateral} · ${depth}`
}

export function rhythmReadoutView(player: PlayerState | null | undefined): { grade: string; label: string; streak: number; score: number } {
  const rhythm = player?.rhythm
  if (!rhythm) return { grade: 'ready', label: '等待节拍', streak: 0, score: 0 }
  return { grade: rhythm.grade, label: rhythmLabel(rhythm.grade), streak: rhythm.streak, score: rhythm.score }
}

/** 得分横幅文案（纯函数）：得分方与失分方口径和记分牌一致。 */
export function pointBannerView(point: GameState['lastPoint'], names: readonly [string, string] = ['你', '对手']): { side: 'home' | 'away'; title: string; reason: string } | null {
  if (!point) return null
  const own = point.winner === 0
  const winner = names[point.winner]
  const loser = names[point.winner === 0 ? 1 : 0]
  return {
    side: own ? 'home' : 'away',
    title: `${winner}得分`,
    reason: `${point.reason === 'in' ? '' : loser}${POINT_REASON[point.reason]}`,
  }
}

/** 触屏三方向输入：力度和击球高度决定实际技术球路。 */
export const TOUCH_DIRECTIONS: readonly ShotDirection[] = ['up', 'down', 'flat']
const DIRECTION_LABELS: Record<ShotDirection, string> = { up: '高远 / 挑球', down: '下压', flat: '平抽' }
const DIRECTION_ACCENTS: Record<ShotDirection, string> = { up: '#e4f279', down: '#ff7a6b', flat: '#6fd8ff' }
/** 触屏状态行是漂浮的短促 toast：文案最后一次变化之后这么久开始淡出。 */
const TOAST_MS = 2600
const POINT_REASON: Record<PointReason, string> = {
  in: '球落界内', out: '击球出界', net: '触网失分', service: '发球违例',
}
const DIFFICULTY_NOTES: Record<SessionOptions['difficulty'], string> = {
  easy: '入门节奏，先找到移动与挥拍的时机。',
  medium: '常规对抗，在回球稳定与主动进攻之间取舍。',
  hard: '更紧凑的对抗，提前判断来球并及时回位。',
}
const STYLE_NOTES: Record<SessionOptions['style'], string> = {
  attacker: '进攻型 · 寻找高点击球，压缩你的回球时间。',
  rally: '相持型 · 用连续回球和深度考验你的耐心。',
  placement: '落点型 · 调动前后场，让每一步都有目的。',
}
const LOADOUT_NOTES: Record<SessionOptions['loadout'], string> = {
  balanced: '均衡拍：出球、准备与回拍折中，适合熟悉全套球路。',
  power: '头重拍：出球更有力，但引拍与回拍更慢，甜区更小。',
  control: '轻快拍：准备与回拍更快，甜区更宽容，但出球力量较低。',
}

type DialogKind = 'menu' | 'paused' | 'set_end' | 'match_end' | null

/** Chromium installation event; retained until the menu's install button is pressed. */
interface InstallPromptEvent extends Event {
  prompt(): Promise<void>
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>
}

export interface PlayUIOptions {
  /** 触屏设备：挂载虚拟摇杆 / 击球按钮，并把键盘提示替换为触屏说明。 */
  touch?: boolean
  /** 显示手柄连接和技术动作提示。 */
  gamepad?: boolean
}

/** Owns DOM only. Session changes, audio, prediction and recording belong to the caller. */
export function createPlayUI(callbacks: PlayCallbacks, options: PlayUIOptions = {}): {
  update(state: GameState, opportunity?: ShotOpportunity | null): void
  showMenu(): void
  setRecording(recording: boolean): void
  setGamepadStatus(status: GamepadStatus): void
  /** 触屏操作层的容器；桌面设备下同样存在但隐藏，供键盘路径忽略。 */
  touchRoot: HTMLElement
  destroy(): void
} {
  const touch = options.touch === true
  const root = document.createElement('div')
  root.id = 'play-ui'
  root.className = 'play-ui'
  if (touch) root.dataset.input = 'touch'
  if (options.gamepad) root.dataset.gamepad = 'false'
  root.innerHTML = `
    <div class="play-hud" data-ui="hud" hidden>
      <div class="play-vignette" aria-hidden="true"></div>
      <div class="play-court-brand" aria-hidden="true"><b>RALLY / ARENA</b><span>羽毛球 · 单人竞技</span></div>
      <div class="play-shot-cue" data-ui="shot-cue" data-active="false"><b data-ui="shot-cue-title"></b><span data-ui="shot-cue-note"></span></div>
      <div class="play-impact-readout" data-ui="impact" data-active="false" aria-hidden="true"></div>
      <aside class="play-gamepad-hud" data-ui="gamepad-hud" data-connected="false" aria-live="polite">
        <div><span class="play-eyebrow">GAMEPAD LINK</span><strong data-ui="gamepad-status">未连接</strong></div>
        <div class="play-gamepad-buttons" aria-label="手柄操作提示">
          <b data-pad-button="LB">LB</b><b data-pad-button="X">X</b><b data-pad-button="Y">Y</b><b data-pad-button="B">B</b><b data-pad-button="A">A</b><b data-pad-button="START">＋</b>
        </div>
        <small data-ui="gamepad-last">左摇杆移动 · 右摇杆瞄准 · X 高远 · Y 平抽 · B 下压 · A 起跳 / 发球</small>
      </aside>
      <header class="play-scoreboard" aria-label="比赛记分牌">
        <div class="play-score-top">
          <span class="play-eyebrow" data-ui="mode-label">单打比赛</span>
          <span class="play-badge" data-ui="match-badge" hidden></span>
        </div>
        <div id="score-overlay" class="play-score"><span><span data-ui="home-name">你</span> <strong data-ui="home-score">0</strong></span><i aria-hidden="true">:</i><span><strong data-ui="away-score">0</strong> <span data-ui="away-name">对手</span></span></div>
        <div id="set-overlay" class="play-set-score">局比分 0 : 0 · 第 1 局</div>
        <div class="play-score-meta"><span data-ui="server">你发球 · 右区</span><span class="play-rally" id="rally-overlay" data-heat="0">本回合 0 拍</span></div>
        <div class="play-charge" data-ui="charge" data-active="false"><span data-ui="charge-label">力量</span><i aria-hidden="true"><b data-ui="charge-fill"></b></i></div>
      </header>
      <div class="play-point-banner" data-ui="point-banner" data-active="false" data-side="home" aria-hidden="true"><strong data-ui="point-title"></strong><span data-ui="point-reason"></span></div>
      <div class="play-flash" data-ui="flash" data-active="false" data-side="home" aria-hidden="true"></div>
      <nav class="play-tools" aria-label="比赛工具">
        <button type="button" data-ui="pause" title="暂停比赛（Esc）">暂停 <small>Esc</small></button>
        <button type="button" data-ui="menu">菜单</button>
        <button type="button" data-ui="sound" aria-pressed="true">声音 开</button>
        <button type="button" data-ui="prediction" aria-pressed="false" disabled title="仅训练模式可用">预测 关</button>
        <button type="button" data-ui="record" aria-pressed="false" title="手动开始或停止录像">开始录像</button>
      </nav>
      <aside class="play-training" data-ui="training" aria-labelledby="play-training-title" hidden>
        <div class="play-eyebrow">PRACTICE / 05</div>
        <h2 id="play-training-title">把基本功连起来</h2>
        <ol class="play-tasks">
          <li data-task="0"><span class="play-task-index">01</span><span><kbd data-ui="move-key">WASD</kbd> 移动</span><span class="play-task-state">待完成</span></li>
          <li data-task="1"><span class="play-task-index">02</span><span><kbd data-ui="serve-key">Space</kbd> 发球</span><span class="play-task-state">待完成</span></li>
          <li data-task="2"><span class="play-task-index">03</span><span>任意击球键接一拍</span><span class="play-task-state">待完成</span></li>
          <li data-task="3"><span class="play-task-index">04</span><span>连续多拍 ≥ 6</span><span class="play-task-state">待完成</span></li>
          <li data-task="4"><span class="play-task-index">05</span><span>打出 6 种球路</span><span class="play-task-state">待完成</span></li>
        </ol>
        <p data-ui="training-summary">最长 0 拍 · 球路 0 / 6</p>
        <p class="play-training-note">先到位再起跳，高点按击球键。空中不能二次起跳，落地要恢复。预测标记仅作落点参考。</p>
      </aside>
      <footer id="play-console" class="play-console">
        <div id="status" class="play-feedback" role="status" aria-live="polite" aria-atomic="true"><strong data-ui="status-title">准备上场</strong><span data-ui="feedback">提前到位，留出引拍时间。</span></div>
        <div class="play-player-readout">
          <div class="play-stamina"><label for="play-stamina">体力 <span data-ui="stamina-value">100%</span></label><progress id="play-stamina" max="100" value="100">100%</progress></div>
          <div class="play-technique"><span data-ui="footwork">步法 · 准备</span><span data-ui="grip">握拍 · 正手</span><span data-ui="body">身体 · 站稳</span><span data-ui="aim">落点 · 中路 / 标准深度</span></div>
        </div>
        <ol class="play-shots" data-ui="shots" aria-label="J 高远或挑球；K 平抽；L 下压"></ol>
        <div class="play-contact-window" data-ui="contact-window" hidden><strong>接球时机</strong><span data-ui="legal-shots">等待发球</span><small>可提前准备球路 · 接球圈指示站位</small></div>
        <div class="play-key-hints" aria-label="键盘操作">
          <span><kbd>W A S D</kbd> 移动</span><span><kbd>J K L</kbd> 击球 / 发球</span><span><kbd>Space</kbd> 起跳 / 发球</span><span><kbd>Q</kbd> 蹬转</span><span>击球按住蓄力 · <kbd>WASD</kbd> 定方向 · 松开出拍</span><span><kbd>Esc</kbd> 暂停</span>
          <span><kbd>Space</kbd> → <kbd>L</kbd> 跳杀</span><span><kbd>Q</kbd> → <kbd>L</kbd> 蹬转杀</span><span><kbd>Shift + J</kbd> 滑板高远</span><span><kbd>Shift + K</kbd> 切削吊球</span>
        </div>
      </footer>
      <p class="play-mobile-hint">小窗口建议横屏或全屏游玩；键盘操作不受影响。</p>
      <div class="play-touch" data-ui="touch" aria-label="触屏操作">
        <div class="play-touch-stick-zone" data-touch="stick-zone" aria-label="左下区域滑动移动，推满冲刺"></div>
        <div class="play-touch-stick" data-touch="stick" role="group" aria-label="移动摇杆">
          <span class="play-touch-stick-ring" aria-hidden="true"></span>
          <i class="play-touch-stick-knob" data-touch="stick-knob" aria-hidden="true"></i>
        </div>
        <button type="button" class="play-touch-pause" data-touch="action" data-action="pause" aria-label="暂停比赛">暂停</button>
        <div class="play-touch-shoot">
          <div class="play-touch-rhythm" data-ui="touch-rhythm" data-grade="ready">
            <span data-ui="rhythm-label">节拍 · 等待节拍</span>
            <i aria-hidden="true"><b data-ui="rhythm-meter"></b><em data-ui="rhythm-beat"></em></i>
            <small data-ui="rhythm-streak">连续 0 拍</small>
          </div>
          <div class="play-touch-charge" data-ui="touch-charge"></div>
          <span class="play-touch-readout" data-ui="touch-aim-readout" aria-hidden="true">按住拖动瞄准</span>
          <div class="play-touch-actions">
            <button type="button" class="play-touch-jump" data-touch="jump" aria-label="起跳，按住不放是蹬转">起跳<small>按住蹬转</small></button>
            <div class="play-touch-shots" data-touch="shots" data-ui="touch-shots" role="group"
              aria-label="上挑或高远、下压、平抽；按住蓄力，拖动调落点，松手击球">
            </div>
          </div>
        </div>
      </div>
    </div>
    <div class="play-modal-layer" data-ui="layer">
      <section class="play-menu" data-ui="menu-dialog" role="dialog" aria-modal="true" aria-labelledby="play-menu-title" aria-describedby="play-menu-description" tabindex="-1">
        <header class="play-menu-masthead"><span>RALLY ARENA</span><span>羽毛球单打</span><span>PLAY THE NEXT SHOT</span></header>
        <div class="play-install" data-ui="install-panel" hidden>
          <button type="button" class="play-button-quiet" data-ui="install">手机安装方法</button>
          <p data-ui="install-note" role="status">安装到主屏幕 · 首次联网加载后可离线游玩</p>
        </div>
        <div class="play-menu-grid">
          <div class="play-editorial">
            <p class="play-eyebrow">READ. MOVE. STRIKE.</p>
            <h1 id="play-menu-title">掌控回合<span>。</span><br>一拍制胜</h1>
            <p id="play-menu-description" class="play-lead">拉开角度，制造机会，高点杀球。<br class="play-desktop-break">下一拍，由你决定。</p>
            <div class="play-court-sketch" aria-hidden="true"><span></span><i></i><b>01</b></div>
            <div class="play-editorial-note"><span>三种方向 / 六种自动球路</span><p>按方向挥拍，按住蓄力、拖动瞄准。<br>力度和击球点会决定实际球路。</p></div>
          </div>
          <div class="play-setup">
            <div class="play-section-heading"><h2>设定你的球局</h2><span>SESSION SETUP</span></div>
            <div class="play-select-row">
              <div class="play-field"><label for="play-difficulty">01 / AI 难度</label><select id="play-difficulty" aria-describedby="play-difficulty-note"><option value="easy">入门 · EASY</option><option value="medium" selected>标准 · MEDIUM</option><option value="hard">挑战 · HARD</option></select></div>
              <div class="play-field"><label for="play-style">02 / AI 战术风格</label><select id="play-style" aria-describedby="play-style-note"><option value="attacker">进攻型</option><option value="rally" selected>相持型</option><option value="placement">落点型</option></select></div>
            </div>
            <div class="play-option-notes"><p id="play-difficulty-note"></p><p id="play-style-note"></p></div>
            <div class="play-field"><label for="play-persona">03 / 客队 AI 球手</label><select id="play-persona" aria-describedby="play-persona-note"></select></div>
            <div class="play-persona-note"><p id="play-persona-note"></p></div>
            <div class="play-field"><label for="play-loadout">04 / 球拍配置</label><select id="play-loadout" aria-describedby="play-loadout-note play-equipment-disclaimer"><option value="balanced">均衡拍 / BALANCED</option><option value="power">头重拍 / POWER</option><option value="control">轻快拍 / CONTROL</option></select></div>
            <div class="play-equipment-note"><p id="play-loadout-note"></p><span data-ui="racket-spec"></span><p id="play-equipment-disclaimer">三种配置各有取舍，并非强弱等级。参数为简化模拟，不是精密器材标定。</p></div>
            <div class="play-mode-actions">
              <button type="button" class="play-mode-button play-button-primary" data-ui="start-training"><span>热身训练 <b aria-hidden="true">↗</b></span><small>熟悉接球节奏 · 落点预测 · 三种方向</small></button>
              <button type="button" class="play-mode-button play-button-paper" data-ui="start-match"><span>人机比赛 <b aria-hidden="true">↗</b></span><small>三局两胜 · 21 分制 · 决胜到最后一拍</small></button>
              <button type="button" class="play-mode-button play-button-quiet" data-ui="start-ai-match"><span>AI 对战观赛 <b aria-hidden="true">↗</b></span><small>双方自动比赛 · 可暂停、重开与查看比分</small></button>
            </div>
          </div>
        </div>
        <footer class="play-menu-footer">
          <div class="play-menu-controls" data-ui="keyboard-controls"><span><kbd>WASD</kbd> 移动 <kbd>Space</kbd> 起跳 <kbd>Q</kbd> 蹬转</span><span>击球：<kbd>J</kbd> 高远 / 挑球 <kbd>K</kbd> 平抽 <kbd>L</kbd> 下压</span><span>按住蓄力，松开击球；<kbd>WASD</kbd> 调落点 · <kbd>Space → L</kbd> 跳杀 <kbd>Q → L</kbd> 蹬转杀</span></div>
          <p class="play-keyboard-note">力度与击球点会自动选择高远、挑球、放网、吊球或杀球；左右拖动调整落点。</p>
          <p class="play-keyboard-note">金色接球圈是杀球机会；移动到位后按 L，Space 起跳可提高击球点。支持键盘和触屏。</p>
          <div class="play-touch-controls" data-ui="touch-controls">
            <span>左下区域滑动移动：轻推慢走、推满冲刺，松手回位</span><span>右侧上挑 / 高远、下压、平抽三个方向</span><span>按住蓄力，拖动调整落点，松手击球</span><span>起跳键：轻点起跳 / 发球，长按蹬转；右上角暂停</span>
          </div>
        </footer>
      </section>
      <section class="play-break-dialog" data-ui="break-dialog" role="dialog" aria-modal="true" aria-labelledby="play-break-title" aria-describedby="play-break-description" tabindex="-1" hidden>
        <p class="play-eyebrow" data-ui="break-eyebrow">TAKE A BREATH</p>
        <h2 id="play-break-title">暂停一下</h2>
        <p id="play-break-description">比赛已暂停，准备好后继续。</p>
        <div class="play-result-score" data-ui="result-score"></div>
        <table class="play-results" data-ui="results"><caption>本场实际局分</caption><thead><tr><th scope="col">局次</th><th scope="col" data-ui="result-home-name">你</th><th scope="col" data-ui="result-away-name">对手</th></tr></thead><tbody data-ui="result-rows"></tbody></table>
        <p class="play-result-point" data-ui="result-point"></p>
        <div class="play-pause-settings" data-ui="pause-settings" aria-label="声音 / 预测 / 录像"></div>
        <div class="play-dialog-actions"><button type="button" class="play-button-primary" data-ui="resume">继续比赛 <small>Esc</small></button><button type="button" class="play-button-primary" data-ui="next-set" hidden>开始下一局</button><button type="button" class="play-button-paper" data-ui="restart">重新开始</button><button type="button" class="play-button-quiet" data-ui="return-menu">返回菜单</button></div>
        <p class="play-dialog-note" data-ui="dialog-note">重新开始将清空本场进度。</p>
      </section>
    </div>`
  document.body.append(root)

  function element<T extends HTMLElement = HTMLElement>(selector: string): T {
    const node = root.querySelector<T>(selector)
    if (!node) throw new Error(`Missing play UI element: ${selector}`)
    return node
  }
  const ui = <T extends HTMLElement = HTMLElement>(name: string) => element<T>(`[data-ui="${name}"]`)
  const hud = ui('hud')
  const layer = ui('layer')
  const menuDialog = ui('menu-dialog')
  const breakDialog = ui('break-dialog')
  const difficulty = element<HTMLSelectElement>('#play-difficulty')
  const style = element<HTMLSelectElement>('#play-style')
  const loadout = element<HTMLSelectElement>('#play-loadout')
  const personaSelect = element<HTMLSelectElement>('#play-persona')
  for (const persona of PERSONAS) {
    const option = document.createElement('option')
    option.value = persona.id
    option.textContent = `${persona.name} · ${persona.tagline}`
    personaSelect.append(option)
  }
  const awayName = ui('away-name')
  const homeName = ui('home-name')
  const resultHomeName = ui('result-home-name')
  const resultAwayName = ui('result-away-name')
  const homeScore = ui('home-score')
  const awayScore = ui('away-score')
  const setScore = element('#set-overlay')
  const rally = element('#rally-overlay')
  const modeLabel = ui('mode-label')
  const server = ui('server')
  const trainingPanel = ui('training')
  const trainingSummary = ui('training-summary')
  const contactWindow = ui('contact-window')
  const legalShotsText = ui('legal-shots')
  const statusTitle = ui('status-title')
  const feedback = ui('feedback')
  const footwork = ui('footwork')
  const grip = ui('grip')
  const body = ui('body')
  const aim = ui('aim')
  const stamina = element<HTMLProgressElement>('#play-stamina')
  const staminaBlock = stamina.closest<HTMLElement>('.play-stamina')!
  const staminaValue = ui('stamina-value')
  const consolePanel = element('#play-console')
  const matchBadge = ui('match-badge')
  const chargePanel = ui('charge')
  const chargeFill = ui('charge-fill')
  const chargeLabel = ui('charge-label')
  const pointBanner = ui('point-banner')
  const pointTitle = ui('point-title')
  const pointReason = ui('point-reason')
  const flash = ui('flash')
  const gamepadHud = ui('gamepad-hud')
  const gamepadStatus = ui('gamepad-status')
  const gamepadLast = ui('gamepad-last')
  const pauseButton = ui<HTMLButtonElement>('pause')
  const soundButton = ui<HTMLButtonElement>('sound')
  const predictionButton = ui<HTMLButtonElement>('prediction')
  const recordButton = ui<HTMLButtonElement>('record')
  const resumeButton = ui<HTMLButtonElement>('resume')
  const nextSetButton = ui<HTMLButtonElement>('next-set')
  const restartButton = ui<HTMLButtonElement>('restart')
  const breakTitle = element('#play-break-title')
  const breakDescription = element('#play-break-description')
  const breakEyebrow = ui('break-eyebrow')
  const resultScore = ui('result-score')
  const resultTable = ui('results')
  const resultPoint = ui('result-point')
  const dialogNote = ui('dialog-note')
  const taskRows = Array.from(root.querySelectorAll<HTMLElement>('[data-task]'))
  const taskLabels = taskRows.map(row => row.querySelector<HTMLElement>('.play-task-state')!)
  const shotItems = SHOT_ORDER.map((shot, index) => {
    const item = document.createElement('li')
    const control = SHOT_CONTROLS[shot]
    const key = document.createElement('kbd')
    key.textContent = control.key
    const name = document.createElement('span')
    name.textContent = SHOT_NAMES[shot]
    const condition = document.createElement('small')
    condition.textContent = control.condition
    item.append(key, name, condition)
    item.title = `${control.key} / ${index + 1} 直接${SHOT_NAMES[shot]} · ${control.condition}且球在身前可达；等待发球时仅选球`
    item.dataset.shot = shot
    item.style.setProperty('--shot-accent', SHOT_ACCENTS[shot])
    ui('shots').append(item)
    return item
  })
  // 常用三键和展开三键共用输入适配器；只在 UI 层折叠不常用球路。
  // 三个触屏方向键和桌面 J/K/L 共用方向与蓄力语义。
  const touchAimReadout = ui('touch-aim-readout')
  const touchRhythm = ui('touch-rhythm')
  const rhythmLabelNode = ui('rhythm-label')
  const rhythmMeter = ui('rhythm-meter')
  const rhythmBeat = ui('rhythm-beat')
  const rhythmStreak = ui('rhythm-streak')
  const touchShots = ui('touch-shots')
  const touchSlots = ['upper-center', 'upper-right', 'primary']
  const touchShotButtons = TOUCH_DIRECTIONS.map((direction, index) => {
    const button = document.createElement('button')
    button.type = 'button'
    button.className = 'play-touch-shot'
    button.dataset.touch = 'shot'
    button.dataset.direction = direction
    button.dataset.touchSlot = touchSlots[index]
    button.style.setProperty('--shot-accent', DIRECTION_ACCENTS[direction])
    const label = document.createElement('span')
    label.textContent = DIRECTION_LABELS[direction]
    button.append(label)
    button.setAttribute('aria-label', `${DIRECTION_LABELS[direction]}：按住蓄力，拖动调落点，松手击球`)
    touchShots.append(button)
    return button
  })
  const resultRows = Array.from({ length: 3 }, (_, index) => {
    const row = document.createElement('tr')
    const label = document.createElement('th')
    label.scope = 'row'
    label.textContent = `第 ${index + 1} 局`
    const home = document.createElement('td')
    const away = document.createElement('td')
    row.append(label, home, away)
    ui('result-rows').append(row)
    return { row, home, away }
  })

  let menuOpen = true
  /** 触屏下常驻说明换成漂浮 toast：文案变了才计时，TOAST_MS 之后淡出（真机实测常驻说明吃掉近半屏）。 */
  let toastText = ''
  let toastStamp = Number.NEGATIVE_INFINITY
  /** 得分横幅去重键与收起定时器（destroy 时必须清掉，避免销毁后写 DOM）。 */
  let lastPointKey = ''
  let lastHitKey = ''
  let hitUntil = 0
  let bannerTimer: ReturnType<typeof setTimeout> | null = null
  let latestState: GameState | null = null
  let activeDialog: DialogKind = null
  let returnFocus: HTMLElement | null = null
  let soundEnabled = true
  let predictionEnabled = true
  let mode: SessionOptions['mode'] = 'match'
  let destroyed = false
  let gamepadPulseTimer: ReturnType<typeof setTimeout> | null = null
  const events = new AbortController()
  const { signal } = events
  const installPanel = ui('install-panel')
  const installButton = ui<HTMLButtonElement>('install')
  const installNote = ui('install-note')
  const standalone = window.matchMedia('(display-mode: standalone)')
  let installPrompt: InstallPromptEvent | null = null
  installPanel.hidden = !window.isSecureContext || standalone.matches || ('standalone' in navigator && navigator.standalone === true)
  window.addEventListener('beforeinstallprompt', event => {
    event.preventDefault()
    installPrompt = event as InstallPromptEvent
    installButton.textContent = '安装到主屏幕'
  }, { signal })
  window.addEventListener('appinstalled', () => {
    installPrompt = null
    installPanel.hidden = true
  }, { signal })
  standalone.addEventListener('change', event => { if (event.matches) installPanel.hidden = true }, { signal })
  installButton.addEventListener('click', async () => {
    const prompt = installPrompt
    if (!prompt) {
      installNote.textContent = '请用系统浏览器打开。Android：浏览器菜单 → 安装应用 / 添加到主屏幕；iPhone：Safari → 共享 → 添加到主屏幕。'
      return
    }
    installPrompt = null
    installButton.disabled = true
    try {
      await prompt.prompt()
      const choice = await prompt.userChoice
      installNote.textContent = choice.outcome === 'accepted' ? '安装已确认，完成后可从主屏幕打开。' : '安装已取消，仍可继续游玩；也可从浏览器菜单安装。'
    } catch {
      installNote.textContent = '安装窗口未能打开，请从浏览器菜单选择安装应用或添加到主屏幕。'
    } finally {
      installButton.disabled = false
      installButton.textContent = '手机安装方法'
    }
  }, { signal })

  // Avoid replacing text nodes every animation frame (including live-region announcements).
  function text(node: HTMLElement, value: string): void {
    if (node.textContent !== value) node.textContent = value
  }

  function currentDialog(): HTMLElement | null {
    return activeDialog === 'menu' ? menuDialog : activeDialog ? breakDialog : null
  }

  function focusables(dialog: HTMLElement): HTMLElement[] {
    return Array.from(dialog.querySelectorAll<HTMLElement>('button:not(:disabled), select:not(:disabled), [tabindex="0"]'))
      .filter(node => !node.closest('[hidden]'))
  }

  function showDialog(kind: DialogKind): void {
    const previous = activeDialog
    activeDialog = kind
    hud.hidden = menuOpen
    hud.inert = kind !== null
    layer.hidden = kind === null
    menuDialog.hidden = kind !== 'menu'
    breakDialog.hidden = kind === null || kind === 'menu'
    if (previous === kind) return
    if (kind) {
      if (!previous && document.activeElement instanceof HTMLElement) returnFocus = document.activeElement
      const dialog = currentDialog()!
      const primary = kind === 'menu' ? difficulty : kind === 'paused' ? resumeButton
        : kind === 'set_end' ? nextSetButton : restartButton
      ;(primary.hidden ? dialog : primary).focus({ preventScroll: true })
    } else {
      const focus = returnFocus
      returnFocus = null
      if (focus?.isConnected && !focus.closest('[hidden], [inert]')) focus.focus({ preventScroll: true })
      else if (document.activeElement instanceof HTMLElement && layer.contains(document.activeElement)) document.activeElement.blur()
    }
  }

  function refreshSettings(): void {
    const persona = getPersona(personaSelect.value)
    const selectedDifficulty = difficulty.value as SessionOptions['difficulty']
    const selectedStyle = style.value as SessionOptions['style']
    const selectedLoadout = loadout.value as SessionOptions['loadout']
    text(element('#play-difficulty-note'), DIFFICULTY_NOTES[selectedDifficulty])
    text(element('#play-style-note'), STYLE_NOTES[selectedStyle])
    text(element('#play-persona-note'), `${persona.name}：${persona.bio}`)
    text(element('#play-loadout-note'), LOADOUT_NOTES[selectedLoadout])
    const racket = RACKETS[selectedLoadout]
    text(ui('racket-spec'), `平衡点 ${racket.balance} mm / 线床 ${racket.tension} lb / 挥重参数 ${racket.swingweight}`)
  }

  function refreshToggles(): void {
    text(soundButton, `声音 ${soundEnabled ? '开' : '关'}`)
    soundButton.setAttribute('aria-pressed', String(soundEnabled))
    const prediction = mode === 'training' && predictionEnabled
    predictionButton.disabled = mode !== 'training'
    predictionButton.setAttribute('aria-pressed', String(prediction))
    predictionButton.title = mode === 'training' ? '显示或隐藏预测落点，仅作参考' : '仅训练模式可用'
    text(predictionButton, `预测 ${prediction ? '开' : '关'}`)
  }

  /** 触屏状态下重新安置三个常驻面板，让 3D 画面成为整个屏幕、其余都是悬浮件：
   *  力量条跟手到击球盘上方，体力条进记分牌，声音 / 预测 / 录像收进暂停对话框。
   *  桌面布局不受影响（这些节点留在原位，由 ui.css 的 [data-input="touch"] 规则区分）。 */
  function relocateTouchPanels(): void {
    ui('touch-charge').append(chargePanel)
    element('.play-scoreboard').append(staminaBlock)
    ui('pause-settings').append(soundButton, predictionButton, recordButton)
  }

  /** 状态行与反馈是漂浮 toast：文案变化的瞬间起算，之后淡出，不再常驻占屏。 */
  function refreshToast(now: number): void {
    const next = `${feedback.textContent ?? ''}|${statusTitle.textContent ?? ''}`
    if (next !== toastText) {
      toastText = next
      toastStamp = now
    }
    const fresh = String(now - toastStamp < TOAST_MS)
    if (consolePanel.dataset.fresh !== fresh) consolePanel.dataset.fresh = fresh
  }

  function start(selectedMode: SessionOptions['mode'], aiVsAi = false): void {
    mode = selectedMode
    menuOpen = false
    latestState = null
    predictionEnabled = true
    refreshToggles()
    showDialog(null)
    callbacks.start({
      mode, aiVsAi, persona: personaSelect.value as PersonaId,
      difficulty: difficulty.value as SessionOptions['difficulty'],
      style: style.value as SessionOptions['style'], loadout: loadout.value as SessionOptions['loadout'],
    })
    // Do not call these during construction: the caller may still be initializing its UI handle.
    callbacks.sound(soundEnabled)
    callbacks.prediction(mode === 'training' && predictionEnabled)
  }

  function showMenu(): void {
    if (destroyed) return
    menuOpen = true
    showDialog('menu')
  }

  function openMenu(): void {
    showMenu()
    callbacks.menu()
  }

  function pointMessage(state: GameState): string {
    const point = state.lastPoint
    if (!point) return ''
    const names = playerNames(state)
    const winner = names[point.winner]
    const loser = names[point.winner === 0 ? 1 : 0]
    return `${winner}得分 · ${point.reason === 'in' ? '' : loser}${POINT_REASON[point.reason]}`
  }

  function playerNames(state: GameState): [string, string] {
    if (state.controls[0] === 'ai') return ['主队 AI', `${getPersona(personaSelect.value).name} AI`]
    return ['你', getPersona(personaSelect.value).name]
  }

  /** 局点 / 赛点徽标：规则来自 game/match.ts 的 getMatchPoint，这里只负责显示。 */
  function refreshMatchBadge(state: GameState): void {
    const phase = state.phase === 'paused' ? state.pausedPhase : state.phase
    const point = state.match && state.mode !== 'training' && phase === 'playing' ? getMatchPoint(state.match) : null
    matchBadge.hidden = point === null
    if (!point) return
    text(matchBadge, point.matchPoint ? 'MATCH POINT · 赛点' : 'GAME POINT · 局点')
    matchBadge.dataset.side = point.side === 0 ? 'home' : 'away'
  }

  function refreshCharge(player: GameState['players'][number] | undefined): void {
    const view = chargeView(player?.swing)
    chargePanel.dataset.active = String(view.active)
    chargeFill.style.transform = `scaleX(${view.value.toFixed(3)})`
    text(chargeLabel, view.label)
  }

  /** 得分横幅：每出现一个新的一分就重放一次动画（1.5s 后自动收起），并闪一下同色全屏光。 */
  function showPointBanner(state: GameState): void {
    const point = state.lastPoint
    const view = pointBannerView(point, playerNames(state))
    if (!point || !view) return
    const key = `${state.rallyId}:${point.winner}:${point.reason}`
    if (key === lastPointKey) return
    lastPointKey = key
    text(pointTitle, view.title)
    text(pointReason, view.reason)
    for (const element of [pointBanner, flash]) {
      element.dataset.side = view.side
      element.dataset.active = 'true'
    }
    if (bannerTimer !== null) clearTimeout(bannerTimer)
    bannerTimer = setTimeout(() => {
      bannerTimer = null
      pointBanner.dataset.active = 'false'
      flash.dataset.active = 'false'
    }, 1500)
  }

  function update(state: GameState, opportunity?: ShotOpportunity | null): void {
    if (destroyed) return
    latestState = state
    mode = state.mode
    const match = state.match
    const phase = state.phase === 'paused' ? state.pausedPhase : state.phase
    const ended = phase === 'set_end' || phase === 'match_end'
    const completed = match ? match.sets.slice(0, match.currentSet + (ended ? 1 : 0)) : []
    const homeWins = completed.filter(set => set.home > set.away).length
    const awayWins = completed.filter(set => set.away > set.home).length
    const training = state.mode === 'training'
    root.dataset.spectating = String(state.controls[0] === 'ai')
    text(modeLabel, training ? '自由训练 · 不计比分' : state.controls[0] === 'ai' ? 'AI 对战 · 三局两胜' : '单打比赛 · 三局两胜')
    const names = playerNames(state)
    text(homeName, names[0])
    text(awayName, names[1])
    text(resultHomeName, names[0])
    text(resultAwayName, names[1])
    text(homeScore, training ? '—' : String(match?.points[0] ?? 0))
    text(awayScore, training ? '—' : String(match?.points[1] ?? 0))
    text(setScore, training ? `不计局分 · 累计接球 ${state.training.returns} 拍`
      : `局比分 ${homeWins} : ${awayWins} · 第 ${(match?.currentSet ?? 0) + 1} 局`)
    const serving = training ? 0 : match?.server ?? 0
    text(server, `${names[serving]}发球 · ${match?.serviceSide === 'left' ? '左' : '右'}区${match?.isDeuce && !training ? ' · 加分阶段' : ''}`)
    text(rally, `本回合 ${state.rallyHits} 拍`)
    // 多拍回合计热：字体与光晕随拍数升级，长回合看得见。
    rally.dataset.heat = String(state.rallyHits >= 24 ? 3 : state.rallyHits >= 16 ? 2 : state.rallyHits >= 8 ? 1 : 0)
    refreshMatchBadge(state)
    refreshCharge(state.players[0])
    showPointBanner(state)
    pauseButton.disabled = state.phase === 'set_end' || state.phase === 'match_end'
    refreshToggles()

    trainingPanel.hidden = !training
    const best = Math.max(state.training.bestRally, state.rallyHits)
    const shotCount = new Set(state.training.shots.filter(shot => SHOT_ORDER.includes(shot))).size
    // Training has no separate serve flag; rallyId is incremented only by a successful serve.
    const tasks = [state.training.moved > 0.1, state.rallyId > 0, state.training.returns > 0, best >= 6, shotCount >= 6]
    const nextTask = tasks.findIndex(done => !done)
    tasks.forEach((done, index) => {
      taskRows[index].dataset.complete = String(done)
      taskRows[index].dataset.current = String(index === nextTask)
      text(taskLabels[index], done ? '完成' : index === nextTask ? '现在' : '待完成')
    })
    text(trainingSummary, `最长 ${best} 拍 · 球路 ${shotCount} / 6${tasks.every(Boolean) ? ' · 全部完成' : ''}`)

    const player = state.players[0]
    const hitKey = `${state.rallyId}:${state.rallyHits}`
    if (state.rallyHits > 0 && state.lastHitter === 0 && hitKey !== lastHitKey) {
      lastHitKey = hitKey
      hitUntil = performance.now() + 750
      const impact = ui('impact')
      text(impact, `${SHOT_NAMES[player!.swing.shot]} · ${player!.contactQuality >= 0.72 ? '漂亮一拍' : '接到了'}`)
      impact.dataset.quality = player!.contactQuality >= 0.72 ? 'clean' : 'good'
    }
    ui('impact').dataset.active = String(state.phase === 'playing' && performance.now() < hitUntil)
    const cue = ui('shot-cue')
    const queued = player?.swing.phase === 'queued'
    cue.dataset.active = String(!!opportunity || queued)
    cue.dataset.smash = String(player?.selectedShot === 'SMASH')
    text(ui('shot-cue-title'), queued ? `${SHOT_NAMES[player!.swing.shot]}已准备` : player?.selectedShot === 'SMASH' ? '杀球机会' : '来球 · 准备接球')
    text(ui('shot-cue-note'), opportunity && opportunity.distance > 0.8 ? '移动到接球圈' : queued ? '跟住来球 · 到位后出拍'
      : player?.selectedShot === 'SMASH' ? touch ? '按住下压蓄力 · 松手立即出拍' : '按住 L 蓄力 · 松开立即出拍'
      : touch ? '选上挑、高远、下压或平抽 · 按住蓄力' : 'J 高远 / 挑球 · K 平抽 · L 下压')
    const ratio = player && player.maxStamina > 0 ? player.stamina / player.maxStamina : 0
    const percent = Number.isFinite(ratio) ? Math.round(Math.max(0, Math.min(1, ratio)) * 100) : 0
    if (stamina.value !== percent) stamina.value = percent
    text(stamina, `${percent}%`)
    text(staminaValue, `${percent}%`)
    stamina.dataset.low = String(percent < 25)
    const footworkZone = player?.movement.footworkPoint
  text(footwork, `步法 · ${player ? FOOTWORK[player.movement.footwork] : '准备'}${footworkZone ? ` · ${FOOTWORK_POINT[footworkZone]}` : ''}`)
    text(grip, `握拍 · ${player?.grip === 'backhand' ? '反手' : '正手'}`)
    text(body, `身体 · ${player ? BODY_PHASE[player.body.phase] : '站稳'}${player?.body.action ? ` / ${BODY_ACTION[player.body.action]}` : ''}`)
    body.dataset.phase = player?.body.phase ?? 'grounded'
    const lateral = player?.aim.lateral ?? 0
    const depth = player?.aim.depth ?? 0
    text(aim, `落点 · ${lateral < 0 ? '左路' : lateral > 0 ? '右路' : '中路'} / ${depth < 0 ? '偏浅' : depth > 0 ? '偏深' : '标准深度'}`)

    // Reuse the contact candidates only; no interception/trajectory prediction in the HUD.
    const shuttle = state.shuttle
    const ownHalf = player && shuttle && (player.side === 0 ? shuttle.pos[0] < -0.025 : shuttle.pos[0] > 0.025)
    const canReceive = state.phase === 'playing' && state.lastHitter === 1 && !state.netTouched && ownHalf
    const legalShots = canReceive && player && shuttle ? getLegalShots(player, shuttle) : []
    const recovering = player?.swing.phase === 'recovery'
    const open = legalShots.length > 0 && !recovering
    contactWindow.hidden = !training
    if (training) {
      contactWindow.dataset.open = String(open)
      text(legalShotsText, state.phase === 'paused' ? '已暂停'
        : state.phase !== 'playing' ? '等待发球 / 下一回合'
        : state.netTouched ? '触网 · 等待回合结束'
        : !canReceive ? '等待来球进入己方半场'
        : recovering ? '回拍恢复中 · 等待下一次击球'
        : open ? legalShots.map(shot => `${SHOT_CONTROLS[shot].key} ${SHOT_NAMES[shot]}`).join(' / ')
        : '窗口未到 · 调整站位与击球高度')
    }
    shotItems.forEach((item, index) => {
      const shot = SHOT_ORDER[index]
      const available = String(open && legalShots.includes(shot))
      if (item.dataset.available !== available) item.dataset.available = available
      const selected = shot === player?.selectedShot
      if (item.dataset.selected === String(selected)) return
      item.dataset.selected = String(selected)
      if (selected) item.setAttribute('aria-current', 'true')
      else item.removeAttribute('aria-current')
    })
    // 方向键：按住哪个键（dataset.aiming）就点亮哪个，并显示方向、自动球路和瞄准值。
    const heldButton = touchShotButtons.find(button => button.dataset.aiming === 'true') ?? null
    for (const [index, button] of touchShotButtons.entries()) {
      const direction = TOUCH_DIRECTIONS[index]
      const available = String(open)
      if (button.dataset.available !== available) button.dataset.available = available
      const selected = String(direction === player?.swing.direction)
      if (button.dataset.selected !== selected) button.dataset.selected = selected
    }
    const rhythm = rhythmReadoutView(player)
    touchRhythm.dataset.grade = rhythm.grade
    rhythmMeter.style.transform = 'scaleX(' + rhythm.score.toFixed(3) + ')'
    const beatProgress = opportunity ? 1 - Math.min(1, Math.max(0, opportunity.time) / 0.8) : 0
    rhythmBeat.style.transform = 'scaleX(' + beatProgress.toFixed(3) + ')'
    text(rhythmLabelNode, '节拍 · ' + rhythm.label)
    text(rhythmStreak, rhythm.streak > 0 ? '连续 ' + rhythm.streak + ' 拍' : '踩准节拍，质量更高')
    const readoutActive = !!heldButton || player?.swing.phase === 'preparing' || queued
    if (touchAimReadout.dataset.active !== String(readoutActive)) touchAimReadout.dataset.active = String(readoutActive)
    text(touchAimReadout, heldButton
      ? DIRECTION_LABELS[heldButton.dataset.direction as ShotDirection] + ' · ' + aimReadoutView(player?.selectedShot ?? 'CLEAR', player?.aim ?? { lateral: 0, depth: 0 })
      : player?.swing.phase === 'preparing' || queued
        ? aimReadoutView(player?.selectedShot ?? 'CLEAR', player?.aim ?? { lateral: 0, depth: 0 })
        : '按住方向键蓄力 · 拖动瞄准')
    const point = pointMessage(state)
    // 触屏下状态行不得出现键盘字母：改成按得到的盘面说法（发球由 SERVE_BY_SHOT 决定，见 character/serve.ts）。
    text(statusTitle, state.phase === 'paused' ? (touch ? '已暂停 · 点「继续」回到场上' : '已暂停 · Esc 继续')
      : state.phase === 'match_end' ? '比赛结束'
      : state.phase === 'set_end' ? '本局结束'
      : point ? `${state.phase === 'idle' ? '上一分：' : ''}${point}`
      : state.phase === 'idle' ? (state.controls[0] === 'ai' ? `${names[serving]}准备发球`
          : serving !== 0 ? `准备接发 · ${names[serving]}即将发球`
          : touch ? '站进发球区 · 按方向键选择发球' : '站进发球区 · J 高远 / K 平抽 / L 下压 直接发球')
      : state.controls[0] === 'ai' ? `AI 正在对拉 · 本回合 ${state.rallyHits} 拍`
        : touch ? '按方向键击球 · 按住蓄力、拖动瞄准' : 'J 高远 / K 平抽 / L 下压 · 按住蓄力，松开击球')
    text(feedback, player?.feedback || (touch ? '先到位再起跳，落地要恢复。' : '先到位再起跳，空中不能二次起跳，落地要恢复。'))
    if (touch) refreshToast(performance.now())

    if (menuOpen) {
      showDialog('menu')
      return
    }
    if (state.phase === 'paused' || state.phase === 'set_end' || state.phase === 'match_end') {
      const paused = state.phase === 'paused'
      const final = state.phase === 'match_end'
      text(breakEyebrow, paused ? 'TAKE A BREATH' : final ? 'MATCH / COMPLETE' : 'CHANGE ENDS')
      text(breakTitle, paused ? '暂停一下' : final ? (homeWins > awayWins ? `${names[0]}获胜。` : `${names[1]}获胜。`) : `第 ${(match?.currentSet ?? 0) + 1} 局结束`)
      text(breakDescription, paused ? '比赛已暂停。调整呼吸，准备好后继续。'
        : final ? `最终局比分 ${homeWins} : ${awayWins}。本场已结束，不会自动重开。`
        : '交换场地，重新寻找节奏。准备好后手动开始下一局。')
      resultScore.hidden = training || !match
      text(resultScore, match ? `${names[0]} ${match.points[0]} : ${match.points[1]} ${names[1]}` : '')
      resultTable.hidden = training || !match
      resultRows.forEach(({ row, home, away }, index) => {
        row.hidden = !match || index > match.currentSet
        if (!match || index > match.currentSet) return
        text(home, String(match.sets[index].home))
        text(away, String(match.sets[index].away))
      })
      text(resultPoint, point)
      resultPoint.hidden = !point
      resumeButton.hidden = !paused
      nextSetButton.hidden = paused || final
      text(restartButton, final ? '再战一场' : '重新开始')
      restartButton.classList.toggle('play-button-primary', final)
      restartButton.classList.toggle('play-button-paper', !final)
      text(dialogNote, final ? '每一局的实际比分保留在上方。再战将开始一场新比赛。' : '重新开始将清空本场进度；返回菜单可重新选择配置。')
      showDialog(state.phase)
    } else showDialog(null)
  }

  function setGamepadStatus(status: GamepadStatus): void {
    if (destroyed) return
    root.dataset.gamepad = String(status.connected)
    gamepadHud.dataset.connected = String(status.connected)
    text(gamepadStatus, status.connected ? `已连接 · ${status.label || '标准手柄'}` : '未连接')
    if (!status.lastButton) return
    const button = root.querySelector<HTMLElement>(`[data-pad-button="${status.lastButton}"]`)
    if (!button) return
    button.dataset.pressed = 'true'
    text(gamepadLast, `${status.lastButton} · ${status.lastButton === 'A' ? '起跳 / 发球' : status.lastButton === 'X' ? '高远 / 挑球' : status.lastButton === 'Y' ? '平抽' : status.lastButton === 'B' ? '下压' : '节奏输入'}`)
    if (gamepadPulseTimer !== null) clearTimeout(gamepadPulseTimer)
    gamepadPulseTimer = setTimeout(() => {
      gamepadPulseTimer = null
      button.dataset.pressed = 'false'
    }, 220)
  }

  difficulty.addEventListener('change', refreshSettings, { signal })
  style.addEventListener('change', refreshSettings, { signal })
  loadout.addEventListener('change', refreshSettings, { signal })
  personaSelect.addEventListener('change', () => {
    const persona = getPersona(personaSelect.value)
    difficulty.value = persona.difficulty
    style.value = persona.style
    refreshSettings()
  }, { signal })
  ui('start-training').addEventListener('click', () => start('training'), { signal })
  ui('start-match').addEventListener('click', () => start('match'), { signal })
  ui('start-ai-match').addEventListener('click', () => start('match', true), { signal })
  pauseButton.addEventListener('click', () => callbacks.pause(), { signal })
  resumeButton.addEventListener('click', () => callbacks.pause(), { signal })
  restartButton.addEventListener('click', () => callbacks.restart(), { signal })
  nextSetButton.addEventListener('click', () => callbacks.nextSet(), { signal })
  ui('menu').addEventListener('click', openMenu, { signal })
  ui('return-menu').addEventListener('click', openMenu, { signal })
  recordButton.addEventListener('click', () => callbacks.record(), { signal })
  soundButton.addEventListener('click', () => {
    soundEnabled = !soundEnabled
    refreshToggles()
    callbacks.sound(soundEnabled)
  }, { signal })
  predictionButton.addEventListener('click', () => {
    if (mode !== 'training') return
    predictionEnabled = !predictionEnabled
    refreshToggles()
    callbacks.prediction(predictionEnabled)
  }, { signal })
  // Capture before the game's bubbling keyboard adapter. Native select/button defaults
  // remain intact, but modal keys must never serve, swing or move the player underneath.
  window.addEventListener('keydown', event => {
    const dialog = currentDialog()
    if (!dialog) return
    event.stopImmediatePropagation()
    if (event.key === 'Tab') {
      const items = focusables(dialog)
      const first = items[0] ?? dialog
      const last = items[items.length - 1] ?? dialog
      const focused = document.activeElement
      if (!dialog.contains(focused) || focused === dialog || (event.shiftKey ? focused === first : focused === last)) {
        event.preventDefault()
        ;(event.shiftKey ? last : first).focus()
      }
    } else if (event.key === 'Escape' && !(event.target instanceof HTMLSelectElement)) {
      event.preventDefault()
      if (!event.repeat && activeDialog === 'paused' && latestState?.phase === 'paused') callbacks.pause()
    }
  }, { capture: true, signal })
  window.addEventListener('keyup', event => {
    if (currentDialog()) event.stopImmediatePropagation()
  }, { capture: true, signal })
  document.addEventListener('focusin', event => {
    const dialog = currentDialog()
    if (dialog && event.target instanceof Node && !dialog.contains(event.target)) {
      ;(focusables(dialog)[0] ?? dialog).focus({ preventScroll: true })
    }
  }, { signal })
  for (const name of ['keydown', 'keyup'] as const) {
    root.addEventListener(name, event => {
      if (!(event.target instanceof Element)) return
      // Enter/Space activate controls, not a serve. Other game keys remain usable
      // after clicking a toolbar button, without requiring an extra court click.
      if (event.target.closest('select') || (event.target.closest('button') && (event.key === 'Enter' || event.key === ' '))) event.stopPropagation()
    }, { signal })
  }

  if (touch) {
    // 训练任务里指向键盘的两处文案换成触屏说法，避免移动端给出按不到的键。
    text(ui('move-key'), '摇杆')
    text(ui('serve-key'), '起跳键')
    relocateTouchPanels()
  }
  refreshSettings()
  refreshToggles()
  showDialog('menu')

  return {
    update,
    touchRoot: ui('touch'),
    showMenu,
    setRecording(recording: boolean): void {
      if (destroyed) return
      recordButton.setAttribute('aria-pressed', String(recording))
      recordButton.dataset.recording = String(recording)
      text(recordButton, recording ? '停止录像' : '开始录像')
      recordButton.title = recording ? '正在录制，点击停止并保存' : '手动开始录像，不会自动录制'
    },
    setGamepadStatus,
    destroy(): void {
      if (destroyed) return
      destroyed = true
      if (bannerTimer !== null) clearTimeout(bannerTimer)
      bannerTimer = null
      if (gamepadPulseTimer !== null) clearTimeout(gamepadPulseTimer)
      gamepadPulseTimer = null
      events.abort()
      root.remove()
      if (returnFocus?.isConnected && !returnFocus.closest('[hidden], [inert]')) returnFocus.focus({ preventScroll: true })
      returnFocus = null
      latestState = null
    },
  }
}
