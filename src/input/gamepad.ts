/** 手柄输入适配 — Gamepad API → InputEvent */

import type { ShotAim } from '../character/types'
import type { ShotDirection } from '../character/shotSynthesis'
import type { InputAdapter, InputListener } from './types'

export type GamepadButtonId = 'A' | 'B' | 'X' | 'Y' | 'LB' | 'RB' | 'START'

export interface GamepadMapping {
  moveAxisX: number
  moveAxisY: number
  serveButton: number
  swingButton: number
  pauseButton: number
  aimAxisX?: number
  aimAxisY?: number
  upShotButton?: number
  flatShotButton?: number
  downShotButton?: number
}

export const DEFAULT_GAMEPAD_MAP: GamepadMapping = {
  moveAxisX: 0,
  moveAxisY: 1,
  aimAxisX: 2,
  aimAxisY: 3,
  serveButton: 0,
  swingButton: 1,
  pauseButton: 9,
  upShotButton: 2,
  flatShotButton: 3,
  downShotButton: 1,
}

export interface GamepadStatus {
  connected: boolean
  label: string
  lastButton: GamepadButtonId | null
}

export interface GamepadAdapter extends InputAdapter {
  getStatus(): GamepadStatus
  onStatus(listener: (status: GamepadStatus) => void): () => void
}

const DEAD_ZONE = 0.16
const AIM_EPSILON = 0.025
const POLL_MS = 33

function normalizeAxis(value: number, deadZone = DEAD_ZONE): number {
  if (!Number.isFinite(value) || Math.abs(value) <= deadZone) return 0
  const sign = Math.sign(value)
  return sign * Math.min(1, (Math.abs(value) - deadZone) / (1 - deadZone))
}

function sameAim(left: ShotAim, right: ShotAim): boolean {
  return Math.abs(left.lateral - right.lateral) < AIM_EPSILON && Math.abs(left.depth - right.depth) < AIM_EPSILON
}

export function createGamepadAdapter(
  playerIndex: 0 | 1 = 0,
  mapping: GamepadMapping = DEFAULT_GAMEPAD_MAP,
): GamepadAdapter {
  let listener: InputListener | null = null
  let statusListener: ((status: GamepadStatus) => void) | null = null
  let pollTimer: ReturnType<typeof setTimeout> | null = null
  let connected = false
  let gamepadId = ''
  let lastMove = { x: 0, z: 0 }
  let lastAim: ShotAim = { lateral: 0, depth: 0 }
  const pressed = new Set<number>()
  const activeSwingButtons = new Set<number>()
  let status: GamepadStatus = { connected: false, label: '', lastButton: null }

  function emit(action: Parameters<InputListener>[0]['action']): void {
    listener?.({ action, source: 'gamepad', timestamp: performance.now(), playerIndex })
  }

  function setStatus(next: GamepadStatus): void {
    status = next
    statusListener?.(status)
  }

  function findGamepad(): Gamepad | null {
    if (typeof navigator.getGamepads !== 'function') return null
    const gamepads = navigator.getGamepads()
    const exact = gamepads[playerIndex]
    if (exact?.connected) return exact
    return Array.from(gamepads).find(gamepad => gamepad?.connected) ?? null
  }

  function setConnection(gamepad: Gamepad | null): void {
    const nextConnected = !!gamepad
    if (nextConnected === connected && (!gamepad || gamepad.id === gamepadId)) return
    connected = nextConnected
    gamepadId = gamepad?.id ?? ''
    if (!connected) {
      pressed.clear()
      activeSwingButtons.clear()
      lastMove = { x: 0, z: 0 }
      lastAim = { lateral: 0, depth: 0 }
    }
    setStatus({ connected, label: gamepad?.id || '标准手柄', lastButton: null })
  }

  function announceButton(button: GamepadButtonId): void {
    setStatus({ ...status, lastButton: button })
  }

  function buttonDown(gamepad: Gamepad, index: number | undefined): boolean {
    return index !== undefined && !!gamepad.buttons[index]?.pressed
  }

  function poll(): void {
    if (!listener) return
    const gamepad = findGamepad()
    setConnection(gamepad)
    if (!gamepad) return

    const x = normalizeAxis(gamepad.axes[mapping.moveAxisX] ?? 0)
    const z = normalizeAxis(gamepad.axes[mapping.moveAxisY] ?? 0)
    if (Math.abs(x - lastMove.x) > AIM_EPSILON || Math.abs(z - lastMove.z) > AIM_EPSILON) {
      lastMove = { x, z }
      if (x === 0 && z === 0) emit({ type: 'STOP_MOVE' })
      else {
        const length = Math.hypot(x, z)
        emit({ type: 'MOVE', dir: { x: x / length, z: z / length } })
      }
    }

    const aim: ShotAim = {
      lateral: normalizeAxis(gamepad.axes[mapping.aimAxisX ?? 2] ?? 0),
      depth: -normalizeAxis(gamepad.axes[mapping.aimAxisY ?? 3] ?? 0),
    }
    if (!sameAim(aim, lastAim)) {
      lastAim = aim
      emit({ type: 'AIM', aim: { ...aim } })
    }

    const serveButton = mapping.serveButton
    if (buttonDown(gamepad, serveButton) && !pressed.has(serveButton)) {
      pressed.add(serveButton)
      announceButton('A')
      emit({ type: 'SERVE_OR_JUMP' })
    } else if (!buttonDown(gamepad, serveButton)) {
      pressed.delete(serveButton)
    }

    const pauseButton = mapping.pauseButton
    if (buttonDown(gamepad, pauseButton) && !pressed.has(pauseButton)) {
      pressed.add(pauseButton)
      announceButton('START')
      emit({ type: 'PAUSE' })
    } else if (!buttonDown(gamepad, pauseButton)) {
      pressed.delete(pauseButton)
    }

    const shotButtons: readonly [number | undefined, GamepadButtonId, ShotDirection][] = [
      [mapping.upShotButton, 'X', 'up'],
      [mapping.flatShotButton, 'Y', 'flat'],
      [mapping.downShotButton ?? mapping.swingButton, 'B', 'down'],
    ]
    for (const [index, button, direction] of shotButtons) {
      if (index === undefined) continue
      const down = buttonDown(gamepad, index)
      const wasDown = pressed.has(index)
      if (down && !wasDown) {
        pressed.add(index)
        activeSwingButtons.add(index)
        announceButton(button)
        emit({ type: 'SWING_START', direction, aim: { ...lastAim } })
      } else if (!down && wasDown) {
        pressed.delete(index)
        if (activeSwingButtons.delete(index)) emit({ type: 'SWING_RELEASE' })
      }
    }
  }

  function schedulePoll(): void {
    if (!listener || !connected || pollTimer !== null) return
    pollTimer = setTimeout(() => {
      pollTimer = null
      poll()
      schedulePoll()
    }, POLL_MS)
  }

  function onGamepadConnected(event: Event): void {
    const gamepad = (event as GamepadEvent).gamepad
    if (gamepad.index === playerIndex || !connected) {
      setConnection(gamepad)
      schedulePoll()
    }
  }

  function onGamepadDisconnected(event: Event): void {
    const gamepad = (event as GamepadEvent).gamepad
    if (gamepad.id === gamepadId || gamepad.index === playerIndex) setConnection(null)
  }

  function clearTimer(): void {
    if (pollTimer !== null) clearTimeout(pollTimer)
    pollTimer = null
  }

  return {
    connect(nextListener): void {
      if (listener) return
      listener = nextListener
      window.addEventListener('gamepadconnected', onGamepadConnected)
      window.addEventListener('gamepaddisconnected', onGamepadDisconnected)
      setConnection(findGamepad())
      poll()
      schedulePoll()
    },
    disconnect(): void {
      if (!listener) return
      clearTimer()
      window.removeEventListener('gamepadconnected', onGamepadConnected)
      window.removeEventListener('gamepaddisconnected', onGamepadDisconnected)
      setConnection(null)
      listener = null
      pressed.clear()
      activeSwingButtons.clear()
    },
    getStatus(): GamepadStatus {
      return { ...status }
    },
    onStatus(nextListener): () => void {
      statusListener = nextListener
      nextListener({ ...status })
      return () => {
        if (statusListener === nextListener) statusListener = null
      }
    },
  }
}
