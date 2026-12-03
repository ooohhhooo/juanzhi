import React, { useEffect, useRef, useState } from 'react'
import { Check, HelpCircle, X } from 'lucide-react'
import type { ScoreInfo } from '../../../shared/grading-ui'

export const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.reducedMotion === 'true')

interface Saved { score: number; pending: number }
const keyOf = (paperId: string) => `ewb.gr.score.${paperId}`
function load(paperId: string): Saved | null {
  try { const v = JSON.parse(localStorage.getItem(keyOf(paperId)) ?? 'null'); return v && typeof v.score === 'number' ? { score: v.score, pending: Number(v.pending) || 0 } : null } catch { return null }
}
function save(paperId: string, v: Saved): void { try { localStorage.setItem(keyOf(paperId), JSON.stringify(v)) } catch { /* 存不下就下次再播 */ } }

export interface RevealState {
  /** 现在显示的数字（动画中会变） */
  shown: number | null
  /** reveal = 第一次打开，从 0 滚到分数；update = 分数变了，从旧分滚到新分；still = 不播 */
  mode: 'reveal' | 'update' | 'still'
  delta: number
  /** 刚确认完几道拿不准的题（没有就是 0） */
  confirmed: number
}

/**
 * 分数揭晓：这份卷子第一次被打开时从 0 滚到最终分（1.1 秒，先快后慢）；之后分数变了（确认了拿不准的题、点页边改了对错），从旧分滚到新分。
 * 「揭晓过」记在 localStorage（每份卷子一条），第二次打开直接显示。减少动效时不滚，直接跳到最终分。
 */
export function useScoreReveal(paperId: string, info: ScoreInfo | null): RevealState {
  const target = info && info.score != null ? info.score : null
  const unsure = info?.unsure ?? 0
  const [st, setSt] = useState<RevealState>({ shown: target, mode: 'still', delta: 0, confirmed: 0 })
  const last = useRef<{ score: number; pending: number } | null>(null)
  const cur = useRef<number>(target ?? 0)
  const raf = useRef(0)

  useEffect(() => {
    if (target == null) { setSt(s => ({ ...s, shown: null })); return }
    const prev = last.current ?? load(paperId)
    let from: number | null
    let mode: RevealState['mode']
    if (!prev) { from = 0; mode = 'reveal' }
    else if (prev.score === target) { from = null; mode = 'still' }
    else { from = last.current ? cur.current : prev.score; mode = 'update' }
    const confirmed = prev && mode === 'update' ? Math.max(0, prev.pending - unsure) : 0
    const delta = prev && mode === 'update' ? target - prev.score : 0
    last.current = { score: target, pending: unsure }
    save(paperId, last.current)
    cancelAnimationFrame(raf.current)
    if (from == null || reducedMotion()) {
      cur.current = target
      setSt(s => ({ shown: target, mode: from == null ? s.mode : mode, delta: from == null ? s.delta : delta, confirmed: from == null ? s.confirmed : confirmed }))
      return
    }
    const dur = mode === 'reveal' ? 1100 : 700
    const t0 = performance.now()
    setSt({ shown: from, mode, delta, confirmed })
    const f = from
    const tick = (now: number) => {
      const t = Math.min(1, (now - t0) / dur)
      const e = 1 - Math.pow(1 - t, 3)
      const v = Math.round(f + (target - f) * e)
      cur.current = v
      setSt(s => ({ ...s, shown: v }))
      if (t < 1) raf.current = requestAnimationFrame(tick)
    }
    raf.current = requestAnimationFrame(tick)
    return () => cancelAnimationFrame(raf.current)
  }, [target, unsure, paperId])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return st
}

/** 右上角的大分数 + 对 / 错 / 拿不准胶囊 + 分数变化的小胶囊 */
export function ScoreBlock({ info, reveal }: { info: ScoreInfo; reveal: RevealState }) {
  const fresh = reveal.mode === 'reveal'
  const showPill = reveal.mode === 'update' && (reveal.delta !== 0 || reveal.confirmed > 0)
  return (
    <div className="ewb-gr-score" data-testid="grading-score" data-mode={reveal.mode}>
      <div className="ewb-gr-score__num">
        <b data-testid="grading-score-num">{reveal.shown ?? '—'}</b>
        {reveal.shown != null && <span>分</span>}
      </div>
      <div className="ewb-gr-score__full ewb-gr-dim">满分 {info.full} · 按对错题数折算</div>
      <ul className={`ewb-gr-stat ewb-gr-stat--score${fresh ? ' is-pop' : ''}`}>
        <li className="ewb-gr-chip ewb-gr-chip--right" data-testid="grading-count-right"><Check size={13} aria-hidden />对 {info.right}</li>
        <li className="ewb-gr-chip ewb-gr-chip--wrong" data-testid="grading-count-wrong"><X size={13} aria-hidden />错 {info.wrong}</li>
        {info.unsure > 0 && <li className="ewb-gr-chip ewb-gr-chip--unsure" data-testid="grading-count-unsure"><HelpCircle size={13} aria-hidden />拿不准 {info.unsure}</li>}
      </ul>
      {showPill && (
        <span className="ewb-gr-delta" data-testid="grading-delta" key={`${reveal.delta}-${reveal.confirmed}`}>
          <Check size={13} aria-hidden />
          {reveal.confirmed > 0 ? `刚确认完 ${reveal.confirmed} 道拿不准的题` : '刚改了对错'}
          {reveal.delta !== 0 ? ` · ${reveal.delta > 0 ? '+' : '−'}${Math.abs(reveal.delta)} 分` : ''}
        </span>
      )}
    </div>
  )
}
