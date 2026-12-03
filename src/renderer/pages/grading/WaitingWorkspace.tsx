import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Switch } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Bell, Check, X } from 'lucide-react'
import type { GradeResult } from '../../../shared/grading'
import { clock, secText } from '../../../shared/grading-ui'
import { grading } from './gradingApi'
import PhotoPane, { stageMarksOf } from './PhotoPane'
import { validGrade } from './gradingText'

const STEPS: Array<{ title: string; desc: string }> = [
  { title: '整理照片', desc: '转正、拆页、遮住名字' },
  { title: '一道一道看老师的红笔和孩子的答案', desc: '' },
  { title: '找出考的知识点，对上课程', desc: '' },
  { title: '写错题讲解、举一反三和家长话术', desc: '' }
]

/** 批改中的等待工作区：左边照片（读过的题在页边出对错），右边四步白话进度、已发现的错题。所有数字都来自主进程发来的真实进度 */
export default function WaitingWorkspace({ r, prog, queuedBehind }: { r: GradeResult; prog?: JobProgress; queuedBehind: number }) {
  const { paper } = r
  const qc = useQueryClient()
  const g = validGrade(paper.status, prog?.grade)
  const mountAt = useRef(Date.now())
  const [now, setNow] = useState(Date.now())
  useEffect(() => { const t = setInterval(() => setNow(Date.now()), 1000); return () => clearInterval(t) }, [])

  const stepNow = paper.status === 'queued' ? 0 : g ? g.step : paper.status === 'preparing' ? 1 : paper.status === 'reading' ? 2 : 3
  const startedAt = g?.startedAt ?? mountAt.current
  const marks = g?.marks ?? []
  const stageItems = useMemo(() => stageMarksOf(marks), [marks])
  const wrongItems = stageItems.filter(i => i.kind === 'wrong')
  const seen = g?.seen ?? 0

  // 每张错题卡第一次出现的时间：打开页面时已经有的不标「新」、不写「刚刚」
  const firstSeen = useRef(new Map<string, number | null>())
  const initial = useRef(true)
  for (const w of wrongItems) if (!firstSeen.current.has(w.key)) firstSeen.current.set(w.key, initial.current ? null : Date.now())
  if (stageItems.length || stepNow >= 2) initial.current = false
  const cards = [...wrongItems].reverse().sort((a, b) => (firstSeen.current.get(b.key) ?? 0) - (firstSeen.current.get(a.key) ?? 0))
  const newestKey = cards.length && firstSeen.current.get(cards[0].key) && now - (firstSeen.current.get(cards[0].key) as number) < 30_000 ? cards[0].key : null
  const ago = (k: string): string => {
    const t = firstSeen.current.get(k)
    if (!t) return ''
    const s = Math.max(0, Math.round((now - t) / 1000))
    return s < 8 ? '刚刚' : s < 60 ? `${s} 秒前` : `${Math.floor(s / 60)} 分钟前`
  }

  const { data: prefs } = useQuery({ queryKey: ['grading', 'prefs'], queryFn: () => grading.prefsGet() })
  const notify = prefs?.notify !== false
  const setNotify = async (v: boolean) => { await grading.prefsSet({ notify: v }); void qc.invalidateQueries({ queryKey: ['grading', 'prefs'] }) }

  const frac = g?.readTotal ? Math.round(((g.readDone ?? 0) / g.readTotal) * 100) : 0
  const reading = stepNow === 2
  const fallbackPages = useMemo(() => Array.from({ length: Math.max(1, paper.photoCount) }, (_, p) => ({ photo: p, page: 0 })), [paper.photoCount])

  return (
    <div className="ewb-gr-wait" data-testid="grading-busy-panel" data-step={stepNow}>
      <div className="ewb-gr-wait__top">
        <p className="ewb-gr-wait__lead">卷知正在一道一道看老师的红笔。你可以先去忙别的，批完会提醒你。</p>
        <div className="ewb-gr-clock" data-testid="grading-elapsed">
          <span>已用</span><b>{clock(now - startedAt)}</b>
          <small className="ewb-gr-dim">这类卷子一般 3–5 分钟{queuedBehind > 0 ? ` · 后面还有 ${queuedBehind} 份在排队` : ''}</small>
        </div>
      </div>
      <div className="ewb-gr-wait__body">
        <PhotoPane paperId={paper.id} items={stageItems} fallbackPages={fallbackPages} waiting={{ reading, seen, ready: stageItems.length > 0 }} />
        <div className="ewb-gr-wait__right">
          <ol className="ewb-gr-steps" data-testid="grading-steps">
            {STEPS.map((s, i) => {
              const n = i + 1
              const st = n < stepNow ? 'done' : n === stepNow ? 'now' : 'wait'
              const secs = g?.stepSeconds[i]
              let desc = s.desc
              if (n === 2) desc = stepNow === 2 ? (seen > 0 ? `已读到 ${seen} 道题 · 已找到 ${g?.wrong ?? 0} 道错题` : '正在读第一批题…') : stepNow > 2 ? `共读到 ${seen || paper.counts.total} 道题 · 找到 ${g?.wrong ?? wrongItems.length} 道错题` : ''
              return (
                <li key={n} className={`ewb-gr-stp ewb-gr-stp--${st}`} data-testid={`grading-step-${n}`} data-state={st} aria-current={st === 'now' ? 'step' : undefined}>
                  <span className="ewb-gr-stp__n">{st === 'done' ? <Check size={16} strokeWidth={3} aria-label="已完成" /> : n}</span>
                  <div className="ewb-gr-stp__main">
                    <div className="ewb-gr-stp__ti">{s.title}</div>
                    {desc && <div className="ewb-gr-stp__de ewb-gr-dim">{desc}</div>}
                    {n === 2 && stepNow === 2 && <div className="ewb-gr-stp__bar" role="progressbar" aria-valuenow={frac} aria-valuemin={0} aria-valuemax={100}><i style={{ width: `${Math.max(frac, 4)}%` }} /></div>}
                  </div>
                  <span className="ewb-gr-stp__r ewb-gr-dim">{st === 'done' && secs ? secText(secs) : st === 'now' && n === 1 && paper.status === 'queued' ? '' : ''}</span>
                </li>
              )
            })}
          </ol>
          {paper.status === 'queued' && <p className="ewb-gr-dim" data-testid="grading-queued">前面还有卷子在批，排到这一份时会自动开始。</p>}

          <section className="ewb-gr-found" data-testid="grading-found">
            <h4>已经发现的错题 <b>{wrongItems.length}</b></h4>
            <ul>
              {cards.slice(0, 5).map(c => (
                <li key={c.key} className={`ewb-gr-fc${c.key === newestKey ? ' is-new' : ''}`} data-testid="grading-found-card">
                  {c.key === newestKey ? <span className="ewb-gr-newb">新</span> : <span className="ewb-gr-chip ewb-gr-chip--wrong"><X size={13} aria-hidden />错</span>}
                  <b>{c.title}</b>
                  {c.kid && c.right && <span className="ewb-gr-fc__ans">孩子写 {c.kid}，应为 {c.right}</span>}
                  <span className="ewb-gr-fc__when ewb-gr-dim">{ago(c.key)}</span>
                </li>
              ))}
              <li className="ewb-gr-fc ewb-gr-fc--ph" data-testid="grading-found-placeholder">
                {reading ? `正在看第 ${seen + 1} 题，读出新的错题会出现在这里…` : stepNow > 2 ? '错题都找到了，接下来写讲解和话术…' : '读到错题会出现在这里…'}
              </li>
            </ul>
          </section>
          <div className="ewb-gr-calm">
            <Bell size={14} aria-hidden />
            <span>先去看别的也不会中断。批完后桌面右上角会弹提醒，点一下直接打开结果。</span>
            <label className="ewb-gr-calm__sw"><Switch size="small" checked={notify} onChange={v => void setNotify(v)} aria-label="批完提醒" data-testid="grading-notify-switch" />批完提醒</label>
          </div>
        </div>
      </div>
    </div>
  )
}
