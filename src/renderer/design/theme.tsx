/**
 * 主题：跟随系统 + 手动（浅色 / 深色 / 跟随系统），偏好存 localStorage（读写都 try/catch）。
 *
 * - main.tsx 在渲染前调用 `installTheme()`：注入 CSS 变量 <style id="ewb-tokens">，并在 <html> 上写 data-theme，避免首帧闪白。
 * - `<ThemeProvider>` 提供 AntD ConfigProvider（algorithm + token）和 `useTheme()`。
 * - 深色模式下原卷 / 页面图片区域保持白纸：用 `<PaperSheet>`（或 .ewb-sheet 类）包住。
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react'
import { ConfigProvider } from 'antd'
import zhCN from 'antd/locale/zh_CN'
import { antdTheme, cssVariablesText, echartsThemeName, type Mode } from './tokens'

export type ThemePref = 'system' | 'light' | 'dark'

const STORAGE_KEY = 'ewb-theme-pref'
const BIG_KEY = 'ewb-big-text'
const MOTION_KEY = 'ewb-reduced-motion'
const STYLE_ID = 'ewb-tokens'

/** 减少界面动效：system = 跟随系统（prefers-reduced-motion），on = 一律关闭，off = 一律保留 */
export type MotionPref = 'system' | 'on' | 'off'
function readMotionPref(): MotionPref {
  try {
    const v = window.localStorage.getItem(MOTION_KEY)
    if (v === 'on' || v === 'off' || v === 'system') return v
  } catch { /* 用默认 */ }
  return 'system'
}
function systemReduced(): boolean {
  try { return window.matchMedia('(prefers-reduced-motion: reduce)').matches } catch { return false }
}
const resolveReduced = (p: MotionPref): boolean => (p === 'system' ? systemReduced() : p === 'on')
function applyReduced(v: boolean): void {
  document.documentElement.dataset.reducedMotion = v ? 'true' : 'false'
}

function readPref(): ThemePref {
  try {
    const v = window.localStorage.getItem(STORAGE_KEY)
    if (v === 'light' || v === 'dark' || v === 'system') return v
  } catch { /* 隐私模式 / 被禁用：用默认 */ }
  return 'system'
}
function writePref(p: ThemePref): void {
  try { window.localStorage.setItem(STORAGE_KEY, p) } catch { /* 存不上不影响本次使用 */ }
}
function readBig(): boolean {
  try { return window.localStorage.getItem(BIG_KEY) === '1' } catch { return false }
}
function writeBig(v: boolean): void {
  try { window.localStorage.setItem(BIG_KEY, v ? '1' : '0') } catch { /* 存不上不影响本次使用 */ }
}
function applyBig(v: boolean): void {
  if (v) document.documentElement.dataset.bigText = '1'
  else delete document.documentElement.dataset.bigText
}
function systemMode(): Mode {
  try { return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light' } catch { return 'light' }
}
const resolve = (pref: ThemePref): Mode => (pref === 'system' ? systemMode() : pref)

/** 把外观偏好告诉主窗口（毛玻璃材质、Windows 控制按钮颜色跟着换） */
function syncWindowTheme(pref: ThemePref): void {
  try { window.api?.setWindowTheme?.(pref) } catch { /* 没有主进程（预览 / 测试页） */ }
}

function applyMode(mode: Mode): void {
  document.documentElement.dataset.theme = mode
}

/** 注入 CSS 变量并设置 data-theme。幂等，渲染前调用一次即可（ThemeProvider 也会兜底调用）。 */
export function installTheme(): Mode {
  if (!document.getElementById(STYLE_ID)) {
    const el = document.createElement('style')
    el.id = STYLE_ID
    el.textContent = cssVariablesText()
    document.head.prepend(el)
  }
  // 设计系统全局样式挂在 html.ewb-design 下（第一阶段为了隔离预览页；正式启用后永久开启）
  document.documentElement.classList.add('ewb-design')
  // 窗口外观（mac 毛玻璃 / win11 Mica / plain 纯色）：决定外框是否透明、拖动区和侧栏顶部让位；浏览器预览里没有主进程，按 plain
  document.documentElement.dataset.chrome = window.api?.windowChrome ?? 'plain'
  const mode = resolve(readPref())
  applyMode(mode)
  applyBig(readBig())
  applyReduced(resolveReduced(readMotionPref()))
  syncWindowTheme(readPref())
  return mode
}

interface ThemeCtx {
  /** 用户选的：跟随系统 / 浅色 / 深色 */
  pref: ThemePref
  /** 实际生效的 */
  mode: Mode
  setPref: (p: ThemePref) => void
  /** 投屏大字：整个界面放大到 115%（只存在本机 localStorage，不进数据库设置） */
  bigText: boolean
  setBigText: (v: boolean) => void
  /** ECharts 主题名：ewb-light / ewb-dark */
  echartsTheme: 'ewb-light' | 'ewb-dark'
  /** 减少界面动效的设置（默认跟随系统）和实际是否生效 */
  motionPref: MotionPref
  setMotionPref: (p: MotionPref) => void
  reducedMotion: boolean
}

/** 两个汉字的按钮不要自动插空格（「取 消」「保 存」读起来像字距没调好） */
const BUTTON_CONFIG = { autoInsertSpace: false } as const

const Ctx = createContext<ThemeCtx | null>(null)

/** 在组件里读取 / 切换主题：`const { mode, pref, setPref } = useTheme()` */
export function useTheme(): ThemeCtx {
  const c = useContext(Ctx)
  if (!c) throw new Error('useTheme 必须在 ThemeProvider 里使用')
  return c
}

export function ThemeProvider({ children }: { children: React.ReactNode }) {
  const [pref, setPrefState] = useState<ThemePref>(readPref)
  const [sys, setSys] = useState<Mode>(systemMode)
  const [bigText, setBigTextState] = useState<boolean>(readBig)

  useEffect(() => {
    installTheme()
    let mq: MediaQueryList | null = null
    try { mq = window.matchMedia('(prefers-color-scheme: dark)') } catch { /* 无 matchMedia */ }
    if (!mq) return
    const on = () => setSys(mq!.matches ? 'dark' : 'light')
    mq.addEventListener('change', on)
    return () => mq!.removeEventListener('change', on)
  }, [])

  const mode: Mode = pref === 'system' ? sys : pref
  useEffect(() => { applyMode(mode) }, [mode])

  const [motionPref, setMotionPrefState] = useState<MotionPref>(readMotionPref)
  const [sysReduced, setSysReduced] = useState<boolean>(systemReduced)
  useEffect(() => {
    let mq: MediaQueryList | null = null
    try { mq = window.matchMedia('(prefers-reduced-motion: reduce)') } catch { /* 无 matchMedia */ }
    if (!mq) return
    const on = () => setSysReduced(mq!.matches)
    mq.addEventListener('change', on)
    return () => mq!.removeEventListener('change', on)
  }, [])
  const reducedMotion = motionPref === 'system' ? sysReduced : motionPref === 'on'
  useEffect(() => { applyReduced(reducedMotion) }, [reducedMotion])
  const setMotionPref = useCallback((p: MotionPref) => { try { window.localStorage.setItem(MOTION_KEY, p) } catch { /* 存不上不影响本次使用 */ } setMotionPrefState(p) }, [])

  const setPref = useCallback((p: ThemePref) => { writePref(p); syncWindowTheme(p); setPrefState(p) }, [])
  const setBigText = useCallback((v: boolean) => { writeBig(v); applyBig(v); setBigTextState(v) }, [])
  const value = useMemo<ThemeCtx>(() => ({ pref, mode, setPref, bigText, setBigText, echartsTheme: echartsThemeName(mode), motionPref, setMotionPref, reducedMotion }), [pref, mode, setPref, bigText, setBigText, motionPref, setMotionPref, reducedMotion])
  const themeConfig = useMemo(() => antdTheme(mode, reducedMotion), [mode, reducedMotion])

  return (
    <Ctx.Provider value={value}>
      <ConfigProvider locale={zhCN} theme={themeConfig} button={BUTTON_CONFIG}>{children}</ConfigProvider>
    </Ctx.Provider>
  )
}
