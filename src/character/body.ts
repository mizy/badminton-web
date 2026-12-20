import type { PlayerState } from './types'

type BodyAction = 'jump' | 'scissor' | 'china_jump'

function actionTiming(action: BodyAction): { load: number; rise: number; recovery: number; push: number } {
  if (action === 'jump') return { load: 0.1, rise: 3.65, recovery: 0.24, push: 0 }
  if (action === 'china_jump') return { load: 0.065, rise: 3.12, recovery: 0.2, push: 2.05 }
  return { load: 0.075, rise: 2.7, recovery: 0.18, push: 1.6 }
}

export function beginBodyAction(player: PlayerState, action: BodyAction): PlayerState {
  if (player.body.phase !== 'grounded' || player.swing.phase === 'recovery') return player
  const cost = action === 'jump' ? 7 : 5
  if (player.stamina < cost) return { ...player, feedback: '体力不足：先回位恢复，再起跳' }
  const label = action === 'china_jump' ? '中国跳' : action === 'jump' ? '起跳' : '蹬地转体'
  return {
    ...player, stamina: player.stamina - cost,
    body: { phase: 'loading', action, elapsed: 0, verticalVelocity: 0 },
    feedback: action === 'jump' ? '屈膝起跳 · 腾空后选择击球'
      : `${label} · 蹬转击球并向前回位`,
  }
}

export function advanceBody(player: PlayerState, dt: number): PlayerState {
  if (player.body.phase === 'grounded') return player
  let next = player
  for (let remaining = dt; remaining > 1e-9;) {
    const step = Math.min(remaining, 1 / 240)
    remaining -= step
    let { phase, action, elapsed, verticalVelocity } = next.body
    elapsed += step
    let height = next.pos[1]
    let movement = next.movement
    const timing = actionTiming(action ?? 'jump')
    if (phase === 'loading' && elapsed + 1e-9 >= timing.load) {
      phase = 'airborne'
      elapsed = 0
      verticalVelocity = timing.rise * (0.82 + 0.18 * next.stamina / next.maxStamina)
      if (timing.push > 0) {
        const forward = next.side === 0 ? 1 : -1
        const target = next.movement.targetDir
        const lateralLength = Math.hypot(target.x, target.z)
        const lateral = lateralLength > 0.01 ? target.z / lateralLength : 0
        movement = { ...movement, currentVel: {
          x: movement.currentVel.x + forward * timing.push,
          z: movement.currentVel.z + lateral * timing.push * 0.28,
        } }
      }
    } else if (phase === 'airborne') {
      height += verticalVelocity * step - 9.81 * step * step / 2
      verticalVelocity -= 9.81 * step
      if (height <= 0) {
        height = 0
        phase = 'landing'
        elapsed = 0
        verticalVelocity = 0
        movement = { ...movement, readiness: Math.min(movement.readiness, 0.4), footwork: 'recover' }
      }
    } else if (phase === 'landing' && elapsed + 1e-9 >= timing.recovery) {
      phase = 'grounded'
      action = null
      elapsed = 0
    }
    next = { ...next, pos: [next.pos[0], height, next.pos[2]], movement, body: { phase, action, elapsed, verticalVelocity } }
  }
  return next
}
