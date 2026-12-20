/**
 * 脚步节奏状态。节奏来自移动、制动、步点转换和身体稳定度，击球时只读取这个状态。
 * 它描述身体有没有跟上脚步，击球时只作为身体协调度参考。
 */
import type { BodyState, MovementState } from './types'

export type RhythmPhase = 'idle' | 'building' | 'in_step' | 'rushed' | 'broken'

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
}

export function createRhythmState(): RhythmState {
  return { phase: 'idle', score: 0, streak: 0, cadence: 0, steps: 0, stepClock: 0 }
}

/** @entry 根据移动状态推进脚步节奏，不改变 GameState。 */
export function updateFootworkRhythm(
  previous: RhythmState,
  movement: MovementState,
  dt: number,
  bodyPhase: BodyState['phase'] = 'grounded',
): RhythmState {
  const step = Math.max(0, Math.min(dt, 0.1))
  const speed = Math.hypot(movement.currentVel.x, movement.currentVel.z)
  const intent = Math.hypot(movement.targetDir.x, movement.targetDir.z)
  const active = speed > 0.12 || intent > 0.12 || movement.footwork !== 'ready'
  const aligned = speed > 0.12 && intent > 0.12
    ? (movement.currentVel.x * movement.targetDir.x + movement.currentVel.z * movement.targetDir.z) / speed / intent > 0.35
    : movement.footwork === 'recover' ? speed < 3.2 : movement.footwork === 'lunge' || movement.footwork === 'start'
  const stable = movement.readiness >= 0.55 && bodyPhase !== 'landing' && (aligned || movement.footwork === 'recover')
  const hardBreak = bodyPhase === 'landing' || (speed > 2.8 && intent > 0.12 && !aligned)
  const scoreDelta = hardBreak ? -step * 3.5 : stable ? step * 1.35 : active ? -step * 1.5 : -step * 0.65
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
  } else if (hardBreak) {
    stepClock = 0
    streak = 0
  }
  const phase: RhythmPhase = hardBreak
    ? 'broken'
    : score >= 0.72 && streak >= 3
      ? 'in_step'
      : stable
        ? 'building'
        : active
          ? score < 0.22 ? 'broken' : 'rushed'
          : score > 0.3 ? 'building' : 'idle'
  return { phase, score, streak, cadence, steps, stepClock }
}

export function breakRhythm(previous: RhythmState): RhythmState {
  return { ...previous, phase: 'broken', score: Math.min(previous.score, 0.12), streak: 0, stepClock: 0 }
}

export function rhythmMultiplier(rhythm: RhythmState): number {
  if (rhythm.phase === 'idle' && rhythm.steps === 0) return 1
  const streakBoost = Math.min(0.04, rhythm.streak * 0.01)
  switch (rhythm.phase) {
    case 'in_step': return Math.min(1.08, 0.98 + rhythm.score * 0.08 + streakBoost)
    case 'building': return 0.88 + rhythm.score * 0.12
    case 'rushed': return 0.74 + rhythm.score * 0.18
    case 'broken': return 0.58 + rhythm.score * 0.16
    case 'idle': return 0.82 + rhythm.score * 0.12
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

function lerp(from: number, to: number, amount: number): number {
  return from + (to - from) * amount
}

function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value))
}
