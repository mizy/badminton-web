import type { GameState } from './types'
import type { AIConfig } from '../ai/types'
import type { ShuttlecockState } from '../physics/shuttlecock'
import type { PlayerState } from '../character/types'
import { stepShuttlecock } from '../physics/shuttlecock'
import { updateMovement } from '../character/movement'
import { advanceBody, beginBodyAction } from '../character/body'
import { advanceServeMotion } from '../character/serve'
import { updateStamina } from './stamina'
import { decideTactical, getLegalShots } from '../ai/tactical'
import { checkPoint } from './match'
import { evaluateContact, getTechniqueRacketFaceDeg, resolveContactGrip } from '../character/contact'
import { breakRhythm, recordIncomingLanding, updateFootworkRhythm } from '../character/rhythm'
import { createReachableRacketPose, getShuttleCorkCenter } from '../character/racketKinematics'
import { advanceSwing, beginSwing, canPlayShot, charge01, CONTACT_WINDOW_SECONDS, getShotTarget, isContactWindowOpen, releaseSwing, resolveDirectionalShot, RACKETS, SHOT_NAMES } from '../character/stroke'
import { predictShotOpportunity } from '../character/interception'

export interface TickAIConfigs {
  home?: AIConfig
  away?: AIConfig
}

export function processGameTick(state: GameState, dt: number, aiConfigs?: TickAIConfigs): GameState {
  if (state.phase === 'paused' || state.phase === 'set_end' || state.phase === 'match_end') return state
  let next = updateAI(state, aiConfigs)
  const assists = next.players.map((p, i) => p && next.controls[i] === 'human' && (p.swing.phase === 'queued' || (p.swing.phase === 'preparing' && p.swing.direction))
    && next.lastHitter !== i && next.shuttle && !next.netTouched ? predictShotOpportunity(p, next.shuttle, p.swing.shot) : null)
  next = { ...next, players: next.players.map((player, index) => {
    const opportunity = assists[index]
    // The arm reaches impact in 70ms; released input waits until that contact is near.
    if (!player || player.swing.phase !== 'queued' || !opportunity || opportunity.time > 0.1 || next.phase !== 'playing'
      || !getLegalShots(player, next.shuttle!).includes(player.swing.shot)) return player
    return { ...player, movement: { ...player.movement, targetDir: { x: 0, z: 0 } },
      swing: { ...player.swing, phase: 'swinging' as const, elapsed: 0 } }
  }) as GameState['players'] }
  const count = Math.max(1, Math.ceil(dt * 240))
  const step = dt / count
  for (let i = 0; i < count; i++) {
    const players = next.players.map((p, index) => {
      if (!p) return null
      const opportunity = assists[index]
      const input = p.movement.targetDir
      let moving = advanceServeMotion(advanceBody(p, step), step)
      if (opportunity && (p.swing.phase === 'queued' || p.swing.phase === 'preparing') && Math.hypot(input.x, input.z) < 0.1 && opportunity.distance <= 0.8) {
        const dx = opportunity.position[0] - p.pos[0]
        const dz = opportunity.position[2] - p.pos[2]
        const distance = Math.hypot(dx, dz)
        const speed = Math.min(0.48, distance / Math.max(0.14, opportunity.time) / 6)
        const dir = distance > 0.04 ? { x: dx / distance * speed, z: dz / distance * speed } : { x: 0, z: 0 }
        moving = { ...moving, movement: { ...moving.movement, targetDir: dir } }
      }
      const moved = updateMovement(moving, step)
      const rhythm = p.swing.phase === 'recovery' && p.feedback.includes('步法节奏断开')
        ? p.rhythm : updateFootworkRhythm(p.rhythm, moved.movement, step, moved.body.phase, { position: moved.pos, side: p.side })
      const rhythmic = { ...moved, rhythm }
      const advanced = advanceSwing(updateStamina({ ...rhythmic, movement: { ...rhythmic.movement, targetDir: input } }, step), step, next.controls[index] === 'human')
      const rhythmChecked = recordRhythmMiss(p, advanced)
      if (rhythmChecked.swing.direction && rhythmChecked.swing.phase === 'preparing' && next.shuttle && next.lastHitter !== index) {
        const cork = getShuttleCorkCenter(next.shuttle.pos, next.shuttle.vel)
        const shot = resolveDirectionalShot(rhythmChecked, cork, charge01(rhythmChecked.swing.elapsed))
        return { ...rhythmChecked, selectedShot: shot, grip: resolveContactGrip(rhythmChecked.pos, rhythmChecked.side, cork), swing: { ...rhythmChecked.swing, shot } }
      }
      return rhythmChecked
    }) as GameState['players']
    const previousPlayer = next.players[0]
    const moved = previousPlayer && players[0] ? Math.hypot(players[0].pos[0] - previousPlayer.pos[0], players[0].pos[2] - previousPlayer.pos[2]) : 0
    next = { ...next, players, elapsed: next.elapsed + step, phaseTime: next.phaseTime + step,
      training: { ...next.training, moved: next.training.moved + moved } }
    if (next.phase !== 'playing' || !next.shuttle) continue
    next = contactPlayers(next)
    const previous = next.shuttle!
    let shuttle = stepShuttlecock(previous, step, undefined, 2)
    const dx = shuttle.pos[0] - previous.pos[0]
    const crossesNet = previous.pos[0] * shuttle.pos[0] <= 0 && Math.abs(dx) > 1e-9
    if (crossesNet && !next.netTouched) {
      const alpha = -previous.pos[0] / dx
      const y = previous.pos[1] + (shuttle.pos[1] - previous.pos[1]) * alpha
      const z = previous.pos[2] + (shuttle.pos[2] - previous.pos[2]) * alpha
      const netHeight = 1.524 + 0.026 * Math.min(1, (z / 3.05) ** 2)
      if (Math.abs(z) <= 3.05 && y <= netHeight + 0.018) {
        shuttle = { pos: [Math.sign(previous.pos[0]) * 0.035, Math.max(0, y), z], vel: [0, -0.6, 0], spin: [0, 0, 0] }
        next = { ...next, netTouched: true }
      }
    }
    if (shuttle.pos[1] <= 0) {
      const alpha = previous.pos[1] / Math.max(1e-9, previous.pos[1] - shuttle.pos[1])
      shuttle = { ...shuttle, pos: [previous.pos[0] + (shuttle.pos[0] - previous.pos[0]) * alpha, 0, previous.pos[2] + (shuttle.pos[2] - previous.pos[2]) * alpha] }
      return checkPoint({ ...next, shuttle })
    }
    next = { ...next, shuttle }
  }
  return next
}

function updateAI(state: GameState, configs?: TickAIConfigs): GameState {
  if (state.phase !== 'playing' || !state.shuttle) return state
  const shuttle = state.shuttle
  const players = state.players.map((original, index) => {
    const i = index as 0 | 1
    const cfg = i === 0 ? configs?.home : configs?.away
    const opponent = state.players[i === 0 ? 1 : 0]
    if (!original || !opponent || !cfg || state.controls[i] !== 'ai') return original
    // AI 已引拍：等球真正进入可击区再出拍，避免按预测提前挥空；超时兜底出拍。
    if (original.swing.phase === 'preparing') {
      if (getLegalShots(original, shuttle).length > 0 || original.swing.elapsed >= RACKETS[original.loadout].preparation + 0.5) {
        return releaseSwing(original, 0, false)
      }
      return original
    }
    if (state.elapsed - state.lastHitAt < cfg.reactionDelay || state.elapsed < original.aiPlanAt) return original
    const decision = decideTactical(original, opponent, shuttle, cfg)
    const dx = decision.moveTarget[0] - original.pos[0]
    const dz = decision.moveTarget[2] - original.pos[2]
    const distance = Math.hypot(dx, dz)
    let player: PlayerState = {
      ...original, aiPlan: decision, aiPlanAt: state.elapsed + 0.08,
      movement: { ...original.movement, targetDir: distance > 0.16 ? { x: dx / distance * Math.min(1, distance / 0.7), z: dz / distance * Math.min(1, distance / 0.7) } : { x: 0, z: 0 } },
    }
    if (state.lastHitter === i || state.netTouched || player.swing.phase !== 'ready') return player
    if (cfg.style === 'attacker' && !cfg.cooperative && player.body.phase === 'grounded' && shuttle.vel[1] < 0
      && shuttle.pos[1] > 2.75 && shuttle.pos[1] < 3.6 && Math.hypot(shuttle.pos[0] - player.pos[0], shuttle.pos[2] - player.pos[2]) < 1.1) {
      return beginBodyAction(player, 'jump')
    }
    const windup = RACKETS[player.loadout].preparation + 0.06
    const future = stepShuttlecock(shuttle, windup, undefined, 12)
    const contactPlayer = advanceBody(player, windup)
    const predicted = decideTactical(contactPlayer, opponent, future, cfg)
    if (!predicted.shotType || !canPlayShot(predicted.shotType, future.pos, contactPlayer.pos[1]) || !onOwnSide(player, future)) return player
    const pose = createReachableRacketPose({ desiredContact: getShuttleCorkCenter(future.pos, future.vel), playerPos: contactPlayer.pos, playerSide: player.side, racketFaceDeg: getTechniqueRacketFaceDeg(predicted.shotType) })
    if (!pose.reachable) return player
    player = beginSwing({ ...player, selectedShot: predicted.shotType,
      grip: resolveContactGrip(contactPlayer.pos, player.side, pose.stringCenter) })
    return { ...player, swing: { ...player.swing, target: predicted.target } }
  }) as GameState['players']
  return { ...state, players }
}

function onOwnSide(player: PlayerState, shuttle: ShuttlecockState): boolean {
  return player.side === 0 ? shuttle.pos[0] < -0.025 : shuttle.pos[0] > 0.025
}

function contactPlayers(state: GameState): GameState {
  let nextState = state
  const shuttle = nextState.shuttle!
  if (nextState.netTouched) return nextState
  for (const i of [0, 1] as const) {
    const player = nextState.players[i]
    if (!player || player.contactPose || nextState.lastHitter === i || !isContactWindowOpen(player.swing) || !onOwnSide(player, shuttle)) continue
    const cork = getShuttleCorkCenter(shuttle.pos, shuttle.vel)
    const technique = resolveDirectionalShot(player, cork, player.swing.charge01)
    if (!getLegalShots(player, shuttle).includes(technique)) continue
    const face = getTechniqueRacketFaceDeg(technique)
    const racket = createReachableRacketPose({ desiredContact: cork, playerPos: player.pos, playerSide: player.side, racketFaceDeg: face })
    // Human near-miss assistance must not make the AI hit early with zero sweet-spot quality.
    if (state.controls[i] === 'ai' && !racket.reachable) continue
    const spec = RACKETS[player.loadout]
    const offset = (player.swing.elapsed - (player.swing.direction ? 0 : 0.07)) * 1000
    const readiness = player.movement.readiness
    const fatigue = 0.65 + 0.35 * player.stamina / player.maxStamina
    let target = player.swing.target ?? getShotTarget(player, technique, player.swing.aim)
    // A low standing smash must land shorter to clear the net; jumps can drive deeper.
    if (technique === 'SMASH' && !player.swing.direction) target = [Math.sign(target[0]) * Math.min(Math.abs(target[0]), Math.max(1.7, (cork[1] - 1.9) * 6)), 0, target[2]]
    const swingOffsetMs = offset / spec.sweetSpot
    const rhythm = player.rhythm
    const result = evaluateContact({ intent: technique, playerPos: player.pos, playerSide: player.side,
      power: Math.min(1, (player.swing.direction ? player.swing.charge01 * (0.8 + readiness * 0.2)
        : 0.68 + readiness * 0.25 + player.swing.charge01 * 0.3) * fatigue * spec.power), racket, racketFaceDeg: face,
      shuttle, swingOffsetMs, target, targetZ: target[2], slice: player.swing.slice,
      direction: player.swing.direction ?? undefined, rhythm,
      minQuality: !player.swing.direction && nextState.controls[i] === 'human' && technique === 'CLEAR' && player.swing.elapsed < 0.22 ? 0.4 : 0 })
    if (result.outcome !== 'hit') {
      // Geometry and the human CLEAR quality floor may ask the swing to wait
      // for the next sub-step. A rhythm miss consumes the swing immediately.
      if (rhythm.phase !== 'broken') continue
      const failedPlayers = [...nextState.players] as GameState['players']
      failedPlayers[i] = { ...player, rhythm, wantsToSwing: false,
        feedback: `${SHOT_NAMES[technique]} · 步法节奏断开：到位后再出拍`,
        swing: { ...player.swing, phase: 'recovery', elapsed: Math.max(player.swing.elapsed, CONTACT_WINDOW_SECONDS + 0.001) } }
      nextState = { ...nextState, players: failedPlayers }
      continue
    }
    const quality = result.quality * (0.7 + readiness * 0.3) * fatigue
    const feedback = rhythm.disruption === 'late_center' ? '回中慢：先制动再出拍'
      : rhythm.disruption === 'rushed_center' ? '回中抢：留住中位再出拍'
      : rhythm.disruption === 'repeat_landing' ? '重复落点：别冲过中位'
      : rhythm.phase === 'in_step' ? '脚步合拍：身体连上了'
      : rhythm.phase === 'building' ? result.timing === 'late' ? '脚步渐稳：击球偏晚，提前启动' : result.timing === 'early' ? '脚步渐稳：击球偏早，再等半拍' : '脚步渐稳：动作更顺了'
      : rhythm.phase === 'rushed' ? '脚步抢了：身体还没跟上'
      : rhythm.phase === 'broken' ? '步法乱了：到位后再出拍'
      : result.timing === 'late' ? '击球偏晚：更早启动挥拍'
      : result.timing === 'early' ? '击球偏早：等球进入拍前'
      : result.netClearance !== null && result.netClearance < 0 ? '下网风险：触球过低或位置太靠后'
      : result.targetError > 0.8 ? '回球偏短：到位、体力或力量不足'
      : offset < -65 ? '击球偏早：等球进入拍前'
      : offset > 65 ? '击球偏晚：更早启动挥拍'
      : readiness < 0.55 ? '被动回球：先制动再出拍'
      : result.sweetSpot < 0.45 ? '擦拍救球'
      : quality < 0.5 ? '被动回球'
      : '干净触球'
    const bodyShot = technique === 'SMASH' && player.body.phase === 'airborne'
      ? player.body.action === 'china_jump' ? '中国跳杀' : player.body.action === 'scissor' ? '蹬转杀' : '跳杀' : SHOT_NAMES[technique]
    const shotName = player.swing.slice ? `${technique === 'CLEAR' ? '滑板' : '切削'}${bodyShot}` : bodyShot
    const contacted: PlayerState = {
      ...player, selectedShot: technique, contactPose: racket, contactQuality: quality, rhythm, feedback: `${shotName} · ${feedback}`,
      grip: resolveContactGrip(player.pos, player.side, cork),
      stamina: Math.max(0, player.stamina - (technique === 'SMASH' ? 4 : 1.5)), wantsToSwing: false,
      swing: { ...player.swing, shot: technique, phase: 'recovery' },
      racket: { ...player.racket, normal: racket.faceNormal, pos: racket.stringCenter, vel: result.outgoingVel },
    }
    const players = [...nextState.players] as GameState['players']
    players[i] = contacted
    const receiverIndex = i === 0 ? 1 : 0
    const receiver = players[receiverIndex]
    // 记录实际解算出的落点，让接球方感知连续重复的调动，而不是等待抽象节拍。
    if (receiver) players[receiverIndex] = { ...receiver, rhythm: recordIncomingLanding(receiver.rhythm, result.landingPoint) }
    return {
      ...nextState, players, shuttle: { pos: result.launchPoint, vel: result.outgoingVel, spin: result.outgoingSpin },
      lastHitter: i, lastHitAt: nextState.elapsed, rallyHits: nextState.rallyHits + 1, serveInFlight: false,
      training: i === 0 ? { ...nextState.training, returns: nextState.training.returns + 1,
        shots: nextState.training.shots.includes(technique) ? nextState.training.shots : [...nextState.training.shots, technique] } : nextState.training,
    }
  }
  return nextState
}

function recordRhythmMiss(previous: PlayerState, next: PlayerState): PlayerState {
  if ((previous.swing.phase !== 'swinging' && previous.swing.phase !== 'recovery') || previous.contactPose || next.swing.elapsed <= CONTACT_WINDOW_SECONDS
    || previous.feedback.includes('步法节奏断开')) return next
  const rhythm = breakRhythm(previous.rhythm)
  return { ...next, rhythm, wantsToSwing: false, feedback: `${SHOT_NAMES[next.swing.shot]} · 步法节奏断开：到位后再出拍` }
}
