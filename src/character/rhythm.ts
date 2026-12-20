/**
 * 脚步节奏状态。节奏来自移动、制动、回中、步点转换和身体稳定度，击球时只读取这个状态。
 * 它描述身体有没有跟上脚步，击球时只作为身体协调度参考。
 */
import type { BodyState, MovementState } from './types'

export type RhythmPhase = 'idle' | 'building' | 'in_step' | 'rushed' | 'broken'
export type RhythmDisruption = 'none' | 'late_center' | 'rushed_center' | 'repeat_landing'

export interface FootworkRhythmContext {
  /** 玩家在球场世界坐标中的位置，用来计算回中距离。 */
  position?: [number, number, number]
  side?: 0 | 1
}

export interface RhythmState {
  phase: RhythmPhase
  /** 0–1，当前脚步与身体的协调程度。 */
  score: number
  /** 连续协调步数，用于轻微的稳定性加成。 */
  streak: number
  /** 估算步频，单位为步 / 秒。 */
  cadence: number
  steps: number
  stepClock: number
  /** 距离本方中位准备点的距离，单位为米。 */
  centerDistance: number
  /** 实际朝中位移动的速度，单位为米 / 秒。 */
  recoverySpeed: number
  /** 回中是否形成可接下一拍的身体准备度。 */
  recoveryQuality: number
  /** 对手连续把球送到相近落点的次数。 */
  repeatLandingCount: number
  /** 重复落点造成的短时节奏负荷，随脚步恢复。 */
  repeatLandingLoad: number
  /** 上一次对手击球的实际落点，只保存水平坐标。 */
  lastLanding: [number, number] | null
  disruption: RhythmDisruption
}

export function createRhythmState(): RhythmState {
  return {
    phase: 'idle', score: 0, streak: 0, cadence: 0, steps: 0, stepClock: 0,
    centerDistance: 0.35, recoverySpeed: 0, recoveryQuality: 1,
    repeatLandingCount: 0, repeatLandingLoad: 0, lastLanding: null, disruption: 'none',
  }
}

/** @entry 记录对手的实际落点，重复落点会给接球方增加短时节奏负荷。 */
export function recordIncomingLanding(previous: RhythmState, landing: readonly [number, number, number]): RhythmState {
  const point: [number, number] = [landing[0], landing[2]]
  const repeated = previous.lastLanding !== null && Math.hypot(
    point[0] - previous.lastLanding[0], point[1] - previous.lastLanding[1],
  ) < 0.72
  const repeatLandingCount = repeated ? Math.min(4, previous.repeatLandingCount + 1) : 0
  const repeatLandingLoad = repeated ? Math.min(1, previous.repeatLandingLoad * 0.45 + 0.72) : 0
  return {
    ...previous,
    lastLanding: point,
    repeatLandingCount,
    repeatLandingLoad,
    disruption: repeated ? 'repeat_landing' : previous.disruption === 'repeat_landing' ? 'none' : previous.disruption,
  }
}

/** @entry 根据移动状态推进脚步节奏，不改变 GameState。 */
export function updateFootworkRhythm(
  previous: RhythmState,
  movement: MovementState,
  dt: number,
  bodyPhase: BodyState['phase'] = 'grounded',
  context: FootworkRhythmContext = {},
): RhythmState {
  const step = Math.max(0, Math.min(dt, 0.1))
  const speed = Math.hypot(movement.currentVel.x, movement.currentVel.z)
  const intent = Math.hypot(movement.targetDir.x, movement.targetDir.z)
  const active = speed > 0.12 || intent > 0.12 || movement.footwork !== 'ready'
  const aligned = speed > 0.12 && intent > 0.12
    ? (movement.currentVel.x * movement.targetDir.x + movement.currentVel.z * movement.targetDir.z) / speed / intent > 0.35
    : movement.footwork === 'recover' ? speed < 3.2 : movement.footwork === 'lunge' || movement.footwork === 'start'
  const stable = movement.readiness >= 0.55 && bodyPhase !== 'landing' && (aligned || movement.footwork === 'recover')
  const hardDirectionBreak = bodyPhase === 'landing' || (speed > 2.8 && intent > 0.12 && !aligned)

  const center = context.position && context.side !== undefined
    ? [context.side === 0 ? -3.35 : 3.35, 0] as const
    : null
  const centerDistance = center
    ? Math.hypot(context.position![0] - center[0], context.position![2] - center[1])
    : previous.centerDistance
  const centerDelta = centerDistance - previous.centerDistance
  const towardCenterSpeed = center && centerDistance > 0.001
    ? -((movement.currentVel.x * (context.position![0] - center[0])) + (movement.currentVel.z * (context.position![2] - center[1]))) / centerDistance
    : previous.recoverySpeed
  const recoverySpeed = center ? Math.max(0, towardCenterSpeed) : previous.recoverySpeed
  const returning = movement.footwork === 'recover'
  const lateCenter = returning && centerDistance > 1.45 && (recoverySpeed < 1.15 || centerDelta > -0.015)
  // 高速冲回中本身不一定是错，只有对手重复压同一点时才会把准备姿态冲掉。
  const rushedCenter = returning && previous.repeatLandingLoad > 0.35 && centerDistance < 0.88 && recoverySpeed > 3.8
  const repeatedLanding = previous.repeatLandingLoad > 0.2
  const disruption: RhythmDisruption = rushedCenter
    ? 'rushed_center'
    : lateCenter
      ? 'late_center'
      : repeatedLanding
        ? 'repeat_landing'
        : 'none'
  const recoveryQuality = clamp(
    1 - Math.max(0, centerDistance - 0.65) * 0.28 - Math.max(0, recoverySpeed - 3.2) * 0.08
      - (lateCenter ? 0.32 : 0) - (rushedCenter ? 0.3 : 0) - previous.repeatLandingLoad * 0.14,
    0, 1,
  )
  const scoreDelta = hardDirectionBreak
    ? -step * 3.5
    : rushedCenter
      ? -step * 3.1
      : lateCenter
        ? -step * 2.2
        : repeatedLanding
          ? -step * (1.05 + previous.repeatLandingLoad)
          : stable ? step * 1.35 : active ? -step * 1.5 : -step * 0.65
  const score = clamp(previous.score + scoreDelta, 0, 1)
  const cadenceTarget = active ? clamp(1.4 + speed * 0.24, 1.2, 3.2) : 0
  const smoothing = 1 - Math.exp(-step * 8)
  const cadence = lerp(previous.cadence, cadenceTarget, smoothing)
  const period = clamp(0.46 - cadence * 0.07, 0.22, 0.4)
  let stepClock = previous.stepClock + (stable ? step : 0)
  let steps = previous.steps
  let streak = previous.streak
  if (stable && stepClock >= period) {
    const count = Math.min(3, Math.floor(stepClock / period))
    stepClock -= count * period
    steps += count
    streak = Math.min(12, streak + count)
  } else if (hardDirectionBreak || rushedCenter || lateCenter) {
    stepClock = 0
    streak = 0
  }
  const phase: RhythmPhase = hardDirectionBreak || rushedCenter || lateCenter
    ? 'broken'
    : score >= 0.72 && streak >= 3 && !repeatedLanding
      ? 'in_step'
      : stable && !repeatedLanding
        ? 'building'
        : active
          ? score < 0.22 ? 'broken' : 'rushed'
          : score > 0.3 ? 'building' : 'idle'
  const repeatLandingLoad = Math.max(0, previous.repeatLandingLoad - step * 0.7)
  return {
    ...previous,
    phase, score, streak, cadence, steps, stepClock,
    centerDistance, recoverySpeed, recoveryQuality,
    repeatLandingLoad,
    disruption: disruption === 'none' && repeatLandingLoad <= 0.08 ? 'none' : disruption,
  }
}

export function breakRhythm(previous: RhythmState): RhythmState {
  return { ...previous, phase: 'broken', score: Math.min(previous.score, 0.12), streak: 0, stepClock: 0, disruption: 'none' }
}

export function rhythmMultiplier(rhythm: RhythmState): number {
  if (rhythm.phase === 'idle' && rhythm.steps === 0 && rhythm.repeatLandingLoad <= 0) return 1
  const streakBoost = Math.min(0.04, rhythm.streak * 0.01)
  const repeatPenalty = Math.min(0.18, rhythm.repeatLandingLoad * 0.18)
  const recoveryPenalty = rhythm.disruption === 'late_center' ? 0.12 : rhythm.disruption === 'rushed_center' ? 0.14 : 0
  switch (rhythm.phase) {
    case 'in_step': return Math.max(0.72, Math.min(1.08, 0.98 + rhythm.score * 0.08 + streakBoost - repeatPenalty - recoveryPenalty))
    case 'building': return Math.max(0.65, 0.88 + rhythm.score * 0.12 - repeatPenalty - recoveryPenalty)
    case 'rushed': return Math.max(0.58, 0.74 + rhythm.score * 0.18 - repeatPenalty - recoveryPenalty)
    case 'broken': return Math.max(0.48, 0.58 + rhythm.score * 0.16 - repeatPenalty - recoveryPenalty)
    case 'idle': return Math.max(0.65, 0.82 + rhythm.score * 0.12 - repeatPenalty - recoveryPenalty)
  }
}

export function rhythmLabel(phase: RhythmPhase): string {
  switch (phase) {
    case 'idle': return '待机'
    case 'building': return '找步'
    case 'in_step': return '合拍'
    case 'rushed': return '抢步'
    case 'broken': return '乱步'
  }
}

export function rhythmCue(rhythm: RhythmState): string {
  switch (rhythm.disruption) {
    case 'late_center': return '回中慢 · 先制动再准备'
    case 'rushed_center': return '回中抢 · 留住中位准备'
    case 'repeat_landing': return '重复落点 · 别冲过中位'
    case 'none': return ''
  }
}

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
