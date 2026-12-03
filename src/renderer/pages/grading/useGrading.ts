import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { grading } from './gradingApi'
import { useSubject } from '../../subject/SubjectContext'
import { isBusy } from './gradingText'

/** 学员列表（三科共用的同一批孩子；卷子数、最近考试只算当前学科） */
export function useStudents() {
  const { subject } = useSubject()
  return useQuery({ queryKey: ['grading', 'students', subject], queryFn: () => grading.students(subject) })
}

/** 卷子列表（不传学员 = 全部）；有卷子在处理时每 2.5 秒刷新一次，兜底主进程没发数据变化事件的情况 */
export function useGradePapers(studentId?: string) {
  const { subject } = useSubject()
  return useQuery({
    queryKey: ['grading', 'papers', studentId ?? 'all', subject],
    queryFn: () => grading.papers(studentId, subject),
    refetchInterval: q => ((q.state.data ?? []).some(p => isBusy(p.status)) ? 2500 : false)
  })
}

/** 订阅处理进度与数据变化：进度按卷子编号收集（只收 grading: 开头的阶段），变化时让所有批改卷查询重取 */
export function useGradingProgress(): Record<string, JobProgress> {
  const qc = useQueryClient()
  const [progress, setProgress] = useState<Record<string, JobProgress>>({})
  useEffect(() => {
    if (!window.api?.on) return
    const offP = window.api.on('job:progress', (p: JobProgress) => {
      if (!p?.stage?.startsWith('grading:')) return
      setProgress(prev => ({ ...prev, [p.paperId]: p }))
    })
    const offD = window.api.on('data:changed', (types: string[]) => {
      if (types.some(t => /grad|student/i.test(t))) void qc.invalidateQueries({ queryKey: ['grading'] })
    })
    return () => { offP?.(); offD?.() }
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
