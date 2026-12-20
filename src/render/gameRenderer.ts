import { createRenderer } from '@mizy/mz-3d-viewer/renderer'
import * as THREE from 'three'
import type { WebGPURenderer } from 'three/webgpu'

/** Game-owned renderer boundary. The scene never depends on viewer internals. */
export type GameRenderer = WebGPURenderer

/** @entry Create the game's WebGPU renderer through mz-3d-viewer. */
export async function createGameRenderer(canvas: HTMLCanvasElement): Promise<GameRenderer> {
  const renderer = await createRenderer(canvas)
  renderer.setSize(window.innerWidth, window.innerHeight)
  // Keep the game at one device pixel per render pixel. On Retina displays
  // this removes a large amount of fragment work while the court remains
  // crisp through WebGPU antialiasing and the post-process-free scene.
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1))
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1.18
  renderer.shadowMap.enabled = true
  // WebGPU uses the supported PCF path. PCFSoftShadowMap is deprecated by
  // WebGPURenderer and only adds a console warning during startup.
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.domElement.setAttribute('aria-label', '羽毛球单打球场')
  renderer.domElement.tabIndex = 0
  renderer.domElement.style.outline = 'none'
  return renderer
}
