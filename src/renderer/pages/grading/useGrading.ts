import { useEffect, useState } from 'react'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { grading } from './gradingApi'
import { isBusy } from './gradingText'

/** 学员列表 */
export function useStudents() {
  return useQuery({ queryKey: ['grading', 'students'], queryFn: () => grading.students() })
}

/** 卷子列表（不传学员 = 全部）；有卷子在处理时每 2.5 秒刷新一次，兜底主进程没发数据变化事件的情况 */
export function useGradePapers(studentId?: string) {
  return useQuery({
    queryKey: ['grading', 'papers', studentId ?? 'all'],
    queryFn: () => grading.papers(studentId),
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
