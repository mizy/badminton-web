import { startGame } from './play/start'

let dispose: (() => void) | undefined
void startGame().then(cleanup => { dispose = cleanup }).catch(error => {
  console.error(error)
  const message = error instanceof Error ? error.message : 'WebGPU 初始化失败。'
  document.body.innerHTML = `<main style="min-height:100vh;display:grid;place-items:center;background:#101d33;color:#f5f7fb;font:16px system-ui;padding:32px;text-align:center"><section><h1>Rally Arena</h1><p>${message}</p><small>请确认浏览器已开启硬件加速，并使用支持 WebGPU 的 Chrome 或 Edge。</small></section></main>`
})
if (import.meta.hot) import.meta.hot.dispose(() => dispose?.())
