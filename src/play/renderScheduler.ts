export interface RenderSchedulerOptions {
  requestFrame?: (callback: FrameRequestCallback) => number
  cancelFrame?: (handle: number) => void
  frameIntervalMs?: number
  render: (now: number) => void
}

/**
 * Schedules one render for dirty UI and a continuous stream only while the
 * caller has an active simulation. Keeping this boundary small makes it easy
 * to test that menus and paused matches do not retain a frame loop.
 */
export interface RenderScheduler {
  request(): void
  startContinuous(): void
  stopContinuous(): void
  dispose(): void
}

export function createRenderScheduler(options: RenderSchedulerOptions): RenderScheduler {
  const requestFrame = options.requestFrame ?? (callback => window.requestAnimationFrame(callback))
  const cancelFrame = options.cancelFrame ?? (handle => window.cancelAnimationFrame(handle))
  let frame: number | null = null
  let continuous = false
  let disposed = false
  let lastRender = Number.NEGATIVE_INFINITY

  function schedule(): void {
    if (disposed || frame !== null) return
    frame = requestFrame(now => {
      frame = null
      if (disposed) return
      const interval = options.frameIntervalMs ?? 0
      if (interval > 0 && now - lastRender < interval) {
        schedule()
        return
      }
      lastRender = now
      options.render(now)
      if (continuous) schedule()
    })
  }

  return {
    request(): void {
      schedule()
    },
    startContinuous(): void {
      continuous = true
      schedule()
    },
    stopContinuous(): void {
      continuous = false
      if (frame !== null) {
        cancelFrame(frame)
        frame = null
      }
    },
    dispose(): void {
      disposed = true
      continuous = false
      if (frame !== null) cancelFrame(frame)
      frame = null
    },
  }
}
