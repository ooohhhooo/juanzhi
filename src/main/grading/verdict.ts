/**
 * 批改卷：定每道题的对错（纯函数，不依赖 electron）。设计稿第三节第 4 步。
 * 两个依据：老师的红笔、「AI 自己做的答案 vs 学生答案」。两个都靠得住才自动确定，否则请老师看一眼。
 */
import type { ReviewReason, TeacherMark, Verdict, VerdictSource } from '../../shared/grading'

/** 规则开关（要调规则改这里） */
export const RULES = {
  /** 照片太小的页：只靠红笔定下来的题也要请人看（红笔很可能没看清） */
  photoSmallMarkToPending: true,
  /** AI 对自己的答案没把握（ai_sure = false）时，当作「AI 做不了」，只看红笔。默认不开：设计稿只按「读得出」判断 */
  unsureAiFallsBackToMark: false
}

/** 学生答案读不出的写法 */
const UNREADABLE_RE = /^[?？\s]+$|看不清|无法辨认|辨认不清/
/** AI 做不了（听力 / 看不清题）的写法 */
const AI_CANNOT = new Set(['听力', '?', '？', ''])

const TICK = new Set(['√', '✓', '✔', 't', 'true', '对', '正确', '☑'])
const CROSS = new Set(['×', '✗', '✘', '❌', 'f', 'false', '错', '错误', '✕'])

/** 答案归一化：全角转半角、去空格括号标点、小写；对勾叉的各种写法各归成一个 */
export function normAnswer(raw: string): string {
  const s = String(raw ?? '').normalize('NFKC').trim().toLowerCase()
  // 先看整体是不是对 / 错的写法（括号、点之类先去掉）
  const bare = s.replace(/[\s()（）[\]【】{}.。,，;；:：!！'"“”‘’`、\-_]/g, '')
  if (TICK.has(bare)) return '√'
  if (CROSS.has(bare)) return '×'
  // 保留字母、数字、汉字、对错符号
  return bare.replace(/[^a-z0-9一-鿿√×]/g, '')
}

export function sameAnswer(a: string, b: string): boolean {
  const x = normAnswer(a), y = normAnswer(b)
  return x !== '' && x === y
}

export function isUnreadable(student: string): boolean {
  const s = String(student ?? '').trim()
  return s !== '' && UNREADABLE_RE.test(s)
}

export interface VerdictInput {
  teacherMark: TeacherMark
  studentAnswer: string
  aiAnswer: string
  aiSure: boolean
  isListening: boolean
  /** 这道题所在的页照片太小 */
  photoSmall: boolean
  /** 横条合并时发现两次读的不一致（merge.ts 给的） */
  mergeConflict?: boolean
}

export interface VerdictResult {
  verdict: Verdict
  source: VerdictSource
  reviewReason: ReviewReason | null
}

const pending = (reason: ReviewReason, verdict: Verdict = 'unknown'): VerdictResult => ({ verdict, source: 'pending', reviewReason: reason })

export function decideVerdict(i: VerdictInput): VerdictResult {
  // 两次读不一致：按更悲观的那次（有一次判错就按错），请人看
  if (i.mergeConflict) return pending('conflict', i.teacherMark === 'wrong' ? 'wrong' : 'unknown')

  const ai = String(i.aiAnswer ?? '').trim()
  const aiCannot = i.isListening || AI_CANNOT.has(ai) || (RULES.unsureAiFallsBackToMark && !i.aiSure)

  // 听力题 / AI 做不了的题：只有红笔一个依据
  if (aiCannot) {
    if (i.teacherMark === 'right' || i.teacherMark === 'wrong') {
      const r: VerdictResult = { verdict: i.teacherMark, source: 'mark', reviewReason: null }
      return RULES.photoSmallMarkToPending && i.photoSmall ? pending('photo_small') : r
    }
    return pending('mark_unclear')
  }

  // 笔试题：学生答案读不出
  if (isUnreadable(i.studentAnswer)) return pending('answer_unclear')

  const same = sameAnswer(i.studentAnswer, ai)
  if (same && (i.teacherMark === 'right' || i.teacherMark === 'none')) return { verdict: 'right', source: 'both', reviewReason: null }
  if (!same && i.teacherMark === 'wrong') return { verdict: 'wrong', source: 'both', reviewReason: null }
  return pending('conflict')
}
