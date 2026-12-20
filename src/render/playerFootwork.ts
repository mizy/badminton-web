/** World-space foot plants and continuous swing trajectories, independent of a skin. */
import * as THREE from 'three'
import type { PlayerState } from '../character/types'
import { ANKLE_HEIGHT, poseLimb, type PlayerSkeleton, type Limb } from './playerSkeleton'

const MAX_VISIBLE_FOOT_SPEED = 10
const UP = new THREE.Vector3(0, 1, 0)

interface Foot {
  position: THREE.Vector3
  from: THREE.Vector3
  to: THREE.Vector3
  offset: THREE.Vector3
  elapsed: number
  duration: number
  lift: number
  rotation: THREE.Quaternion
  landingRotation: THREE.Quaternion
}

export interface FootworkMotion {
  feet: [Foot, Foot]
  next: 0 | 1
  initialized: boolean
  origin: THREE.Vector3
  moving: boolean
  lastPoint: PlayerState['movement']['footworkPoint']
}

export function createFootwork(): FootworkMotion {
  const foot = (): Foot => ({ position: new THREE.Vector3(), from: new THREE.Vector3(),
    to: new THREE.Vector3(), offset: new THREE.Vector3(), elapsed: 0, duration: 0, lift: 0,
    rotation: new THREE.Quaternion(), landingRotation: new THREE.Quaternion() })
  return { feet: [foot(), foot()], next: 0, initialized: false, origin: new THREE.Vector3(), moving: false, lastPoint: null }
}

function movementDirection(rig: PlayerSkeleton, player: PlayerState): THREE.Vector3 {
  const direction = new THREE.Vector3(player.movement.currentVel.x, 0, player.movement.currentVel.z)
  if (direction.lengthSq() < 0.01) direction.set(player.movement.targetDir.x, 0, player.movement.targetDir.z)
  // The hips rotate into a stroke stance. Footwork direction remains relative
  // to the player's court-facing root, otherwise a side-on backswing changes
  // which corner the feet think they are travelling toward.
  const rotation = rig.group.getWorldQuaternion(new THREE.Quaternion())
  direction.applyQuaternion(rotation.invert())
  if (direction.lengthSq() < 0.01) direction.set(0, 0, 1)
  return direction.normalize()
}

function localLateral(direction: THREE.Vector3, player: PlayerState): number {
  if (player.movement.footworkPoint?.endsWith('right')) return -1
  if (player.movement.footworkPoint?.endsWith('left')) return 1
  if (Math.abs(direction.x) > 0.08) return direction.x < 0 ? -1 : 1
  return -1
}

function footworkDepth(player: PlayerState, direction: THREE.Vector3): 'front' | 'mid' | 'back' {
  const pointDepth = player.movement.footworkPoint?.split('-')[0]
  if (pointDepth === 'front' || pointDepth === 'mid' || pointDepth === 'back') return pointDepth
  if (direction.z > 0.3) return 'front'
  if (direction.z < -0.3) return 'back'
  return 'mid'
}

/**
 * Returns the six-point plant pattern in avatar space. The avatar faces +Z,
 * anatomical right is -X, and the racket foot starts slightly forward. Each
 * corner has a clear lead foot so a lunge or crossover reads as badminton
 * footwork instead of two feet being dragged by the pelvis.
 */
function plantOffsets(player: PlayerState, direction: THREE.Vector3): [THREE.Vector3, THREE.Vector3] {
  const ready: [THREE.Vector3, THREE.Vector3] = [
    new THREE.Vector3(-0.16, 0, 0.10),
    new THREE.Vector3(0.16, 0, -0.08),
  ]
  if (player.movement.footwork === 'ready' || player.movement.footwork === 'recover') return ready
  if (player.movement.footwork === 'start') {
    return [new THREE.Vector3(-0.18, 0, 0.06), new THREE.Vector3(0.18, 0, -0.02)]
  }

  const lateral = localLateral(direction, player)
  const depth = footworkDepth(player, direction)
  const outer = depth === 'front'
    ? new THREE.Vector3(lateral * 0.24, 0, 0.48)
    : depth === 'back'
      ? player.movement.footwork === 'malay'
        ? new THREE.Vector3(lateral * 0.48, 0, -0.46)
        : new THREE.Vector3(lateral * 0.38, 0, -0.38)
      : new THREE.Vector3(lateral * 0.36, 0, 0.02)
  const inner = depth === 'front'
    ? new THREE.Vector3(-lateral * 0.50, 0, -0.60)
    : depth === 'back'
      ? player.movement.footwork === 'malay'
        ? new THREE.Vector3(-lateral * 0.28, 0, -0.08)
        : new THREE.Vector3(-lateral * 0.12, 0, -0.16)
      : new THREE.Vector3(-lateral * 0.15, 0, -0.02)

  // local x < 0 is the right foot. The outer foot leads to every corner.
  return lateral < 0 ? [outer, inner] : [inner, outer]
}

function footTargetRotation(base: THREE.Quaternion, direction: THREE.Vector3, player: PlayerState): THREE.Quaternion {
  if (player.movement.footwork === 'ready' || player.movement.footwork === 'recover') return base.clone()
  const depth = footworkDepth(player, direction)
  const turn = Math.atan2(direction.x, direction.z)
  const amount = player.movement.footwork === 'malay' ? 0.82 : depth === 'mid' ? 0.36 : 0.68
  return base.clone().multiply(new THREE.Quaternion().setFromAxisAngle(UP, turn * amount))
}

function legacyLandingOffset(player: PlayerState, direction: THREE.Vector3, sign: number, speed: number): THREE.Vector3 {
  const offset = new THREE.Vector3(-sign * 0.15, 0, sign === 1 ? -0.08 : 0.08)
  if (player.movement.footwork === 'ready' || player.movement.footwork === 'recover') return offset
  if (player.movement.footwork === 'start') return offset.add(new THREE.Vector3(-sign * 0.08, 0, sign * 0.04))
  if (player.movement.footwork === 'lunge' && speed < 2.8) {
    return offset.addScaledVector(direction, sign === 1 ? 0.48 : -0.72)
  }
  if (player.movement.footwork === 'retreat') offset.z -= sign * 0.12
  if (player.movement.footwork === 'chasse') offset.x -= sign * 0.12
  return offset
}

function legacyGroundTargets(rig: PlayerSkeleton, player: PlayerState, lead = 0): [THREE.Vector3, THREE.Vector3] {
  const rotation = rig.hips.getWorldQuaternion(new THREE.Quaternion())
  const direction = new THREE.Vector3(player.movement.currentVel.x, 0, player.movement.currentVel.z)
  if (direction.lengthSq() < 0.01) direction.set(player.movement.targetDir.x, 0, player.movement.targetDir.z)
  direction.applyQuaternion(rotation.clone().invert())
  if (direction.lengthSq() < 0.01) direction.set(0, 0, 1)
  direction.normalize()
  return [1, -1].map(sign => {
    const target = legacyLandingOffset(player, direction, sign, Math.hypot(player.movement.currentVel.x, player.movement.currentVel.z))
      .applyQuaternion(rotation).add(rig.hips.getWorldPosition(new THREE.Vector3()))
    target.x += player.movement.currentVel.x * lead
    target.z += player.movement.currentVel.z * lead
    target.y = ANKLE_HEIGHT
    return target
  }) as [THREE.Vector3, THREE.Vector3]
}

function groundTargets(rig: PlayerSkeleton, player: PlayerState, lead = 0): [THREE.Vector3, THREE.Vector3] {
  // Feet follow the hip stance. The chest can wind up independently above them.
  const direction = movementDirection(rig, player)
  const rotation = rig.group.getWorldQuaternion(new THREE.Quaternion())
  const hip = rig.hips.getWorldPosition(new THREE.Vector3())
  const offsets = plantOffsets(player, direction)
  return offsets.map(offset => {
    const target = offset.clone().applyQuaternion(rotation).add(hip)
    if (lead > 0) {
      target.x += player.movement.currentVel.x * lead
      target.z += player.movement.currentVel.z * lead
    }
    target.y = ANKLE_HEIGHT
    return target
  }) as [THREE.Vector3, THREE.Vector3]
}

function leadingFoot(player: PlayerState, direction: THREE.Vector3): 0 | 1 {
  if (player.movement.footwork === 'ready' || player.movement.footwork === 'recover') return 0
  return localLateral(direction, player) < 0 ? 0 : 1
}

function reachable(chain: Limb, target: THREE.Vector3, travel = new THREE.Vector3()): void {
  const hip = chain.root.getWorldPosition(new THREE.Vector3())
  hip.add(travel)
  const length = chain.lengths[0] + chain.lengths[1] - 0.015
  const horizontal = new THREE.Vector2(target.x - hip.x, target.z - hip.z)
  const reach = Math.sqrt(Math.max(0, length * length - (hip.y - target.y) ** 2))
  if (horizontal.length() > reach) horizontal.setLength(reach)
  target.x = hip.x + horizontal.x
  target.z = hip.z + horizontal.y
}

/** @entry A planted foot stays in world space; each new step starts at its visible position. */
export function updateFootwork(rig: PlayerSkeleton, motion: FootworkMotion, player: PlayerState, dt: number): void {
  const speed = Math.hypot(player.movement.currentVel.x, player.movement.currentVel.z)
  const origin = new THREE.Vector3(...player.pos)
  const reset = !motion.initialized || dt > 0.1 || origin.distanceTo(motion.origin) > 0.7
  motion.origin.copy(origin)
  const direction = movementDirection(rig, player)
  const rotation = rig.group.getWorldQuaternion(new THREE.Quaternion())
  const footRotation = footTargetRotation(rotation, direction, player)
  const targets = player.movement.footworkPoint ? groundTargets(rig, player) : legacyGroundTargets(rig, player)
  const pointChanged = motion.lastPoint !== player.movement.footworkPoint
  motion.lastPoint = player.movement.footworkPoint
  if (player.body.phase === 'airborne') {
    airborneFeet(rig, motion, player)
    motion.initialized = false
    return
  }
  // Step towards reachable plants, so a deep lunge does not repeatedly chase
  // an unreachable rear-foot target after reaching its visible limit.
  targets.forEach((target, i) => reachable(i === 0 ? rig.rightLeg : rig.leftLeg, target))
  if (reset) {
    motion.feet.forEach((foot, i) => {
      foot.position.copy(targets[i]); foot.duration = 0; foot.rotation.copy(rotation)
    })
    motion.initialized = true
    motion.moving = false
  }
  if (speed > 0.1 && !motion.moving) {
    motion.next = leadingFoot(player, direction)
    if (!reset && dt > 0 && player.movement.footwork === 'start') {
      // A small split-step widens the base before the directional push-off.
      motion.feet.forEach((foot, i) => {
        foot.from.copy(foot.position)
        foot.to.copy(targets[i])
        foot.offset.copy(foot.to).sub(rig.hips.getWorldPosition(new THREE.Vector3()))
        foot.offset.y = 0
        foot.elapsed = 0
        foot.duration = 0.10
        foot.lift = 0.045
        foot.landingRotation.copy(footRotation)
      })
    }
  }
  // When the rally changes corner, the old support foot must stay planted.
  // Select the new corner's lead foot immediately instead of continuing the
  // previous cadence and making the right foot slide into the next target.
  if (speed > 0.1 && pointChanged) motion.next = leadingFoot(player, direction)
  motion.moving = speed > 0.1
  advanceFeet(rig, motion, player, targets, footRotation, speed, Math.min(dt, 0.05))
  // Let the pelvis yield slightly over a planted support instead of dragging
  // that foot to keep a fixed hip height. The racket shoulder stays independent.
  const drop = Math.max(0, ...[rig.rightLeg, rig.leftLeg].map((chain, i) => {
    const hip = chain.root.getWorldPosition(new THREE.Vector3())
    const foot = motion.feet[i].position
    const length = chain.lengths[0] + chain.lengths[1] - 0.015
    const horizontal = (hip.x - foot.x) ** 2 + (hip.z - foot.z) ** 2
    return hip.y - foot.y - Math.sqrt(Math.max(0, length * length - horizontal))
  }))
  rig.hips.position.y -= Math.min(drop, 0.13)
  rig.hips.updateWorldMatrix(true, true)
  pullHipsToReachFeet(rig, motion)
  const knee = player.movement.footwork === 'lunge'
    ? new THREE.Vector3(player.movement.currentVel.x, 0, player.movement.currentVel.z)
      .applyQuaternion(rig.hips.getWorldQuaternion(new THREE.Quaternion()).invert())
    : new THREE.Vector3(0, 0, 1)
  if (knee.lengthSq() < 0.01 && player.movement.footwork === 'lunge') {
    knee.set(player.movement.targetDir.x, 0, player.movement.targetDir.z)
      .applyQuaternion(rig.hips.getWorldQuaternion(new THREE.Quaternion()).invert())
  }
  if (knee.lengthSq() < 0.01) knee.set(0, 0, 1)
  for (const [i, chain] of [rig.rightLeg, rig.leftLeg].entries()) {
    // IK may constrain the visible pose, but must never drag the stored plant.
    const foot = motion.feet[i]
    const target = foot.position.clone()
    reachable(chain, target)
    poseLimb(chain, rig.hips.worldToLocal(target), knee)
    chain.end.quaternion.copy(chain.end.parent!.getWorldQuaternion(new THREE.Quaternion()).invert()).multiply(foot.rotation)
  }
}

function pullHipsToReachFeet(rig: PlayerSkeleton, motion: FootworkMotion): void {
  const parent = rig.hips.parent
  if (!parent) return
  const correction = new THREE.Vector3()
  for (const [index, chain] of [rig.rightLeg, rig.leftLeg].entries()) {
    const foot = motion.feet[index].position
    const hip = chain.root.getWorldPosition(new THREE.Vector3())
    const horizontal = new THREE.Vector2(foot.x - hip.x, foot.z - hip.z)
    const maxReach = chain.lengths[0] + chain.lengths[1] - 0.015
    const maxHorizontal = Math.sqrt(Math.max(0, maxReach * maxReach - (hip.y - foot.y) ** 2))
    if (horizontal.length() <= maxHorizontal) continue
    const amount = horizontal.length() - maxHorizontal
    horizontal.setLength(amount)
    const candidate = new THREE.Vector3(horizontal.x, 0, horizontal.y)
    if (candidate.lengthSq() > correction.lengthSq()) correction.copy(candidate)
  }
  if (correction.lengthSq() > 1e-8) {
    const next = rig.hips.getWorldPosition(new THREE.Vector3()).add(correction)
    rig.hips.position.copy(parent.worldToLocal(next))
    rig.hips.updateWorldMatrix(true, true)
  }
}

function advanceFeet(rig: PlayerSkeleton, motion: FootworkMotion, player: PlayerState, targets: THREE.Vector3[], rotation: THREE.Quaternion, speed: number, dt: number): void {
  for (const [index, foot] of motion.feet.entries()) {
    const before = foot.position.clone()
    if (!foot.duration) continue
    foot.elapsed = Math.min(foot.elapsed + dt, foot.duration)
    // Simulation ticks can leave microseconds at touchdown. Finish that plant
    // now so a visually grounded foot cannot chase its target for another frame.
    if (foot.duration - foot.elapsed < 0.0001) foot.elapsed = foot.duration
    const remaining = foot.duration - foot.elapsed
    // Braking or changing direction retargets the upcoming touchdown, without
    // moving an already planted foot or restarting the visible swing.
    const landing = rig.hips.getWorldPosition(new THREE.Vector3()).add(foot.offset)
    landing.x += player.movement.currentVel.x * remaining
    landing.z += player.movement.currentVel.z * remaining
    landing.y = ANKLE_HEIGHT
    const travel = new THREE.Vector3(player.movement.currentVel.x, 0, player.movement.currentVel.z).multiplyScalar(remaining)
    reachable(index === 0 ? rig.rightLeg : rig.leftLeg, landing, travel)
    foot.to.lerp(landing, 1 - Math.exp(-dt * 18))
    const t = foot.elapsed / foot.duration
    // Zero velocity at both plants, without a sharp mid-step speed peak.
    const eased = t * t * (3 - 2 * t)
    const previous = foot.position.clone()
    foot.position.copy(foot.from).lerp(foot.to, eased)
    // Lift early, pass the support foot with a bent knee, then settle the heel.
    foot.position.y += Math.sin(Math.PI * t) ** 2 * foot.lift
    const displacement = foot.position.clone().sub(previous)
    const maxDisplacement = MAX_VISIBLE_FOOT_SPEED * dt
    if (displacement.length() > maxDisplacement) {
      foot.position.copy(previous).add(displacement.setLength(maxDisplacement))
    }
    if (dt > 0) foot.rotation.slerp(foot.landingRotation, eased)
    if (t === 1) {
      const remainingDistance = foot.position.distanceTo(foot.to)
      if (remainingDistance < 1e-4) foot.duration = 0
      else {
        foot.from.copy(foot.position)
        foot.elapsed = 0
        foot.duration = Math.max(0.05, remainingDistance * 1.5 / MAX_VISIBLE_FOOT_SPEED)
      }
    }
    // A planted foot is allowed to move only after it has visibly entered a
    // swing. This protects the support phase when input reverses between two
    // render samples and prevents a horizontal ground slide.
    if (before.y <= ANKLE_HEIGHT + 1e-5 && foot.position.y <= ANKLE_HEIGHT + 1e-5) {
      foot.position.x = before.x
      foot.position.z = before.z
      foot.position.y = ANKLE_HEIGHT
    }
  }
  if (dt === 0) return
  const threshold = speed > 0.1 ? 0.16 : 0.04
  let index = motion.next
  if (motion.feet[index].duration || motion.feet[index].position.distanceTo(targets[index]) < threshold) index = index === 0 ? 1 : 0
  const foot = motion.feet[index]
  if (foot.duration) return
  const distance = foot.position.distanceTo(targets[index])
  if (distance < threshold) return
  const other = motion.feet[index === 0 ? 1 : 0]
  // Slow steps retain a planted support. Faster chasse/cross steps can overlap
  // near touchdown, so the support does not slide while chasing a moving hip.
  const chain = index === 0 ? rig.rightLeg : rig.leftLeg
  const supportHip = chain.root.getWorldPosition(new THREE.Vector3())
  supportHip.x += player.movement.currentVel.x * 0.04
  supportHip.z += player.movement.currentVel.z * 0.04
  supportHip.y -= 0.13
  const reach = chain.lengths[0] + chain.lengths[1] - 0.015
  const urgent = supportHip.distanceTo(foot.position) > reach
  if (other.duration && (speed < 3.5 || (!urgent && other.elapsed / other.duration < 0.65))) return
  // A long catch-up step after a turn needs time proportional to its length.
  // Include the hip's travel during that time, so increasing duration does not
  // silently increase the peak foot speed again through touchdown prediction.
  const swingSpeed = Math.max(9, speed * 2.5)
  foot.duration = Math.max(THREE.MathUtils.clamp(0.23 - speed * 0.02, 0.11, 0.23),
    1.5 * distance / (swingSpeed - 1.5 * speed))
  foot.from.copy(foot.position)
  const nextTargets = player.movement.footworkPoint
    ? groundTargets(rig, player, foot.duration)
    : legacyGroundTargets(rig, player, foot.duration)
  foot.to.copy(nextTargets[index])
  const travel = new THREE.Vector3(player.movement.currentVel.x, 0, player.movement.currentVel.z).multiplyScalar(foot.duration)
  reachable(index === 0 ? rig.rightLeg : rig.leftLeg, foot.to, travel)
  foot.offset.copy(foot.to).sub(rig.hips.getWorldPosition(new THREE.Vector3())).sub(travel)
  foot.offset.y = 0
  foot.lift = player.movement.footwork === 'malay' ? 0.22
    : player.movement.footwork === 'cross' ? 0.20 : player.movement.footwork === 'chasse' ? 0.13 : 0.16
  // Leave the floor on the same frame that the horizontal step starts. A
  // grounded first frame makes a support foot appear to slide when the player
  // releases or reverses movement between render samples.
  foot.position.y = ANKLE_HEIGHT
  foot.landingRotation.copy(rotation)
  foot.elapsed = 0
  motion.next = index === 0 ? 1 : 0
}

function airborneFeet(rig: PlayerSkeleton, motion: FootworkMotion, player: PlayerState): void {
  const tuck = Math.sin(Math.PI * THREE.MathUtils.clamp(player.body.elapsed / 0.65, 0, 1))
  for (const [i, chain] of [rig.rightLeg, rig.leftLeg].entries()) {
    const sign = i === 0 ? 1 : -1
    const z = player.body.action === 'scissor' || player.body.action === 'china_jump'
      ? Math.cos(Math.PI * Math.min(player.body.elapsed / 0.43, 1)) * 0.27 * sign : sign * 0.09
    const ankle = rig.hips.localToWorld(new THREE.Vector3(-sign * 0.14, 0, z))
    ankle.y = player.pos[1] + ANKLE_HEIGHT + 0.05 + 0.16 * tuck
    motion.feet[i].position.copy(ankle)
    poseLimb(chain, rig.hips.worldToLocal(ankle), new THREE.Vector3(0, 0, 1))
  }
}
