/** 批改卷分析的白话文案与小工具（纯函数）。界面上不出现内部状态名、知识点代码。 */
import type { GradeItem, GradePaper, GradePaperStatus, ReviewReason, Student, Verdict } from '../../../shared/grading'
import { itemTitle } from '../../../shared/grading'
import type { GradeProgressInfo } from '../../../shared/grading-ui'

export const BUSY: GradePaperStatus[] = ['queued', 'preparing', 'reading', 'analyzing']
export const isBusy = (s: GradePaperStatus) => BUSY.includes(s)

export const STATUS_PLAIN: Record<GradePaperStatus, string> = {
  queued: '排队中，马上开始',
  preparing: '正在整理照片',
  reading: '正在一道一道读题',
  analyzing: '正在写讲解和话术',
  review: '有几道题要你看一眼',
  done: '已分析完',
  failed: '没分析成功'
}

export const REASON_PLAIN: Record<ReviewReason, string> = {
  conflict: '老师的批改和答案对不上',
  mark_unclear: '红笔看不清',
  answer_unclear: '孩子写的答案看不清',
  photo_small: '照片太小，看不清',
  reads_differ: '照片太糊，两次看到的批改不一样'
}

export function studentName(s: Pick<Student, 'name' | 'code'>): string {
  return s.name.trim() || s.code
}

export function today(): string {
  const d = new Date()
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

export function daysAgo(n: number): string {
  const d = new Date(); d.setDate(d.getDate() - n)
  const p = (x: number) => String(x).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** 2026-12-02 → 12月2日（跨年带年份） */
export function shortDate(s: string | null | undefined): string {
  if (!s) return ''
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (!m) return s
  const thisYear = String(new Date().getFullYear())
  return `${m[1] === thisYear ? '' : m[1] + '年'}${Number(m[2])}月${Number(m[3])}日`
}

export function gradeText(g: number | null): string {
  return g ? `${g}年级` : ''
}

/** 一句话成绩：错几题 / 共几题 */
export function countText(c: GradePaper['counts']): string {
  return `对 ${c.right} · 错 ${c.wrong}${c.pending ? ` · 拿不准 ${c.pending}` : ''}`
}

export type MarkKind = 'right' | 'wrong' | 'unsure'

/** 题的三种显示状态：对 / 错 / 拿不准（pending 与 unknown 都算拿不准；半对算错） */
export function markKind(it: Pick<GradeItem, 'verdict' | 'source'>): MarkKind {
  if (it.source === 'pending') return 'unsure'
  const v: Verdict = it.verdict
  if (v === 'right') return 'right'
  if (v === 'wrong' || v === 'half') return 'wrong'
  return 'unsure'
}

export const MARK_LABEL: Record<MarkKind, string> = { right: '对', wrong: '错', unsure: '拿不准' }

/** 题号白话：「第五大题 · 第 5 题」（规则在 shared/grading.ts 的 itemTitle，导出和续报报告共用） */
export function itemLabel(it: Pick<GradeItem, 'sec' | 'no'>): string {
  return itemTitle(it.sec, it.no) || '这道题'
}

/** 框的位置：约定 [x, y, 宽, 高]（0–1）；如果读出来明显是 [x1, y1, x2, y2]（右下角超出画面）就换算 */
export function normBox(b: GradeItem['box']): { x: number; y: number; w: number; h: number } | null {
  if (!b) return null
  // 约定：[左, 上, 右, 下]，都是 0–1（见 shared/grading.ts）
  const x = Math.max(0, b[0]), y = Math.max(0, b[1]), x2 = Math.min(1, b[2]), y2 = Math.min(1, b[3])
  const w = x2 - x, h = y2 - y
  if (!(w > 0 && h > 0)) return null
  return { x, y, w, h }
}

export function pct(n: number): string {
  return `${Math.round(n * 100)}%`
}

export function plainErr(e: unknown): string {
  const m0 = (e instanceof Error ? e.message : String(e)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
  return friendlyPathErr(m0) || '出了点问题，请再试一次'
}

/** 路径授权 30 分钟过期：照片拖进来放久了再提交会报「没有经过授权」，换成白话 */
export function friendlyPathErr(m: string): string {
  return /没有经过授权/.test(m) ? '照片放得太久了，请重新拖进来（或重新选一次照片）' : m
}

export const PHOTO_EXT = /\.(jpe?g|png|heic|heif|webp)$/i

/** 待确认的题里，老师批改已经读出来（对 / 错）的，给出建议；红笔看不清、没记号、两次读法不一样的没有建议 */
export function suggestOf(it: Pick<GradeItem, 'teacherMark' | 'reviewReason'>): 'right' | 'wrong' | null {
  if (it.reviewReason === 'reads_differ') return null
  return it.teacherMark === 'right' ? 'right' : it.teacherMark === 'wrong' ? 'wrong' : null
}

export const STEP_NAMES = ['整理照片', '看老师的红笔和孩子的答案', '找知识点、对上课程', '写讲解和家长话术']

/** 进度事件的步骤要和卷子现在的状态对得上，对不上说明是上一次处理留下的旧数据，不能用 */
export function validGrade(status: GradePaperStatus, g?: GradeProgressInfo): GradeProgressInfo | null {
  if (!g) return null
  const ok = status === 'preparing' ? [1] : status === 'reading' ? [2] : status === 'analyzing' ? [3, 4] : []
  return ok.includes(g.step) ? g : null
}
