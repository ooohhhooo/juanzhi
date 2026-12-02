/** 桩，C 会替换：知识点状态计算、学情总览 */
import type { OverviewResult, StudentKpState, Verdict, CourseHit } from '../../shared/grading'

export function computeKpStates(_rows: Array<{ paperId: string; examDate: string; kp: string; verdict: Verdict }>, _kpInfo: Map<string, { name: string; plain: string }>): StudentKpState[] {
  return []
}

export function computeOverview(_rows: Array<{ studentId: string; paperId: string; examDate: string; kp: string; verdict: Verdict }>, _kpInfo: Map<string, { name: string; plain: string }>, range: { from: string; to: string }, _courses: (kps: string[]) => Map<string, CourseHit[]>): OverviewResult {
  return { studentCount: 0, paperCount: 0, from: range.from, to: range.to, kps: [], byMonth: [] }
}
