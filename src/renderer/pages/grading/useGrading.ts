import { createElement, useEffect, useSyncExternalStore } from 'react'
import { App } from 'antd'
import { useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { grading } from './gradingApi'
import { useSubject } from '../../subject/SubjectContext'
import { SUBJECT_IDS } from '../../../shared/subject'
import { isBusy } from './gradingText'
import { pendingIds, subscribePending } from '../../components/UndoToast'

/** 学员列表（三科共用的同一批孩子；卷子数、最近考试只算当前学科） */
export function useStudents() {
  const { subject } = useSubject()
  return useQuery({ queryKey: ['grading', 'students', subject], queryFn: () => grading.students(subject) })
}

/** 卷子列表（不传学员 = 全部）；有卷子在处理时每 2.5 秒刷新一次，兜底主进程没发数据变化事件的情况。正在「撤销删除」倒计时里的卷子先隐藏 */
export function useGradePapers(studentId?: string) {
  const { subject } = useSubject()
  const hidden = useSyncExternalStore(subscribePending, pendingIds)
  const q = useQuery({
    queryKey: ['grading', 'papers', studentId ?? 'all', subject],
    queryFn: () => grading.papers(studentId, subject),
    refetchInterval: q => ((q.state.data ?? []).some(p => isBusy(p.status)) ? 2500 : false)
  })
  // 卷子回到「排队中」（重试 / 重新分析）：上一轮留下的旧进度清掉，等待页不会先闪一下旧进度
  useEffect(() => { clearProgress((q.data ?? []).filter(p => p.status === 'queued').map(p => p.id)) }, [q.data])
  return hidden.size && q.data ? { ...q, data: q.data.filter(p => !hidden.has(p.id)) } : q
}

// ───────── 进度：模块级共享，所有页面看到同一份 ─────────

let progressMap: Record<string, JobProgress> = {}
const progressListeners = new Set<() => void>()
let progressStarted = false

function setProgress(p: JobProgress): void {
  progressMap = { ...progressMap, [p.paperId]: p }
  progressListeners.forEach(l => l())
}

/** 清掉这些卷子留着的旧进度项 */
export function clearProgress(ids: string[]): void {
  if (!ids.some(id => id in progressMap)) return
  const next = { ...progressMap }
  for (const id of ids) delete next[id]
  progressMap = next
  progressListeners.forEach(l => l())
}

function startProgress(): void {
  if (progressStarted || !window.api?.on) return
  progressStarted = true
  window.api.on('job:progress', (p: JobProgress) => { if (p?.stage?.startsWith('grading:')) setProgress(p) })
  // 刚打开界面时补上主进程记着的最近一条（不覆盖已经收到的更新的）
  void grading.progress().then(list => {
    let changed = false
    const next = { ...progressMap }
    for (const p of list ?? []) if (!next[p.paperId]) { next[p.paperId] = p; changed = true }
    if (changed) { progressMap = next; progressListeners.forEach(l => l()) }
  }).catch(() => undefined)
}

function subscribeProgress(l: () => void): () => void {
  startProgress()
  progressListeners.add(l)
  return () => { progressListeners.delete(l) }
}

/** 订阅处理进度与数据变化：进度按卷子编号收集（只收 grading: 开头的阶段），变化时让所有批改卷查询重取 */
export function useGradingProgress(): Record<string, JobProgress> {
  const qc = useQueryClient()
  const progress = useSyncExternalStore(subscribeProgress, () => progressMap)
  useEffect(() => {
    if (!window.api?.on) return
    const offD = window.api.on('data:changed', (types: string[]) => {
      if (types.some(t => /grad|student/i.test(t))) void qc.invalidateQueries({ queryKey: ['grading'] })
    })
    return () => { offD?.() }
  }, [qc])
  return progress
}

export function useInvalidateGrading() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['grading'] })
}

/** 在当前学科下传、被自动放到别的学科的卷子（老师还没点掉提示的） */
export function useMovedPapers() {
  const { subject } = useSubject()
  return useQuery({ queryKey: ['grading', 'moved', subject], queryFn: () => grading.moved(subject) })
}

// ───────── 批完提醒（应用内） ─────────

let handledSeq = 0

/** 批完时：窗口在前台只弹应用内提示（系统通知由主进程在窗口不在前台时发）；点系统通知会收到 grading:open，打开那份卷子的结果页 */
function useGradingDoneEvents(): void {
  const { notification } = App.useApp()
  const nav = useNavigate()
  const loc = useLocation()
  useEffect(() => {
    if (!window.api?.on) return
    const offDone = window.api.on('grading:done', (e: { seq: number; paperId: string; studentId: string; who: string; title: string; wrong: number; pending: number; notified: boolean }) => {
      if (!e || e.seq <= handledSeq) return
      handledSeq = e.seq
      if (e.notified || window.location.hash.includes(e.paperId) || loc.pathname.includes(e.paperId)) return
      const key = `gr-done-${e.paperId}`
      notification.open({
        key, message: `${e.who}的《${e.title}》批完了`, description: `错 ${e.wrong} 题${e.pending ? `，${e.pending} 题拿不准` : ''}`, duration: 8, placement: 'bottomRight',
        btn: createElement('button', { type: 'button', className: 'ewb-gr-link', 'data-testid': 'grading-done-open', onClick: () => { notification.destroy(key); nav(`/students/${e.studentId}/papers/${e.paperId}`) } }, '看结果')
      })
    })
    const offOpen = window.api.on('grading:open', (e: { studentId: string; paperId: string }) => { if (e?.paperId) nav(`/students/${e.studentId}/papers/${e.paperId}`) })
    return () => { offDone?.(); offOpen?.() }
  }, [notification, nav, loc.pathname])
}

/**
 * 给侧栏「批改中」小圈用：现在有几份卷子在批（三科合计）、整体进度 0–1。
 * 排队中的算 0，在跑的取各自的进度，取平均。顺带接上「批完提醒」（应用内提示和点系统通知打开结果页），所以要放在常驻的外壳里调用。
 */
export function useGradingActivity(): { running: number; progress: number } {
  const prog = useGradingProgress()
  useGradingDoneEvents()
  const results = useQueries({
    queries: SUBJECT_IDS.map(s => ({
      queryKey: ['grading', 'papers', 'all', s], queryFn: () => grading.papers(undefined, s),
      refetchInterval: (q: { state: { data?: Array<{ status: Parameters<typeof isBusy>[0] }> } }) => ((q.state.data ?? []).some(p => isBusy(p.status)) ? 2500 : false)
    }))
  })
  const hidden = useSyncExternalStore(subscribePending, pendingIds)
  const busy = results.flatMap(r => r.data ?? []).filter(p => isBusy(p.status) && !hidden.has(p.id))
  if (!busy.length) return { running: 0, progress: 0 }
  const frac = busy.reduce((sum, p) => {
    if (p.status === 'queued') return sum
    const v = prog[p.id]?.progress
    if (v == null) return sum
    return sum + Math.max(0, Math.min(1, v > 1 ? v / 100 : v))
  }, 0) / busy.length
  return { running: busy.length, progress: frac }
}
