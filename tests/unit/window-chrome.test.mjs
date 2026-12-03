// 窗口外观类型：mac 毛玻璃 / Windows 11 Mica / 其余纯色（Windows 10 不支持 Mica，必须退回纯色）
import assert from 'node:assert/strict'
import { chromeKind } from '../../src/main/window-chrome.ts'

assert.equal(chromeKind('darwin', '25.5.0'), 'mac')
assert.equal(chromeKind('win32', '10.0.22631'), 'win11')   // Windows 11 23H2
assert.equal(chromeKind('win32', '10.0.22000'), 'win11')   // Windows 11 首个版本
assert.equal(chromeKind('win32', '10.0.19045'), 'plain')   // Windows 10 22H2
assert.equal(chromeKind('win32', '6.1.7601'), 'plain')     // Windows 7
assert.equal(chromeKind('win32', 'garbage'), 'plain')
assert.equal(chromeKind('linux', '6.8.0'), 'plain')
console.log('window-chrome.test ✓')
