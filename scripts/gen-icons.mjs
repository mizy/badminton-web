// 由 ${ICON_DIR}/icon.svg 渲染 PWA 图标（本机 Chrome headless，无额外依赖；可用 CHROME_PATH 覆盖浏览器路径）
import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

const ROOT = resolve(import.meta.dirname, '..')
const ICON_DIR = join(ROOT, 'public/icons')
const CHROME = process.env.CHROME_PATH ?? '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome'
// [输出文件名, 边长, 模式]；any = 圆角透明，mask = 铺满安全区（apple-touch / maskable 用）
const OUTS = [
  ['apple-touch-icon.png', 180, 'mask'],
  ['icon-192.png', 192, 'any'],
  ['icon-512.png', 512, 'any'],
  ['icon-maskable-512.png', 512, 'mask'],
]

const svg = readFileSync(join(ICON_DIR, 'icon.svg'), 'utf8')
const maskSvg = svg.replace(/\srx="112"/, '')
const tmp = mkdtempSync(join(tmpdir(), 'pwa-icons-'))
try {
  OUTS.forEach(([name, size, mode], i) => {
    const html = join(tmp, `${i}.html`)
    writeFileSync(html, `<!doctype html><meta charset="utf-8"><style>html,body{margin:0;background:transparent}svg{display:block;width:100vw;height:100vh}</style>${mode === 'mask' ? maskSvg : svg}`)
    const png = join(tmp, `${i}.png`)
    execFileSync(CHROME, [
      '--headless=new', '--disable-gpu', '--hide-scrollbars', '--no-sandbox',
      `--user-data-dir=${join(tmp, 'profile')}`, '--force-device-scale-factor=1',
      `--window-size=${size},${size}`, '--default-background-color=00000000',
      `--screenshot=${png}`, `file://${html}`,
    ], { stdio: 'ignore' })
    writeFileSync(join(ICON_DIR, name), readFileSync(png))
    console.log(`wrote ${name}`)
  })
} finally {
  rmSync(tmp, { recursive: true, force: true })
}
