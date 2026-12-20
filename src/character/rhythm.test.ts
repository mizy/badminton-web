import { describe, expect, it } from 'vitest'
import { createRhythmState, recordIncomingLanding, rhythmCue, rhythmLabel, rhythmMultiplier, updateFootworkRhythm } from './rhythm'
import type { MovementState } from './types'

const moving: MovementState = {
  targetDir: { x: 1, z: 0 },
  currentVel: { x: 5, z: 0 },
  gait: 'sprint',
  readiness: 0.9,
  footwork: 'chasse',
  footworkPoint: 'mid-right',
}

describe('脚步节奏', () => {
  it('由连续协调移动建立合拍状态和步频', () => {
    let rhythm = createRhythmState()
    for (let frame = 0; frame < 120; frame++) rhythm = updateFootworkRhythm(rhythm, moving, 1 / 60)
    expect(rhythm.phase).toBe('in_step')
    expect(rhythm.steps).toBeGreaterThanOrEqual(3)
    expect(rhythm.cadence).toBeGreaterThan(1)
    expect(rhythmMultiplier(rhythm)).toBeGreaterThan(1)
  })

  it('高速反向抢步会打断身体协调', () => {
    const rushed = updateFootworkRhythm(createRhythmState(), {
      ...moving,
      targetDir: { x: -1, z: 0 },
    }, 1 / 60)
    expect(rushed.phase).toBe('broken')
    expect(rhythmMultiplier(rushed)).toBeLessThan(0.75)
  })

  it('提供脚步状态文案，并保留初始待机状态', () => {
    expect(rhythmLabel('in_step')).toBe('合拍')
    expect(rhythmLabel('rushed')).toBe('抢步')
    expect(rhythmLabel('idle')).toBe('待机')
    expect(createRhythmState().phase).toBe('idle')
    expect(rhythmCue(createRhythmState())).toBe('')
  })

  it('回中太慢会识别为未准备好下一拍', () => {
    const rhythm = updateFootworkRhythm(
      { ...createRhythmState(), centerDistance: 2.1, score: 0.8, streak: 4 },
      { ...moving, targetDir: { x: 0, z: 0 }, currentVel: { x: 0.35, z: 0 }, readiness: 0.45, footwork: 'recover' },
      1 / 60,
      'grounded',
      { position: [-1.15, 0, 0], side: 0 },
    )
    expect(rhythm.disruption).toBe('late_center')
    expect(rhythm.phase).toBe('broken')
    expect(rhythm.recoveryQuality).toBeLessThan(0.55)
    expect(rhythmCue(rhythm)).toContain('回中慢')
  })

  it('重复落点下高速冲回中会打断身体准备', () => {
    const repeated = recordIncomingLanding(
      recordIncomingLanding(createRhythmState(), [4.2, 0, 1.1]),
      [4.25, 0, 1.12],
    )
    const rhythm = updateFootworkRhythm(
      { ...repeated, centerDistance: 1.3, score: 0.9, streak: 5 },
      { ...moving, currentVel: { x: 4.6, z: 0 }, targetDir: { x: 1, z: 0 }, readiness: 0.85, footwork: 'recover' },
      1 / 60,
      'grounded',
      { position: [-3.8, 0, 0], side: 0 },
    )
    expect(repeated.repeatLandingCount).toBe(1)
    expect(rhythm.disruption).toBe('rushed_center')
    expect(rhythm.phase).toBe('broken')
    expect(rhythmMultiplier(rhythm)).toBeLessThan(0.75)
    expect(rhythmCue(rhythm)).toContain('回中抢')
  })

})
