import { describe, expect, it } from 'vitest'
import { evaluateRhythm, rhythmLabel, rhythmMultiplier } from './rhythm'

describe('击球节奏', () => {
  it('把最佳节拍、可接受节拍和失拍分开', () => {
    expect(evaluateRhythm(0).grade).toBe('perfect')
    expect(evaluateRhythm(-70).grade).toBe('good')
    expect(evaluateRhythm(120).grade).toBe('late')
    expect(evaluateRhythm(280).grade).toBe('miss')
  })

  it('连续好节奏会增加小幅稳定性，失拍会清零', () => {
    const first = evaluateRhythm(10)
    const second = evaluateRhythm(20, first.streak)
    expect(second.streak).toBe(2)
    expect(rhythmMultiplier(second)).toBeGreaterThan(rhythmMultiplier(first))
    expect(evaluateRhythm(280, second.streak).streak).toBe(0)
  })

  it('提供玩家可读的节奏反馈', () => {
    expect(rhythmLabel('perfect')).toBe('完美节奏')
    expect(rhythmLabel('late')).toBe('偏晚')
    expect(rhythmLabel('ready')).toBe('等待节拍')
  })
})
