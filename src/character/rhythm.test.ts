import { describe, expect, it } from 'vitest'
import { createRhythmState, rhythmLabel, rhythmMultiplier, updateFootworkRhythm } from './rhythm'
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
  })
})
