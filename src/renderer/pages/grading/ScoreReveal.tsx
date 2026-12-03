import React, { useEffect, useRef, useState } from 'react'
import { Check, HelpCircle, X } from 'lucide-react'
import type { ScoreInfo } from '../../../shared/grading-ui'

export const reducedMotion = (): boolean =>
  typeof window !== 'undefined' && (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.reducedMotion === 'true')

interface Saved { kind: string; n: number; pending: number; wrong: number; right: number }
const keyOf = (paperId: string) => `ewb.gr.score.${paperId}`
function load(paperId: string): Saved | null {
  try { const v = JSON.parse(localStorage.getItem(keyOf(paperId)) ?? 'null'); return v && typeof v.n === 'number' ? { kind: String(v.kind), n: v.n, pending: Number(v.pending) || 0, wrong: Number(v.wrong) || 0, right: Number(v.right) || 0 } : null } catch { return null }
}
function save(paperId: string, v: Saved): void { try { localStorage.setItem(keyOf(paperId), JSON.stringify(v)) } catch { /* 存不下就下次再播 */ } }

/** 卷面分（老师写的）能滚动的只有整数；「A+」「92.5」这类原样显示 */
export const writtenNumber = (w: string | null | undefined): number | null => (w && /^\d{1,3}$/.test(w.trim()) ? Number(w.trim()) : null)

export interface RevealState {
  /** 现在显示的数字（动画中会变）。有卷面分时是卷面分，没有时是错题数 */
  shown: number | null
  /** reveal = 第一次打开，从 0 滚到最终值；update = 错题数变了，从旧值滚到新值；still = 不播 */
  mode: 'reveal' | 'update' | 'still'
  /** 刚确认完几道拿不准的题（没有就是 0） */
  confirmed: number
  /** 刚改了几道题的对错（没有就是 0） */
  edited: number
}

/**
 * 揭晓：这份卷子第一次被打开时从 0 滚到最终值（1.1 秒，先快后慢）。
 * 有卷面分（老师写的整数）就滚卷面分，卷面分不会因为改对错变；没有卷面分就滚「错 N 题」，改对错、确认拿不准的题之后从旧的滚到新的。
 * 「揭晓过」记在 localStorage（每份卷子一条），第二次打开直接显示。减少动效时不滚。
 */
export function useScoreReveal(paperId: string, info: ScoreInfo | null, written: string | null | undefined): RevealState {
  const wn = writtenNumber(written)
  const kind = wn != null ? 'score' : 'wrong'
  const target = info ? (wn != null ? wn : info.wrong) : null
  const unsure = info?.unsure ?? 0, wrong = info?.wrong ?? 0, right = info?.right ?? 0
  const [st, setSt] = useState<RevealState>({ shown: target, mode: 'still', confirmed: 0, edited: 0 })
  const last = useRef<Saved | null>(null)
  const cur = useRef<number>(target ?? 0)
  const raf = useRef(0)

  useEffect(() => {
    if (target == null) { setSt(s => ({ ...s, shown: null })); return }
    let prev = last.current ?? load(paperId)
    if (prev && prev.kind !== kind) prev = null
    const first = !prev
    const from: number | null = first ? 0 : prev!.n === target ? null : (last.current ? cur.current : prev!.n)
    const mode: RevealState['mode'] = first ? 'reveal' : from == null ? 'still' : 'update'
    const changed = !first && (prev!.wrong !== wrong || prev!.right !== right || prev!.pending !== unsure)
    const confirmed = changed ? Math.max(0, prev!.pending - unsure) : 0
    const edited = changed && confirmed === 0 ? 1 : 0
    last.current = { kind, n: target, pending: unsure, wrong, right }
    save(paperId, last.current)
    cancelAnimationFrame(raf.current)
    if (from == null || reducedMotion()) {
      cur.current = target
      setSt(s => ({ shown: target, mode: from == null ? s.mode : mode, confirmed: changed ? confirmed : s.confirmed, edited: changed ? edited : s.edited }))
      return
    }
    const dur = mode === 'reveal' ? 1100 : 700
    const t0 = performance.now()
    setSt({ shown: from, mode, confirmed, edited })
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
  }, [target, kind, unsure, wrong, right, paperId])  // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => () => cancelAnimationFrame(raf.current), [])
  return st
}

/** 右上角的大数字（卷面分，读不到就是「错 N 题」）+ 对 / 错 / 拿不准胶囊 + 刚确认 / 刚改的小胶囊 */
export function ScoreBlock({ info, reveal, written, fullScore }: { info: ScoreInfo; reveal: RevealState; written: string | null | undefined; fullScore: number | null }) {
  const fresh = reveal.mode === 'reveal'
  const showPill = reveal.confirmed > 0 || reveal.edited > 0
  const wn = writtenNumber(written)
  const text = written && wn == null ? written.trim() : null
  const total = info.right + info.wrong + info.unsure
  return (
    <div className="ewb-gr-score" data-testid="grading-score" data-mode={reveal.mode} data-kind={written ? 'written' : 'wrong'}>
      {written ? (
        <>
          <div className={`ewb-gr-score__num${text ? ' ewb-gr-score__num--text' : ''}`}>
            <b data-testid="grading-score-num">{text ?? reveal.shown ?? '—'}</b>
            {!text && <span>分</span>}
          </div>
          {fullScore ? <div className="ewb-gr-score__full ewb-gr-dim">满分 {fullScore}</div> : null}
        </>
      ) : (
        <>
          <div className="ewb-gr-score__num">
            <span>错</span><b data-testid="grading-score-num">{reveal.shown ?? '—'}</b><span>题</span>
          </div>
          <div className="ewb-gr-score__full ewb-gr-dim">共 {total} 题</div>
        </>
      )}
      <ul className={`ewb-gr-stat ewb-gr-stat--score${fresh ? ' is-pop' : ''}`}>
        <li className="ewb-gr-chip ewb-gr-chip--right" data-testid="grading-count-right"><Check size={13} aria-hidden />对 {info.right}</li>
        <li className="ewb-gr-chip ewb-gr-chip--wrong" data-testid="grading-count-wrong"><X size={13} aria-hidden />错 {info.wrong}</li>
        {info.unsure > 0 && <li className="ewb-gr-chip ewb-gr-chip--unsure" data-testid="grading-count-unsure"><HelpCircle size={13} aria-hidden />拿不准 {info.unsure}</li>}
      </ul>
      {showPill && (
        <span className="ewb-gr-delta" data-testid="grading-delta" key={`${reveal.confirmed}-${reveal.edited}-${info.wrong}-${info.right}`}>
          <Check size={13} aria-hidden />
          {reveal.confirmed > 0 ? `刚确认完 ${reveal.confirmed} 道拿不准的题` : '刚改了 1 道题的对错'}
        </span>
      )}
    </div>
  )
}
