import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { Popover, Skeleton } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, HelpCircle, ShieldCheck, X } from 'lucide-react'
import type { GradeItem, Verdict } from '../../../shared/grading'
import { itemTitle } from '../../../shared/grading'
import { kindOfItem } from '../../../shared/grading-ui'
import type { GradeProgressMark, MarkKind3 } from '../../../shared/grading-ui'
import { grading } from './gradingApi'
import { normBox } from './gradingText'

/** 舞台上的一道题：结果页来自 GradeItem，等待页来自进度事件里的 marks（只有题号和对错） */
export interface StageItem {
  key: string
  id?: number
  no: string
  kind: MarkKind3
  photo: number
  page: number
  box: [number, number, number, number] | null
  title: string
  kid?: string
  right?: string
}

export const stageItemsOf = (items: GradeItem[]): StageItem[] =>
  items.map(it => ({ key: `i${it.id}`, id: it.id, no: it.no, kind: kindOfItem(it), photo: it.photo, page: it.page, box: it.box, title: itemTitle(it.sec, it.no) || '这道题' }))

export const stageMarksOf = (marks: GradeProgressMark[]): StageItem[] => {
  const m = new Map<string, StageItem>()
  for (const x of marks) m.set(`m${x.photo}-${x.page}-${x.no}`, { key: `m${x.photo}-${x.page}-${x.no}`, no: x.no, kind: x.v, photo: x.photo, page: x.page, box: x.box, title: itemTitle(x.sec ?? '', x.no) || `第 ${x.no} 题`, kid: x.kid, right: x.right })
  return [...m.values()]
}

const MARG = 54      // 页边：对错标牌放在这里，不压题干
const PAD = 12
const TAG_TXT: Record<MarkKind3, string> = { right: '对', wrong: '错', unsure: '拿不准' }
const ICON = { right: Check, wrong: X, unsure: HelpCircle }

/** 手绘感的红圈：一笔画，起笔和收笔错开一点，不是正圆。viewBox 100×100 拉伸到题框，pathLength=1 方便用 dashoffset 画出来 */
const RING_PATH = 'M7 56 C4 26 28 6 54 6 C80 5 97 24 95 52 C93 80 70 96 44 94 C20 92 3 74 8 46 C10 34 18 24 30 16'

/** 点页边的标牌：弹出「对 / 错 / 半对」小菜单 */
function MarkMenu({ cur, onPick }: { cur: Verdict | null; onPick: (v: Verdict) => void }) {
  const opts: Array<[Verdict, string]> = [['right', '对'], ['wrong', '错'], ['half', '半对']]
  return (
    <div className="ewb-gr-menu" role="menu" data-testid="grading-mark-menu">
      {opts.map(([v, t]) => (
        <button key={v} type="button" role="menuitem" className={`ewb-gr-menu__it ewb-gr-menu__it--${v}${cur === v ? ' is-on' : ''}`} onClick={() => onPick(v)} data-testid={`grading-mark-${v}`}>{t}</button>
      ))}
    </div>
  )
}

export interface StageProps {
  paperId: string
  items: StageItem[]
  /** 结果页：页边标牌能改对错 */
  onMark?: (key: string, id: number, v: Verdict) => void
  onPick?: (key: string) => void
  /** 放大到这道题（其他题框变淡）；null = 看整页 */
  focusKey?: string | null
  onClearFocus?: () => void
  /** 等待页：已读到的题之外的部分变淡，当前位置画紫色扫描框 */
  waiting?: { reading: boolean; seen: number; ready: boolean }
  /** 没有题时也能看的页（等待页：整理完照片就能看，哪怕还没读出题） */
  fallbackPages?: Array<{ photo: number; page: number }>
}

/** 一页照片 + 页边标牌 + 红圈。focusKey 变化时平移放大到那道题（transform，360ms），空白处 / Esc 回整页 */
function Stage({ paperId, items, onMark, onPick, focusKey, onClearFocus, waiting, photo, page }: StageProps & { photo: number; page: number }) {
  const { data: src, isLoading } = useQuery({
    queryKey: ['grading', 'page', paperId, photo, page], queryFn: () => grading.pageImage(paperId, photo, page), staleTime: 5 * 60_000,
    refetchInterval: q => (waiting && !q.state.data ? 2000 : false)
  })
  const vpRef = useRef<HTMLDivElement>(null)
  const [W, setW] = useState(480)
  const [asp, setAsp] = useState(0.72)     // 宽 / 高
  const [maxH, setMaxH] = useState(720)
  const [pan, setPan] = useState(0)
  const [menu, setMenu] = useState<string | null>(null)

  useLayoutEffect(() => {
    const el = vpRef.current
    if (!el) return
    const measure = () => { setW(Math.max(260, el.clientWidth)); setMaxH(Math.max(420, Math.min(900, window.innerHeight - 300))) }
    measure()
    const ro = new ResizeObserver(measure)
    ro.observe(el)
    window.addEventListener('resize', measure)
    return () => { ro.disconnect(); window.removeEventListener('resize', measure) }
  }, [src])

  const sheetW = W - MARG - PAD
  const imgH = sheetW / asp
  const innerH = imgH + PAD * 2
  const Vh = Math.min(innerH, maxH)
  const maxPan = Math.max(0, innerH - Vh)
  const here = useMemo(() => items.filter(i => i.photo === photo && i.page === page), [items, photo, page])
  const focus = focusKey ? here.find(i => i.key === focusKey) : undefined

  // 图高超过窗口时用滚轮上下移动（自己用 transform 移，这样和放大是同一套）
  useEffect(() => {
    const el = vpRef.current
    if (!el || maxPan <= 0) return
    const onWheel = (e: WheelEvent) => { if (focusKey) return; e.preventDefault(); setPan(p => Math.max(0, Math.min(maxPan, p + e.deltaY))) }
    el.addEventListener('wheel', onWheel, { passive: false })
    return () => el.removeEventListener('wheel', onWheel)
  }, [maxPan, focusKey, src])
  useEffect(() => { setPan(p => Math.min(p, maxPan)) }, [maxPan])

  const px = (i: StageItem) => {
    const b = normBox(i.box)
    if (!b) return null
    return { x: MARG + b.x * sheetW, y: PAD + b.y * imgH, w: b.w * sheetW, h: b.h * imgH }
  }
  let transform = `translate(0px, ${-pan}px) scale(1)`
  if (focus) {
    const r = px(focus)
    if (r) {
      const rw = r.w + MARG, rh = r.h + 24
      const s = Math.max(1, Math.min(2.2, (W * 0.94) / rw, (Vh * 0.8) / rh))
      const cx = r.x + r.w / 2, cy = r.y + r.h / 2
      const tx = Math.max(W - s * W, Math.min(0, W / 2 - s * cx))
      const ty = Math.max(Vh - s * innerH, Math.min(0, Vh / 2 - s * cy))
      transform = `translate(${tx.toFixed(1)}px, ${ty.toFixed(1)}px) scale(${s.toFixed(3)})`
    }
  }

  // 等待页：已读到的位置之下变淡；紫色扫描框在「下一道」的位置
  let frontier: number | null = null
  if (waiting) {
    let bottom = 0
    for (const i of here) { const r = normBox(i.box); if (r) bottom = Math.max(bottom, r.y + r.h) }
    frontier = here.length ? bottom : null
  }

  if (isLoading || !src) {
    return (
      <div className="ewb-gr-stage ewb-gr-stage--empty" data-testid="grading-page-loading">
        {waiting ? <p className="ewb-gr-dim">照片整理好以后会显示在这里</p> : <Skeleton.Image active style={{ width: '100%', height: 360 }} />}
      </div>
    )
  }

  return (
    <div className="ewb-gr-stage" data-testid="grading-page-image" data-focus={focus ? 'true' : 'false'}>
      <div ref={vpRef} className="ewb-gr-stage__vp" style={{ height: Vh }} onClick={e => { if (e.target === e.currentTarget || (e.target as HTMLElement).classList.contains('ewb-gr-stage__in')) onClearFocus?.() }}>
        <div className="ewb-gr-stage__in" style={{ width: W, height: innerH, transform }}>
          <div className="ewb-gr-stage__sheet ewb-sheet" style={{ left: MARG, top: PAD, width: sheetW }}>
            <img src={src} alt={`第 ${photo + 1} 张照片第 ${page + 1} 页`} draggable={false} onLoad={e => { const im = e.currentTarget; if (im.naturalWidth && im.naturalHeight) setAsp(im.naturalWidth / im.naturalHeight) }} />
          </div>
          {waiting && frontier != null && waiting.reading && (
            <div className="ewb-gr-veil" style={{ left: MARG, width: sheetW, top: PAD + frontier * imgH, height: Math.max(0, (1 - frontier) * imgH) }} aria-hidden />
          )}
          {here.map(it => {
            const r = px(it)
            if (!r) return null
            const I = ICON[it.kind]
            const isFocus = focus?.key === it.key
            const dim = !!focus && !isFocus
            const tagLeft = Math.max(4, r.x - 48)
            const editable = !!onMark && it.id != null
            const tag = (
              <button type="button" className={`ewb-gr-tag ewb-gr-tag--${it.kind}`} data-testid="grading-box" data-kind={it.kind} data-no={it.no}
                style={{ left: tagLeft, top: r.y + 2 }} aria-label={`${it.title}：${TAG_TXT[it.kind]}${editable ? '，点一下可以改' : ''}`}
                disabled={!editable} onClick={() => setMenu(m => (m === it.key ? null : it.key))}>
                <I size={12} strokeWidth={3} />{it.kind === 'right' ? null : TAG_TXT[it.kind]}
              </button>
            )
            return (
              <div key={it.key} className={`ewb-gr-q${dim ? ' is-dim' : ''}${isFocus ? ' is-focus' : ''}`} data-kind={it.kind}>
                {it.kind === 'wrong' && (
                  <svg key={isFocus ? 'f' : 'n'} className={`ewb-gr-ring${isFocus ? ' is-draw' : ''}`} data-testid="grading-ring" viewBox="0 0 100 100" preserveAspectRatio="none" aria-hidden
                    style={{ left: r.x - 10, top: r.y - 6, width: r.w + 20, height: r.h + 12 }}>
                    <path d={RING_PATH} pathLength={1} vectorEffect="non-scaling-stroke" />
                  </svg>
                )}
                {it.kind === 'unsure' && <span className="ewb-gr-unsure" style={{ left: r.x - 4, top: r.y - 2, width: r.w + 8, height: r.h + 4 }} aria-hidden />}
                {(onPick && it.kind !== 'right') && <button type="button" className="ewb-gr-qhit" style={{ left: r.x, top: r.y, width: r.w, height: r.h }} tabIndex={-1} aria-label={`看${it.title}`} onClick={() => onPick(it.key)} />}
                {editable ? (
                  <Popover open={menu === it.key} onOpenChange={o => { if (!o) setMenu(null) }} trigger={[]} placement="right" arrow={false} destroyOnHidden
                    content={<MarkMenu cur={it.kind === 'right' ? 'right' : it.kind === 'wrong' ? 'wrong' : null} onPick={v => { setMenu(null); onMark!(it.key, it.id!, v) }} />}>
                    {tag}
                  </Popover>
                ) : tag}
              </div>
            )
          })}
          {waiting?.reading && frontier != null && waiting.ready && (
            <div className="ewb-gr-scan" style={{ left: MARG - 6, width: sheetW + 12, top: PAD + Math.min(frontier, 0.93) * imgH, height: 0.07 * imgH }} aria-hidden data-testid="grading-scan" />
          )}
        </div>
      </div>
    </div>
  )
}

/** 左边的照片区：切页、正在看哪一题、整页 / 放大两种看法；底下一行说明 */
export default function PhotoPane({ paperId, items, onMark, onPick, focusKey, onClearFocus, waiting, fallbackPages, caption }: StageProps & { caption?: React.ReactNode }) {
  const pages = useMemo(() => {
    const m = new Map<string, { photo: number; page: number }>()
    for (const it of items) m.set(`${it.photo}-${it.page}`, { photo: it.photo, page: it.page })
    for (const p of fallbackPages ?? []) m.set(`${p.photo}-${p.page}`, p)
    const l = [...m.values()].sort((a, b) => a.photo - b.photo || a.page - b.page)
    return l.length ? l : [{ photo: 0, page: 0 }]
  }, [items, fallbackPages])
  const [i, setI] = useState(0)
  const idx = Math.min(i, pages.length - 1)
  const pg = pages[idx]
  // 要看的题在别的页：自动翻过去
  useEffect(() => {
    if (!focusKey) return
    const it = items.find(x => x.key === focusKey)
    if (!it) return
    const k = pages.findIndex(p => p.photo === it.photo && p.page === it.page)
    if (k >= 0) setI(k)
  }, [focusKey])  // eslint-disable-line react-hooks/exhaustive-deps
  const focusItem = focusKey ? items.find(x => x.key === focusKey) : undefined
  return (
    <div className="ewb-gr-photo" data-testid="grading-photo-pane">
      <div className="ewb-gr-photo__bar">
        <span className="ewb-gr-pager">
          <button type="button" className="ewb-gr-pager__btn" disabled={idx === 0} onClick={() => setI(idx - 1)} aria-label="上一页" data-testid="grading-page-prev"><ChevronLeft size={16} /></button>
          <span data-testid="grading-page-no">第 {idx + 1} / {pages.length} 页</span>
          <button type="button" className="ewb-gr-pager__btn" disabled={idx >= pages.length - 1} onClick={() => setI(idx + 1)} aria-label="下一页" data-testid="grading-page-next"><ChevronRight size={16} /></button>
        </span>
        {focusItem && <span className="ewb-gr-focuslabel" data-testid="grading-focus-label">正在看：{focusItem.title}</span>}
        {waiting?.reading && !focusItem && waiting.seen > 0 && <span className="ewb-gr-focuslabel ewb-gr-focuslabel--live" data-testid="grading-scan-label"><i className="ewb-gr-dot-live" />正在看第 {waiting.seen + 1} 题</span>}
      </div>
      <PageStageKeyed key={`${pg.photo}-${pg.page}`} paperId={paperId} items={items} onMark={onMark} onPick={onPick} focusKey={focusKey} onClearFocus={onClearFocus} waiting={waiting} photo={pg.photo} page={pg.page} />
      <p className="ewb-gr-photo__cap" data-testid="grading-photo-caption">{caption ?? (waiting ? <><ShieldCheck size={14} aria-hidden />孩子的名字已在本机遮住，不会发给 AI</> : null)}</p>
    </div>
  )
}

function PageStageKeyed(p: StageProps & { photo: number; page: number }) { return <Stage {...p} /> }
