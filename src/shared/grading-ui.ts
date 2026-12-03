/**
 * 批改卷界面用的纯函数（不依赖 electron / react，单测直接加载）：折算分数、答案对照、进度事件里的字段。
 * 隐私：进度事件只带题号、对错、题在页上的位置，绝不带学生姓名。
 */

export type MarkKind3 = 'right' | 'wrong' | 'unsure'

/** 进度事件里一道已读出的题：只有题号、对错和位置 */
export interface GradeProgressMark {
  no: string
  photo: number
  page: number
  box: [number, number, number, number] | null
  v: MarkKind3
  /** 大题名（如「一、单项选择」），界面和结果页一样写成「第一大题 · 第 2 题」 */
  sec?: string
  /** 判错的题：孩子写的和正确答案（读题时已有；没有就不带）。只在本机显示，不含姓名 */
  kid?: string
  right?: string
}

/** 批改进度事件（job:progress 的 grade 字段）。没有逐题信息的步骤，只有 step 和 stepSeconds */
export interface GradeProgressInfo {
  /** 当前步骤：1 整理照片 2 看红笔和答案 3 找知识点对课程 4 写讲解和话术 */
  step: 1 | 2 | 3 | 4
  /** 这份卷子开始处理的时间（毫秒时间戳），界面算「已用 m:ss」 */
  startedAt: number
  /** 已完成步骤各自用了几秒（下标 0 = 第 1 步） */
  stepSeconds: number[]
  /** 读图：已读完几组 / 共几组 */
  readDone?: number
  readTotal?: number
  /** 到目前为止读出的题数和其中判成错的题数 */
  seen?: number
  wrong?: number
  marks?: GradeProgressMark[]
}

/** 一道题现在算对、错还是拿不准（半对算错，和界面的标牌一致） */
export function kindOfItem(it: { verdict: string; source: string }): MarkKind3 {
  if (it.source === 'pending') return 'unsure'
  if (it.verdict === 'right') return 'right'
  if (it.verdict === 'wrong' || it.verdict === 'half') return 'wrong'
  return 'unsure'
}

export interface ScoreInfo { score: number | null; full: number; right: number; wrong: number; unsure: number }

/**
 * 按对错题数折算的分数：满分 ×（对 + 半对的一半）÷（已定对错的题数）。拿不准的题不算进去。
 * 题目本身没有分值，所以这是折算，不是卷面分；满分取卷面读到的满分，没有就按 100。
 */
export function computeScore(items: Array<{ verdict: string; source: string }>, fullScore: number | null): ScoreInfo {
  let right = 0, wrong = 0, unsure = 0, half = 0
  for (const it of items) {
    const k = kindOfItem(it)
    if (k === 'unsure') unsure++
    else if (k === 'right') right++
    else { wrong++; if (it.verdict === 'half') half++ }
  }
  const full = fullScore && fullScore > 0 ? fullScore : 100
  const counted = right + wrong
  const score = counted > 0 ? Math.round((full * (right + half * 0.5)) / counted) : null
  return { score, full, right, wrong, unsure }
}

const LABEL = /^\s*([A-Da-d])\s*[.．、)）:：]\s*/

/** 拆掉选项字母（A. / B） */
function splitLabel(s: string): { label: string; body: string } {
  const m = LABEL.exec(s)
  if (m && s.length > m[0].length) return { label: s.slice(0, m[0].length), body: s.slice(m[0].length) }
  return { label: '', body: s }
}

/**
 * 正确答案和孩子写的对照：返回正确答案切成三段（前面相同 / 不同 / 后面相同），中间一段要高亮。
 * 简单的前后缀比较；选项字母不参与比较。没有孩子的答案或两边一样时不高亮（diff 为空）。
 */
export function diffAnswer(student: string, right: string): { pre: string; diff: string; suf: string } {
  const r = right ?? ''
  const s = (student ?? '').trim()
  if (!s || !r.trim() || s === r.trim()) return { pre: r, diff: '', suf: '' }
  const rl = splitLabel(r), sl = splitLabel(s)
  const both = !!rl.label && !!sl.label
  const rb = both ? rl.body : r
  const sb = both ? sl.body : s
  let p = 0
  while (p < rb.length && p < sb.length && rb[p].toLowerCase() === sb[p].toLowerCase()) p++
  let q = 0
  while (q < rb.length - p && q < sb.length - p && rb[rb.length - 1 - q].toLowerCase() === sb[sb.length - 1 - q].toLowerCase()) q++
  const head = both ? rl.label : ''
  return { pre: head + rb.slice(0, p), diff: rb.slice(p, rb.length - q), suf: rb.slice(rb.length - q) }
}

/** 秒数写成「1 分 34 秒」/「8 秒」 */
export function secText(sec: number): string {
  const s = Math.max(0, Math.round(sec))
  return s >= 60 ? `${Math.floor(s / 60)} 分 ${s % 60} 秒` : `${s} 秒`
}

/** 毫秒写成 m:ss */
export function clock(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

/** 列表里只有统计数（没有逐题）时的折算分，规则和 computeScore 一样 */
export function scoreFromCounts(c: { right: number; wrong: number; half: number }, fullScore: number | null): number | null {
  const full = fullScore && fullScore > 0 ? fullScore : 100
  const counted = c.right + c.wrong + c.half
  return counted > 0 ? Math.round((full * (c.right + c.half * 0.5)) / counted) : null
}
