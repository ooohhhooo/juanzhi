/**
 * 知识点状态（单个学员的前后变化）和学情总览（多个学员、一段时间）。都是纯函数，不依赖 electron / 数据库。
 * unknown（老师还没看的题）一律不计。half（半对）按「错」算。
 */
import type { CourseHit, OverviewKpRow, OverviewResult, StudentKpState, Verdict } from '../../shared/grading.ts'

const isWrong = (v: Verdict): boolean => v === 'wrong' || v === 'half'

/**
 * 规则：以前错过、最近一次出现时全对 → fixed；最近一次还有错 → weak；从没错过 → ok。
 * 「最近一次」指这个知识点最后一次有明确对错的那份卷子（按考试日期，同一天按传入顺序）。
 */
export function computeKpStates(
  rows: Array<{ paperId: string; examDate: string; kp: string; verdict: Verdict }>,
  kpInfo: Map<string, { name: string; plain: string }>
): StudentKpState[] {
  // kp → paperId → {date, right, wrong}（记下第一次出现的顺序，日期相同时保持稳定）
  const byKp = new Map<string, Map<string, { examDate: string; right: number; wrong: number; order: number }>>()
  let order = 0
  for (const r of rows) {
    if (!r.kp || r.verdict === 'unknown') continue
    const papers = byKp.get(r.kp) ?? new Map()
    byKp.set(r.kp, papers)
    const p = papers.get(r.paperId) ?? { examDate: r.examDate, right: 0, wrong: 0, order: order++ }
    if (isWrong(r.verdict)) p.wrong++
    else p.right++
    papers.set(r.paperId, p)
  }
  const out: StudentKpState[] = []
  for (const [kp, papers] of byKp) {
    const history = [...papers].map(([paperId, p]) => ({ paperId, ...p })).sort((a, b) => a.examDate.localeCompare(b.examDate) || a.order - b.order)
    const last = history[history.length - 1]
    const everWrong = history.some(h => h.wrong > 0)
    const state: StudentKpState['state'] = last.wrong > 0 ? 'weak' : everWrong ? 'fixed' : 'ok'
    const info = kpInfo.get(kp)
    out.push({ kp, kpName: info?.name ?? '其他知识点', plain: info?.plain ?? '', history: history.map(h => ({ paperId: h.paperId, examDate: h.examDate, right: h.right, wrong: h.wrong })), state })
  }
  const rank = { weak: 0, fixed: 1, ok: 2 } as const
  const wrongTotal = (s: StudentKpState): number => s.history.reduce((n, h) => n + h.wrong, 0)
  return out.sort((a, b) => rank[a.state] - rank[b.state] || wrongTotal(b) - wrongTotal(a) || a.kp.localeCompare(b.kp))
}

// ───────── 学情总览 ─────────

const DAY = 86_400_000
const dayNum = (d: string): number => Date.parse(`${d.slice(0, 10)}T00:00:00Z`) / DAY
const dayStr = (n: number): string => new Date(n * DAY).toISOString().slice(0, 10)
export const OVERVIEW_TOP = 30

interface Row { studentId: string; paperId: string; examDate: string; kp: string; verdict: Verdict }

/**
 * range 内每个知识点：涉及几个学员、几个学员错过、错误率（错题数 / 出现题数）；
 * prevWrongRate 是「同样长度的前一段时间」的错误率（那段时间没有这个知识点的数据为 null）。
 * byMonth 按月统计卷子数和错误率。kps 按错过的学员数、错误率排序，取前 30。
 */
export function computeOverview(rows: Row[], kpInfo: Map<string, { name: string; plain: string }>, range: { from: string; to: string }, courses: (kps: string[]) => Map<string, CourseHit[]>): OverviewResult {
  const f = dayNum(range.from)
  const t = dayNum(range.to)
  const len = Math.max(1, t - f + 1)
  const prevFrom = f - len
  const inRange = rows.filter(r => { const d = dayNum(r.examDate); return d >= f && d <= t })
  const inPrev = rows.filter(r => { const d = dayNum(r.examDate); return d >= prevFrom && d < f })
  const known = (rs: Row[]) => rs.filter(r => r.kp && r.verdict !== 'unknown')

  const prevRate = new Map<string, { total: number; wrong: number }>()
  for (const r of known(inPrev)) {
    const s = prevRate.get(r.kp) ?? { total: 0, wrong: 0 }
    s.total++
    if (isWrong(r.verdict)) s.wrong++
    prevRate.set(r.kp, s)
  }

  const cur = new Map<string, { students: Set<string>; wrongStudents: Set<string>; total: number; wrong: number }>()
  for (const r of known(inRange)) {
    const s = cur.get(r.kp) ?? { students: new Set(), wrongStudents: new Set(), total: 0, wrong: 0 }
    s.students.add(r.studentId)
    s.total++
    if (isWrong(r.verdict)) { s.wrong++; s.wrongStudents.add(r.studentId) }
    cur.set(r.kp, s)
  }
  const sorted = [...cur].map(([kp, s]) => ({ kp, s, rate: s.wrong / s.total }))
    .sort((a, b) => b.s.wrongStudents.size - a.s.wrongStudents.size || b.rate - a.rate || a.kp.localeCompare(b.kp))
    .slice(0, OVERVIEW_TOP)
  const hits = courses(sorted.map(x => x.kp))
  const kps = sorted.map(({ kp, s, rate }): OverviewKpRow => {
    const p = prevRate.get(kp)
    return { kp, kpName: kpInfo.get(kp)?.name ?? '其他知识点', plain: kpInfo.get(kp)?.plain ?? '', students: s.students.size, wrongStudents: s.wrongStudents.size, wrongRate: rate, prevWrongRate: p && p.total ? p.wrong / p.total : null, courses: hits.get(kp) ?? [] }
  })

  const month = new Map<string, { papers: Set<string>; total: number; wrong: number }>()
  for (const r of inRange) {
    const m = r.examDate.slice(0, 7)
    const s = month.get(m) ?? { papers: new Set(), total: 0, wrong: 0 }
    s.papers.add(r.paperId)
    if (r.kp && r.verdict !== 'unknown') { s.total++; if (isWrong(r.verdict)) s.wrong++ }
    month.set(m, s)
  }
  const byMonth = [...month].sort((a, b) => a[0].localeCompare(b[0])).map(([m, s]) => ({ month: m, papers: s.papers.size, wrongRate: s.total ? s.wrong / s.total : 0 }))
  return {
    studentCount: new Set(inRange.map(r => r.studentId)).size, paperCount: new Set(inRange.map(r => r.paperId)).size,
    from: dayStr(f), to: dayStr(t), kps, byMonth
  }
}
