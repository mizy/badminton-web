/** Video clips own visual playback only; GameState still owns travel and contact. */
import * as THREE from 'three'
import type { PlayerState } from '../character/types'
import { findHumanoidBones } from './humanoidModel'

type VideoMotion = 'ready-start' | 'cross-approach' | 'front-forehand' | 'front-backhand'
  | 'rear-forehand' | 'rear-backhand' | 'forehand-recover' | 'backhand-recover'
const MOTIONS: VideoMotion[] = ['ready-start', 'cross-approach', 'front-forehand', 'front-backhand',
  'rear-forehand', 'rear-backhand', 'forehand-recover', 'backhand-recover']

/** Current movement selects a clip; the previous approach supplies recovery side. */
export function selectVideoMotion(player: PlayerState, previous: VideoMotion | null): VideoMotion | null {
  const { currentVel, footwork, footworkPoint } = player.movement
  const speed = Math.hypot(currentVel.x, currentVel.z)
  const backhand = footworkPoint?.endsWith('left') ?? player.grip === 'backhand'
  const recovery = previous?.includes('backhand') ? 'backhand-recover'
    : previous?.includes('forehand') ? 'forehand-recover' : backhand ? 'backhand-recover' : 'forehand-recover'
  const forward = currentVel.x * (player.side === 0 ? 1 : -1)
  const returning = footworkPoint?.startsWith('front') && forward < -0.1
    || footworkPoint?.startsWith('back') && forward > 0.1
  if (footwork === 'recover' || returning) return recovery
  if (speed < 0.1 && footwork !== 'lunge') return null
  if (footwork === 'start') return 'ready-start'
  if (footworkPoint?.startsWith('back')) return backhand ? 'rear-backhand' : 'rear-forehand'
  if (footworkPoint?.startsWith('front') && footwork !== 'cross') return backhand ? 'front-backhand' : 'front-forehand'
  return 'cross-approach'
}
/** @entry One mixer per skin; the model binding calls this before contact IK. */
export function createVideoAnimation(model: THREE.Group, clips: THREE.AnimationClip[]):
  ((player: PlayerState, elapsed: number) => PlayerState['grip'] | undefined) | undefined {
  const sources = MOTIONS.map(name => clips.find(clip => clip.name === name))
  if (sources.some(clip => !clip)) return undefined
  // Normalize each root before mixing. Removing the new clip's heading after
  // a crossfade would also rotate the old pose and cause an instant foot jump.
  const selectedClips = sources.map(source => {
    const clip = source!.clone()
    const track = clip.tracks.find(track => track.name === 'Hips.quaternion')!
    const inverse = new THREE.Quaternion().fromArray(track.values).invert()
    for (let i = 0; i < track.values.length; i += 4) {
      new THREE.Quaternion().fromArray(track.values, i).premultiply(inverse).toArray(track.values, i)
    }
    // The source selections are not authored loops. Close the last few samples
    // onto the opening pose before repeating them in continuous locomotion.
    for (const track of clip.tracks) {
      const size = track.getValueSize()
      for (let i = 0; i < track.times.length; i++) {
        const blend = THREE.MathUtils.clamp((track.times[i] - clip.duration + 0.16) / 0.16, 0, 1)
        if (track.name.endsWith('.quaternion')) {
          new THREE.Quaternion().fromArray(track.values, i * size)
            .slerp(new THREE.Quaternion().fromArray(track.values), blend).toArray(track.values, i * size)
        } else {
          for (let j = 0; j < size; j++) track.values[i * size + j] = THREE.MathUtils.lerp(track.values[i * size + j], track.values[j], blend)
        }
      }
    }
    return clip
  })
  const bones = findHumanoidBones(model)
  const hips = bones.hips!
  const pose = new THREE.Group()
  pose.add(hips.clone(true))
  // The gameplay footwork solver owns the hips and both legs. Video clips only
  // provide upper-body posture here. Letting the mixer write leg rotations and
  // then asking the procedural solver to plant the same feet creates a second
  // world-space owner and visible skin/source divergence.
  const samples: { node: THREE.Object3D; sample: THREE.Object3D }[] = []
  hips.traverse(node => {
    // Spine / neck / head remain owned by the procedural badminton stance.
    // The source clips contain camera-facing torso sway which is useful for a
    // generic locomotion demo, but it makes a reachable contact look like the
    // player is falling sideways when layered over a planted badminton pose.
    if (node instanceof THREE.Bone && /^(?:Left|Right)(?:Shoulder|Arm|ForeArm|Hand)$/.test(node.name)) {
      samples.push({ node, sample: pose.getObjectByName(node.name)! })
    }
  })
  const mixer = new THREE.AnimationMixer(pose)
  const actions = selectedClips.map(clip => mixer.clipAction(clip!))
  let current: THREE.AnimationAction | undefined
  let approach: VideoMotion | null = null
  let lastTime = 0
  let weight = 0
  return (player, elapsed) => {
    const reset = elapsed < lastTime || elapsed - lastTime > 0.25
    const dt = reset ? 0 : Math.min(0.05, Math.max(0, elapsed - lastTime))
    lastTime = elapsed
    if (reset) { mixer.stopAllAction(); current = undefined; weight = 0; approach = null }
    const id = selectVideoMotion(player, approach)
    if (id && !id.endsWith('recover') && id !== 'ready-start') approach = id
    const next = id ? actions[MOTIONS.indexOf(id)] : undefined
    if (next && current !== next) {
      next.reset().setEffectiveWeight(1).play()
      current?.crossFadeTo(next, 0.24, false)
      current = next
    }
    const speed = Math.hypot(player.movement.currentVel.x, player.movement.currentVel.z)
    current?.setEffectiveTimeScale(id === 'ready-start' ? 3 : THREE.MathUtils.clamp(speed / 3, 0.8, 1.8))
    mixer.update(dt)
    const enabled = !!id && player.body.phase === 'grounded'
    weight = THREE.MathUtils.lerp(weight, enabled ? 1 : 0, 1 - Math.exp(-dt * 18))
    if (player.body.phase !== 'grounded') weight = 0
    if (weight < 0.001 || !current) return undefined
    const freeArm = player.swing.phase === 'ready'
    for (const { node, sample } of samples) {
      if (freeArm) node.quaternion.slerp(sample.quaternion, weight)
    }
    model.updateWorldMatrix(true, true)
    // The binding's upper-body contact solve follows these changed hips/legs.
    return freeArm && weight > 0.5 ? current.getClip().name.includes('backhand') ? 'backhand' : 'forehand' : undefined
  }
}
