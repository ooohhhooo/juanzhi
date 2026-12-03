/**
 * 投屏模式（开会讲学情用）：侧栏收起、字号放大到 125%、隐藏编辑 / 删除 / 导出 / 筛选，分隔线加深。
 * 只是临时放大，不改设置里的「投屏大字」。进入：侧栏「投屏」按钮或 ⌘⇧P / Ctrl+Shift+P；退出：Esc 或底部浮条。
 * 页面（总览、学情总览）用 <Spotlight> 把条目做成聚光灯，当前项由这里的 index 决定，← → 切换，空格展开 / 收起原题。
 */
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react'

interface PresentCtx {
  active: boolean
  enter: () => void
  exit: () => void
  toggle: () => void
  index: number
  count: number
  /** 页面登记自己有多少条 */
  setCount: (n: number) => void
  expanded: boolean
  toggleExpanded: () => void
  step: (d: number) => void
}

const Ctx = createContext<PresentCtx | null>(null)

const NOOP: PresentCtx = { active: false, enter: () => undefined, exit: () => undefined, toggle: () => undefined, index: 0, count: 0, setCount: () => undefined, expanded: true, toggleExpanded: () => undefined, step: () => undefined }
export function usePresent(): PresentCtx { return useContext(Ctx) ?? NOOP }

/** 键盘在输入框里时，不抢按键 */
function typing(t: EventTarget | null): boolean {
  const el = t as HTMLElement | null
  if (!el || !el.tagName) return false
  return el.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(el.tagName)
}

export function PresentProvider({ children }: { children: React.ReactNode }) {
  const [active, setActive] = useState(false)
  const [index, setIndex] = useState(0)
  const [count, setCountState] = useState(0)
  const [expanded, setExpanded] = useState(true)
  const countRef = useRef(0)

  const setCount = useCallback((n: number) => {
    countRef.current = n
    setCountState(n)
    setIndex(i => Math.min(i, Math.max(0, n - 1)))
  }, [])
  const enter = useCallback(() => { setIndex(0); setExpanded(true); setActive(true) }, [])
  const exit = useCallback(() => setActive(false), [])
  const toggle = useCallback(() => setActive(a => { if (!a) { setIndex(0); setExpanded(true) } return !a }), [])
  const step = useCallback((d: number) => setIndex(i => Math.max(0, Math.min(Math.max(0, countRef.current - 1), i + d))), [])
  const toggleExpanded = useCallback(() => setExpanded(e => !e), [])

  // html 上的标记：CSS 据此收起侧栏、放大字号、隐藏编辑类控件
  useEffect(() => {
    const el = document.documentElement
    if (active) el.dataset.present = '1'; else delete el.dataset.present
    return () => { delete el.dataset.present }
  }, [active])

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); toggle(); return }
      if (!active || typing(e.target)) return
      if (e.key === 'Escape') { e.preventDefault(); exit(); return }
      if (e.key === 'ArrowRight' || e.key === 'ArrowDown' || e.key === 'PageDown') { e.preventDefault(); step(1) }
      else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp' || e.key === 'PageUp') { e.preventDefault(); step(-1) }
      else if (e.key === ' ') { e.preventDefault(); toggleExpanded() }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [active, toggle, exit, step, toggleExpanded])

  const value = useMemo<PresentCtx>(() => ({ active, enter, exit, toggle, index, count, setCount, expanded, toggleExpanded, step }), [active, enter, exit, toggle, index, count, setCount, expanded, toggleExpanded, step])
  return <Ctx.Provider value={value}>{children}</Ctx.Provider>
}

/** 底部浮条：← 上一条 1 / N 下一条 → · 空格 展开原题 · Esc 退出投屏 */
export function PresentBar() {
  const p = usePresent()
  if (!p.active) return null
  return (
    <div className="ewb-present-bar" role="toolbar" aria-label="投屏控制" data-testid="present-bar">
      <button type="button" className="ewb-present-bar__btn" onClick={() => p.step(-1)} disabled={p.index <= 0} aria-label="上一条"><kbd>←</kbd>上一条</button>
      <span className="ewb-present-bar__pg" data-testid="present-page">{p.count > 0 ? `${p.index + 1} / ${p.count}` : '0 / 0'}</span>
      <button type="button" className="ewb-present-bar__btn" onClick={() => p.step(1)} disabled={p.index >= p.count - 1} aria-label="下一条">下一条<kbd>→</kbd></button>
      <span className="ewb-present-bar__sep" aria-hidden />
      <button type="button" className="ewb-present-bar__btn" onClick={p.toggleExpanded} data-testid="present-expand"><kbd>空格</kbd>{p.expanded ? '收起原题' : '展开原题'}</button>
      <span className="ewb-present-bar__sep" aria-hidden />
      <button type="button" className="ewb-present-bar__btn ewb-present-bar__btn--dim" onClick={p.exit} data-testid="present-exit"><kbd>Esc</kbd>退出投屏</button>
    </div>
  )
}

export interface SpotItem {
  key: string
  title: React.ReactNode
  sub?: React.ReactNode
  /** 右侧大数字，如 46% */
  value: string
  valueLabel: string
  /** 0–1，错误率条 */
  bar: number
  /** 条的颜色：rose = 错误率（玫红只表示易错 / 错题），primary = 出现率等中性指标 */
  tone?: 'rose' | 'primary'
  /** 展开后的内容（原题、趋势、建议的课） */
  detail?: React.ReactNode
}

/** 聚光灯列表：当前项展开，其余变淡。条目数登记到 PresentProvider。 */
export function Spotlight({ items, testid }: { items: SpotItem[]; testid?: string }) {
  const p = usePresent()
  const refs = useRef<Array<HTMLLIElement | null>>([])
  useEffect(() => { p.setCount(items.length) }, [items.length])   // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const el = refs.current[p.index]
    if (!el) return
    // 第一条回到页面顶部（带上结论大字），其余居中
    if (p.index === 0) el.closest('.ewb-main')?.scrollTo({ top: 0 }); else el.scrollIntoView({ block: 'center', behavior: 'auto' })
  }, [p.index])
  return (
    <ol className="ewb-spot" data-testid={testid ?? 'spotlight'}>
      {items.map((it, i) => {
        const cur = i === p.index
        return (
          <li key={it.key} ref={el => { refs.current[i] = el }} className={`ewb-spot__it${cur ? ' is-current' : ' is-dim'}`} data-current={cur ? '1' : '0'} data-tone={it.tone ?? 'rose'} data-testid="spot-item" onClick={() => { if (!cur) p.step(i - p.index) }}>
            <span className="ewb-spot__rk">{i + 1}</span>
            <div className="ewb-spot__main">
              <div className="ewb-spot__kp">{it.title}</div>
              {it.sub && <div className="ewb-spot__sub">{it.sub}</div>}
            </div>
            <div className="ewb-spot__pct">
              <b>{it.value}</b>
              <small>{it.valueLabel}</small>
              <span className="ewb-spot__track"><i style={{ width: `${Math.max(2, Math.min(100, it.bar * 100))}%` }} /></span>
            </div>
            {cur && p.expanded && it.detail && <div className="ewb-spot__detail" data-testid="spot-detail">{it.detail}</div>}
          </li>
        )
      })}
    </ol>
  )
}

/** 投屏页的外框：顶部一行范围说明 + 「投屏中」，大字一句结论，下面是聚光灯列表 */
export function PresentFrame({ meta, headline, children }: { meta: React.ReactNode; headline: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="ewb-page ewb-present" data-testid="present-view">
      <div className="ewb-present__bar0"><span>{meta}</span><span className="ewb-present__live"><i aria-hidden />投屏中 · 字号 125%</span></div>
      <h1 className="ewb-present__h1" data-testid="present-headline">{headline}</h1>
      {children}
    </div>
  )
}

/** 每个月的错误率小折线（投屏展开区用）。points：x 轴标签 + 0–1 的比例 */
export function MonthTrend({ points, label }: { points: Array<{ label: string; rate: number }>; label: string }) {
  if (points.length === 0) return null
  const W = 320, H = 78, padX = 22
  const max = Math.max(0.05, ...points.map(p => p.rate))
  const x = (i: number) => (points.length === 1 ? W / 2 : padX + (i * (W - padX * 2)) / (points.length - 1))
  const y = (r: number) => 14 + (1 - r / max) * 34
  const line = points.map((p, i) => `${x(i)},${y(p.rate)}`).join(' ')
  return (
    <div className="ewb-spot__box ewb-spot__box--line ewb-spot__trend" data-testid="spot-trend">
      <div className="ewb-spot__lab">{label}</div>
      <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={label}>
        {points.length > 1 && <polyline points={line} fill="none" stroke="var(--ewb-red)" strokeWidth="3" strokeLinecap="round" strokeLinejoin="round" />}
        {points.map((p, i) => <circle key={i} cx={x(i)} cy={y(p.rate)} r={i === points.length - 1 ? 6 : 5} fill="var(--ewb-page)" stroke="var(--ewb-red)" strokeWidth="3" />)}
        {points.map((p, i) => <text key={`t${i}`} x={x(i)} y={H - 4} textAnchor="middle">{`${p.label} ${Math.round(p.rate * 100)}%`}</text>)}
      </svg>
    </div>
  )
}
