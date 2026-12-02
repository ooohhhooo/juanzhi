/**
 * 1.7「批改卷分析」主进程和界面共用的类型（不依赖 electron）。
 * 场景：辅导老师收到家长拍的、学校老师批改过的卷子照片 → 软件读出每道题的对错、知识点 → 错题讲解、举一反三、对应机构课程、家长话术 → 存进学员档案。
 * 设计稿：docs/1.7-批改卷分析设计.md
 */

/** 一道题最后定下来的对错 */
export type Verdict = 'right' | 'wrong' | 'half' | 'unknown'

/** 老师红笔批改读出来是什么 */
export type TeacherMark = 'right' | 'wrong' | 'none' | 'unclear'

/**
 * 对错是怎么定下来的（界面据此决定要不要请老师看一眼）：
 *  - both：红笔和「AI 自己做的答案 vs 学生答案」两个依据一致 → 自动确定
 *  - mark：只有红笔（听力题、AI 做不了的题），红笔清楚 → 自动确定
 *  - human：老师点过
 *  - pending：两个依据冲突 / 红笔看不清 / 学生答案看不清 → 等老师看一眼
 */
export type VerdictSource = 'both' | 'mark' | 'human' | 'pending'

/** 为什么要请老师看（pending 时） */
/** reads_differ：同一道题读了两次，两次看到的老师批改不一样（照片太糊），不给建议 */
export type ReviewReason = 'conflict' | 'mark_unclear' | 'answer_unclear' | 'photo_small' | 'reads_differ'

export interface GradeItem {
  id: number
  paperId: string
  /** 第几张照片（从 0 开始）、第几页（拆页后，从 0 开始） */
  photo: number
  page: number
  /** 大题号、小题号，卷面原样 */
  sec: string
  no: string
  /** 题干前 40 字（印刷的字） */
  stem: string
  isListening: boolean
  teacherMark: TeacherMark
  teacherEvidence: string
  studentAnswer: string
  aiAnswer: string
  aiSure: boolean
  verdict: Verdict
  source: VerdictSource
  reviewReason: ReviewReason | null
  /** 这道题在拆页后页面图上的大致位置：[左, 上, 右, 下]，都是 0–1；截小图、画框用；读不出位置时为 null */
  box: [number, number, number, number] | null
  kpMain: string
  kpSecondary: string[]
  qtype: string
  score: number | null
  /** 错题才有：白话讲解（考什么、错在哪、正确答案为什么对），不超过 120 字 */
  explain: string
  /** 被两条横条都读到、两次读法一致 */
  doubleRead: boolean
  /** 程序推出来的正确答案（读出来时不存库，按对错和学生答案现算）：判断题判错 = 学生答案的反面，判对 = 学生答案；界面「正确答案」优先显示它 */
  rightAnswer?: string
}

export type GradePaperStatus = 'queued' | 'preparing' | 'reading' | 'analyzing' | 'review' | 'done' | 'failed'

export interface GradePaper {
  id: string
  studentId: string
  subject: string
  title: string
  /** 考试日期（老师填，默认上传当天），YYYY-MM-DD */
  examDate: string
  grade: number | null
  semester: '上' | '下' | null
  /** 老师写在卷面上的分数（原样）、卷面满分 */
  scoreWritten: string | null
  fullScore: number | null
  status: GradePaperStatus
  /** 失败原因 / 当前进度说明（白话） */
  statusText: string
  photoCount: number
  /** 照片太小（每页短边 < 700 像素）：界面提示「这张图太小，部分题需要人工确认」 */
  photoSmall: boolean
  counts: { total: number; right: number; wrong: number; half: number; unknown: number; pending: number }
  createdAt: string
}

export interface Student {
  id: string
  /** 给 AI 看的代号，如 学员A001（真名只存在本机，永不发给 AI、不进导出包） */
  code: string
  /** 真名（可空：老师可以只用代号） */
  name: string
  grade: number | null
  school: string
  note: string
  paperCount: number
  lastExamDate: string | null
  createdAt: string
}

/** 一个知识点在这个学员身上的情况（档案页、续报报告用） */
export interface StudentKpState {
  kp: string
  kpName: string
  /** 白话说明 */
  plain: string
  /** 按考试日期排序的每次表现 */
  history: Array<{ paperId: string; examDate: string; right: number; wrong: number }>
  /** fixed：以前错过、最近一次全对；weak：最近一次还错；ok：一直没错过 */
  state: 'fixed' | 'weak' | 'ok'
}

/** 错题对应的机构课程（来自 course_kp_map 已确认 / 建议的映射） */
export interface CourseHit {
  outlineId: string
  outlineName: string
  levelName: string
  lessonLabel: string
  lessonTitle: string
}

/** 一份批改卷的分析结果（结果页一次取全） */
export interface GradeResult {
  paper: GradePaper
  student: Student
  items: GradeItem[]
  /** 错题按知识点归类 */
  weakKps: Array<{ kp: string; kpName: string; plain: string; wrongItems: number[]; courses: CourseHit[] }>
  /** 举一反三：每个错的知识点 2–3 道题 */
  practice: Array<{ kp: string; questions: Array<{ q: string; options: string[]; answer: string; why: string }> }>
  /** 给家长的微信话术（学员代号已换回真名），可直接复制 */
  parentMessage: string
  /** 一句话总结给辅导老师看 */
  summary: string
}

/** 上传：一次一个学员的一份卷子（可多张照片） */
export interface GradeUploadReq {
  studentId: string
  photos: string[]
  title?: string
  examDate?: string
  subject?: string
}

/** 老师在「看一眼」里点的结果 */
export interface GradeReviewReq {
  itemId: number
  verdict: Verdict
}

export const SMALL_PAGE_SIDE = 700

// ── 1.7 追加（用户 12-02 补充的场景）──
/** 一份卷子的「课程对标」：卷子考到的每个知识点在机构课程里是第几课（不只错题） */
export interface CourseMapRow { kp: string; kpName: string; plain: string; total: number; wrong: number; courses: CourseHit[] }
export interface GradeResult { courseMap: CourseMapRow[]; /** 处理时程序做了什么、老师要知道的一句话（比如卷头没认出姓名栏已按惯例遮挡）；没有为空 */ notice?: string }
export interface GradePaper { /** 本机从卷头读到的手写名字（只在本机用来建议是哪个学员，绝不发给 AI），读不出为 '' */ nameHint: string }

/** 批量上传：一次多个学员、多份卷子 */
export interface GradeBatchGroup { studentId?: string; newStudentName?: string; photos: string[]; title?: string; examDate?: string }
export interface GradeBatchReq { groups: GradeBatchGroup[]; subject?: string }

/** 学情总览（多个学员、一段时间）：哪些知识点错得多、比上一段时间多了还是少了 */
export interface OverviewReq { studentIds?: string[]; from?: string; to?: string }
export interface OverviewKpRow { kp: string; kpName: string; plain: string; students: number; wrongStudents: number; wrongRate: number; prevWrongRate: number | null; courses: CourseHit[] }
export interface OverviewResult { studentCount: number; paperCount: number; from: string; to: string; kps: OverviewKpRow[]; byMonth: Array<{ month: string; papers: number; wrongRate: number }> }


// ── 正确答案推断（听力判断题没有参考答案时用）──
const PAIRS: Array<[string[], string[]]> = [
  [['√', '✓', '✔', '☑'], ['×', '✗', '✘', '✕', '❌']],
  [['t', 'true'], ['f', 'false']],
  [['对', '正确'], ['错', '错误']]
]
/** 学生答案是不是「二选一」的写法；是的话返回它的反面（保持同一种写法：T → F、对 → 错、√ → ×） */
export function oppositeAnswer(student: string): string | null {
  const bare = String(student ?? '').normalize('NFKC').trim().toLowerCase().replace(/[\s()（）[\]【】.。,，;；:：]/g, '')
  const raw = String(student ?? '').normalize('NFKC').trim().replace(/[\s()（）[\]【】.。,，;；:：]/g, '')
  for (const [a, b] of PAIRS) {
    const ia = a.indexOf(bare), ib = b.indexOf(bare)
    if (ia >= 0) return upperLike(raw, b[ia])
    if (ib >= 0) return upperLike(raw, a[ib])
  }
  return null
}
const upperLike = (orig: string, v: string): string => (/^[A-Z]+$/.test(orig) && /^[a-z]+$/.test(v) ? v.toUpperCase() : v)

const NO_REF = new Set(['', '?', '？', '听力'])
/**
 * 推正确答案：判对 → 就是学生答案（读得出才算）；判错、AI 又没有参考答案（听力 / 看不清）、而且是二选一的题 → 学生答案的反面。其余推不出，返回 undefined。
 */
export function inferRightAnswer(it: Pick<GradeItem, 'verdict' | 'studentAnswer' | 'aiAnswer'>): string | undefined {
  const mine = String(it.studentAnswer ?? '').trim()
  if (!mine || /^[?？\s]+$/.test(mine) || /看不清|无法辨认|辨认不清/.test(mine)) return undefined
  if (it.verdict === 'right') return mine
  if (it.verdict === 'wrong' && NO_REF.has(String(it.aiAnswer ?? '').trim())) return oppositeAnswer(mine) ?? undefined
  return undefined
}

/** 界面和讲解用的「正确答案」：推出来的优先，其次 AI 做的参考答案；都没有为 '' */
export function rightAnswerOf(it: Pick<GradeItem, 'verdict' | 'studentAnswer' | 'aiAnswer' | 'rightAnswer'>): string {
  const r = it.rightAnswer ?? inferRightAnswer(it)
  if (r) return r
  const a = String(it.aiAnswer ?? '').trim()
  return NO_REF.has(a) ? '' : a
}

/** YYYY-MM-DD 并且是真实存在的日期（2026-13-45、2026-02-30 都不行） */
export function isValidYmd(s: string): boolean {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(s ?? ''))
  if (!m) return false
  const y = Number(m[1]), mo = Number(m[2]), d = Number(m[3])
  if (y < 1900 || y > 2999 || mo < 1 || mo > 12 || d < 1) return false
  return d <= new Date(Date.UTC(y, mo, 0)).getUTCDate()
}

/** 「看一眼」提交后的返回：对错一定已经保存；textsUpdated = false 表示后台重写讲解 / 话术失败了 */
export type GradeReviewResult = GradeResult & { textsUpdated: boolean }

/** 重试参数：reread = true 表示清掉已读出的题和点过的对错，整份重新读照片（要再花一次读图的钱） */
export interface GradeRetryOpts { reread?: boolean }
