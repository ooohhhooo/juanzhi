// 窗口外观类型：mac 毛玻璃 / Windows 11 Mica / 其余纯色（Windows 10 不支持 Mica，必须退回纯色）
import assert from 'node:assert/strict'
import { chromeKind, hasOverlay } from '../../src/main/window-chrome.ts'

assert.equal(chromeKind('darwin', '25.5.0'), 'mac')
assert.equal(chromeKind('win32', '10.0.22631'), 'win11')   // Windows 11 23H2
assert.equal(chromeKind('win32', '10.0.22621'), 'win11')   // Windows 11 22H2：Mica 的门槛
assert.equal(chromeKind('win32', '10.0.22620'), 'win11-solid')
assert.equal(chromeKind('win32', '10.0.22000'), 'win11-solid')   // Windows 11 21H2：融合标题栏 + 纯色，不设 Mica
assert.equal(hasOverlay('win11-solid') && hasOverlay('win11'), true)
assert.equal(hasOverlay('plain') || hasOverlay('mac'), false)
assert.equal(chromeKind('win32', '10.0.19045'), 'plain')   // Windows 10 22H2
assert.equal(chromeKind('win32', '6.1.7601'), 'plain')     // Windows 7
assert.equal(chromeKind('win32', 'garbage'), 'plain')
assert.equal(chromeKind('linux', '6.8.0'), 'plain')
console.log('window-chrome.test ✓')
