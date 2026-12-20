import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createGamepadAdapter } from './gamepad'
import type { InputEvent } from './types'

interface FakeButton { pressed: boolean }

function fakeGamepad(): Gamepad {
  return {
    axes: [0, 0, 0, 0],
    buttons: Array.from({ length: 10 }, () => ({ pressed: false })) as GamepadButton[],
    connected: true,
    id: 'Test Controller',
    index: 0,
    mapping: 'standard',
    timestamp: 0,
    vibrationActuator: null,
  } as unknown as Gamepad
}

describe('createGamepadAdapter', () => {
  const originalWindow = (globalThis as typeof globalThis & { window?: EventTarget }).window
  let fakeWindow: EventTarget
  let gamepad: Gamepad
  let getGamepads: ReturnType<typeof vi.fn>

  beforeEach(() => {
    vi.useFakeTimers()
    fakeWindow = new EventTarget()
    gamepad = fakeGamepad()
    getGamepads = vi.fn(() => [gamepad])
    Object.defineProperty(globalThis, 'window', { configurable: true, value: fakeWindow })
    Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: getGamepads })
  })

  afterEach(() => {
    vi.useRealTimers()
    if (originalWindow) Object.defineProperty(globalThis, 'window', { configurable: true, value: originalWindow })
    else Reflect.deleteProperty(globalThis, 'window')
  })

  function button(index: number): FakeButton {
    return gamepad.buttons[index] as unknown as FakeButton
  }

  it('emits movement and aim only after a meaningful stick change', () => {
    const events: InputEvent[] = []
    const adapter = createGamepadAdapter()
    adapter.connect(event => events.push(event))

    const axes = gamepad.axes as number[]
    axes[0] = 0.8
    axes[1] = -0.4
    axes[2] = -0.6
    axes[3] = 0.5
    vi.advanceTimersByTime(33)

    expect(events.map(event => event.action.type)).toEqual(['MOVE', 'AIM'])
    expect(events[0]?.action).toMatchObject({ type: 'MOVE', dir: { x: expect.any(Number), z: expect.any(Number) } })
    expect(events[1]?.action).toMatchObject({ type: 'AIM', aim: { lateral: expect.any(Number), depth: expect.any(Number) } })
    vi.advanceTimersByTime(66)
    expect(events).toHaveLength(2)
    adapter.disconnect()
  })

  it('turns shot buttons into one press and one release', () => {
    const events: InputEvent[] = []
    const adapter = createGamepadAdapter()
    adapter.connect(event => events.push(event))

    button(2).pressed = true
    vi.advanceTimersByTime(33)
    vi.advanceTimersByTime(99)
    button(2).pressed = false
    vi.advanceTimersByTime(33)

    expect(events.map(event => event.action.type)).toEqual(['SWING_START', 'SWING_RELEASE'])
    expect(events[0]?.action).toMatchObject({ type: 'SWING_START', direction: 'up' })
    adapter.disconnect()
  })

  it('exposes connection and button feedback through scoped status listeners', () => {
    const statuses = [] as ReturnType<typeof createGamepadAdapter> extends { getStatus(): infer S } ? S[] : never[]
    const adapter = createGamepadAdapter()
    const unsubscribe = adapter.onStatus(status => statuses.push(status))
    adapter.connect(() => undefined)

    expect(statuses.at(-1)).toMatchObject({ connected: true, label: 'Test Controller' })
    button(0).pressed = true
    vi.advanceTimersByTime(33)
    expect(statuses.at(-1)).toMatchObject({ connected: true, lastButton: 'A' })

    unsubscribe()
    adapter.disconnect()
    expect(adapter.getStatus().connected).toBe(false)
  })
})
