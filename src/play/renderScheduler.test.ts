import { describe, expect, it, vi } from 'vitest'
import { createRenderScheduler } from './renderScheduler'

function harness() {
  let nextHandle = 0
  const callbacks = new Map<number, FrameRequestCallback>()
  const requestFrame = vi.fn((callback: FrameRequestCallback) => {
    const handle = ++nextHandle
    callbacks.set(handle, callback)
    return handle
  })
  const cancelFrame = vi.fn((handle: number) => { callbacks.delete(handle) })
  const render = vi.fn()
  const scheduler = createRenderScheduler({ requestFrame, cancelFrame, render })
  return {
    scheduler,
    requestFrame,
    cancelFrame,
    render,
    flush(now = 100) {
      const [handle, callback] = callbacks.entries().next().value as [number, FrameRequestCallback]
      callbacks.delete(handle)
      callback(now)
    },
    pending: () => callbacks.size,
  }
}

describe('createRenderScheduler', () => {
  it('coalesces dirty renders into one frame', () => {
    const view = harness()
    view.scheduler.request()
    view.scheduler.request()
    expect(view.requestFrame).toHaveBeenCalledTimes(1)
    view.flush(42)
    expect(view.render).toHaveBeenCalledWith(42)
    expect(view.pending()).toBe(0)
  })

  it('keeps a frame loop only during continuous mode', () => {
    const view = harness()
    view.scheduler.startContinuous()
    view.flush()
    expect(view.pending()).toBe(1)
    view.scheduler.stopContinuous()
    expect(view.cancelFrame).toHaveBeenCalledTimes(1)
    expect(view.pending()).toBe(0)
  })

  it('can render once after continuous mode stops', () => {
    const view = harness()
    view.scheduler.startContinuous()
    view.flush()
    view.scheduler.stopContinuous()
    view.scheduler.request()
    expect(view.pending()).toBe(1)
    view.flush(88)
    expect(view.render).toHaveBeenCalledTimes(2)
  })

  it('cancels future work when disposed', () => {
    const view = harness()
    view.scheduler.request()
    view.scheduler.dispose()
    expect(view.cancelFrame).toHaveBeenCalledTimes(1)
    expect(view.pending()).toBe(0)
    view.scheduler.request()
    expect(view.requestFrame).toHaveBeenCalledTimes(1)
  })

  it('caps a high-refresh continuous loop without dropping the pending frame', () => {
    const view = harness()
    const capped = createRenderScheduler({
      requestFrame: view.requestFrame,
      cancelFrame: view.cancelFrame,
      frameIntervalMs: 16,
      render: view.render,
    })
    capped.startContinuous()
    view.flush(100)
    view.flush(108)
    expect(view.render).toHaveBeenCalledTimes(1)
    expect(view.pending()).toBe(1)
    view.flush(116)
    expect(view.render).toHaveBeenCalledTimes(2)
    capped.dispose()
  })
})
