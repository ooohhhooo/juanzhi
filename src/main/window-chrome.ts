/**
 * 窗口外观类型（纯函数，单测直接加载）：
 *  - mac：隐藏标题栏 + vibrancy 毛玻璃；
 *  - win11：titleBarOverlay + Mica 材质（Electron 的 backgroundMaterial 要 Windows 11 22H2，内部版本号 22621 起）；
 *  - win11-solid：Windows 11 21H2（22000–22620）：同样融合标题栏，但没有 Mica，用不透明纯色背景（设了透明会变纯黑或纯白）；
 *  - plain：Windows 10 及更早、Linux：系统标题栏 + 纯色底。
 */
export type ChromeKind = 'mac' | 'win11' | 'win11-solid' | 'plain'

export function chromeKind(platform: string, release: string): ChromeKind {
  if (platform === 'darwin') return 'mac'
  if (platform === 'win32') {
    const build = Number(release.split('.')[2])
    if (Number.isFinite(build) && build >= 22621) return 'win11'
    if (Number.isFinite(build) && build >= 22000) return 'win11-solid'
  }
  return 'plain'
}

/** 带融合标题栏（右上角系统控制按钮）的类型 */
export const hasOverlay = (k: ChromeKind): boolean => k === 'win11' || k === 'win11-solid'
