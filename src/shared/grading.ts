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
export type ReviewReason = 'conflict' | 'mark_unclear' | 'answer_unclear' | 'photo_small'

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
  /** 这道题在拆页后页面图上的大致位置（0–1），截小图用；读不出位置时为 null */
  box: [number, number, number, number] | null
  kpMain: string
  kpSecondary: string[]
  qtype: string
  score: number | null
  /** 错题才有：白话讲解（考什么、错在哪、正确答案为什么对），不超过 120 字 */
  explain: string
  /** 被两条横条都读到、两次读法一致 */
  doubleRead: boolean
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
