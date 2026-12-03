/**
 * 窗口外观类型（纯函数，单测直接加载）：
 *  - mac：隐藏标题栏 + vibrancy 毛玻璃；
 *  - win11：titleBarOverlay + Mica 材质（Windows 11 的内部版本号从 22000 起）；
 *  - plain：Windows 10 及更早、Linux：系统标题栏 + 纯色底。
 */
export type ChromeKind = 'mac' | 'win11' | 'plain'

export function chromeKind(platform: string, release: string): ChromeKind {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') {
    const build = Number(release.split('.')[2])
    if (Number.isFinite(build) && build >= 22000) return 'win11'
  }
  return 'plain'
}
