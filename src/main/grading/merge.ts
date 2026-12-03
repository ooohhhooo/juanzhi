/**
 * 批改卷：横条重叠导致同一道题读了两次，在这里合并去重（纯函数，不依赖 electron）。
 * 键：页 + 大题号 + 小题号。两次一致记 doubleRead；不一致取更悲观的那次，并标 conflict（后面判定时变成「请老师看一眼」）。
 */
import type { TeacherMark } from '../../shared/grading'
import { sameAnswer, isUnreadable } from './verdict.ts'

/** 模型读出来的一道题，加上它来自哪张横条（条在页面上的位置） */
export interface RawItem {
  photo: number
  page: number
  /** 第几栏（从左往右，0 开始） */
  col: number
  /** 栏在页面上的左右范围（0–1） */
  colX: [number, number]
  /** 这条在页面上的上下范围（0–1） */
  stripY: [number, number]
  sec: string
  no: string
  teacher: TeacherMark
  teacherEvidence: string
  student: string
  aiAnswer: string
  aiSure: boolean
  stem: string
  /** 题号那一行在条内的垂直位置 0–1；模型没给为 null */
  y: number | null
  note: string
  /** 这条的「所在大题」本机识别文字（判断听力用） */
  secText?: string
  /** 来自小图的第二套横条：只核对第一套读到的题；找不到对应的题就丢掉，不新增（糊图上两次的题号常对不上，新增会让题数翻倍） */
  verifyOnly?: boolean
}

export interface MergedItem extends RawItem {
  /** 页面上的垂直位置（0–1），读不出为 null */
  absY: number | null
  doubleRead: boolean
  /** 两次读的不一致 */
  conflict: boolean
}

const CN_NUM: Record<string, number> = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 }
const ROMAN_CHARS: Record<string, string> = { Ⅰ: 'I', Ⅱ: 'II', Ⅲ: 'III', Ⅳ: 'IV', Ⅴ: 'V', Ⅵ: 'VI', Ⅶ: 'VII', Ⅷ: 'VIII', Ⅸ: 'IX', Ⅹ: 'X' }
const ROMAN_VAL: Record<string, number> = { I: 1, II: 2, III: 3, IV: 4, V: 5, VI: 6, VII: 7, VIII: 8, IX: 9, X: 10 }

/** 大题号归一："三" / "3" / "III" / "Ⅲ" / "第三大题" / "三、" 都变成 "3"；认不出（比如「听力部分」）就原样去标点小写；空就是空 */
export function normSec(raw: string): string {
  let s = String(raw ?? '').normalize('NFC').trim()
  if (!s) return ''
  s = s.replace(/[ⅠⅡⅢⅣⅤⅥⅦⅧⅨⅩ]/g, c => ROMAN_CHARS[c])
  s = s.replace(/[\s、.．,，:：)）(（]/g, '')
  const m1 = /^第?(\d{1,2})(?:大题|部分|题|节)?/.exec(s)
  if (m1) return String(Number(m1[1]))
  const m2 = /^第?([一二三四五六七八九十]{1,2})(?:大题|部分|题|节)?/.exec(s)
  if (m2) {
    const t = m2[1]
    // 十一、十二 …
    if (t.length === 2 && t[0] === '十') return String(10 + CN_NUM[t[1]])
    if (t.length === 2 && t[1] === '十') return String(CN_NUM[t[0]] * 10)
    if (t.length === 1) return String(CN_NUM[t])
  }
  const m3 = /^(?:第)?(VIII|VII|VI|IV|IX|III|II|V|X|I)(?![A-Za-z])/i.exec(s)
  if (m3) return String(ROMAN_VAL[m3[1].toUpperCase()])
  return s.toLowerCase()
}

/** 小题号归一："(4)" / "4." / "４" → "4"；"12(1)" → "12(1)"（括号里的子题号保留，12(1) 和 12(2) 是两道题）；没有数字就原样去标点小写 */
export function normNo(raw: string): string {
  const s = String(raw ?? '').normalize('NFKC').trim()
  const m = /\d+/.exec(s)
  if (m) {
    const main = String(Number(m[0]))
    const sub = /^\s*[(（]\s*([0-9]+|[A-Za-z])\s*[)）]/.exec(s.slice((m.index ?? 0) + m[0].length))
    return sub ? `${main}(${sub[1].toLowerCase()})` : main
  }
  return s.replace(/[\s.、,，:：()（）]/g, '').toLowerCase()
}

/** 条内位置换成页面上的位置 */
export function absY(it: Pick<RawItem, 'y' | 'stripY'>): number | null {
  if (it.y === null || !Number.isFinite(it.y)) return null
  const y = Math.min(1, Math.max(0, it.y))
  return it.stripY[0] + y * (it.stripY[1] - it.stripY[0])
}

/** 悲观程度：错 > 看不清 > 没记号 > 对 */
const PESSIMISM: Record<TeacherMark, number> = { wrong: 3, unclear: 2, none: 1, right: 0 }

/** 同一道题的两次读法一致吗：老师批改、学生答案、AI 答案都要一样 */
/** AI 没给出真答案（听力 / ? / 空） */
const noAi = (s: string): boolean => { const t = s.trim(); return t === '' || t === '?' || t === '？' || t === '听力' }

/**
 * 两次读法是否一致：老师批改必须一样；学生答案两次都读出来时要一样（一次读出、一次看不清不算矛盾）；
 * AI 答案两次都给出时要一样（一次给出、一次给不出不算矛盾）
 */
function consistent(a: RawItem, b: RawItem, subject?: string): boolean {
  if (a.teacher !== b.teacher) return false
  const ua = isUnreadable(a.student), ub = isUnreadable(b.student)
  if (!ua && !ub && !sameAnswer(a.student, b.student, subject) && !(a.student.trim() === '' && b.student.trim() === '')) return false
  if (!noAi(a.aiAnswer) && !noAi(b.aiAnswer) && !(a.aiAnswer.trim() === b.aiAnswer.trim() || sameAnswer(a.aiAnswer, b.aiAnswer, subject))) return false
  return true
}

/** 两次读的取舍：老师批改更悲观的那次；一样悲观就取学生答案读得出的那次，再取 AI 有把握的 */
function pickPessimistic(a: RawItem, b: RawItem): RawItem {
  const d = PESSIMISM[a.teacher] - PESSIMISM[b.teacher]
  if (d !== 0) return d > 0 ? a : b
  const ra = isUnreadable(a.student) ? 0 : 1, rb = isUnreadable(b.student) ? 0 : 1
  if (ra !== rb) return ra > rb ? a : b
  if (a.aiSure !== b.aiSure) return a.aiSure ? a : b
  return a
}

/**
 * 合并。输入顺序不限；返回按「照片 → 页 → 栏 → 页面上的位置」排好的题。
 * 大题号为空时，用同一页同一栏里、位置在它前面最近的一道有大题号的题推断（读不出位置的按条的先后）。
 */
export function mergeItems(raw: RawItem[], subject?: string): MergedItem[] {
  const items: MergedItem[] = raw.map(r => ({ ...r, absY: absY(r), doubleRead: false, conflict: false }))
  // 先按位置排（读不出位置的用条的中点代替，只用来排序和推断大题号）
  const sortY = (i: MergedItem) => i.absY ?? (i.stripY[0] + i.stripY[1]) / 2
  const order = (a: MergedItem, b: MergedItem) => a.photo - b.photo || a.page - b.page || a.col - b.col || sortY(a) - sortY(b)
  items.sort(order)

  // 推断空的大题号
  const secOf = new Map<MergedItem, string>()
  let last: { key: string; sec: string } | null = null
  for (const it of items) {
    const key = `${it.photo}/${it.page}/${it.col}`
    if (last && last.key !== key) last = null
    const own = normSec(it.sec)
    if (own) { last = { key, sec: own }; secOf.set(it, own) }
    else secOf.set(it, last ? last.sec : '')
  }

  const out: MergedItem[] = []
  // 只合并来自不同横条的读法：同一条里相邻的题（12(1) 和 12(2)、没有题号的连续小题）本来就是不同的题
  const stripKey = (i: RawItem): string => `${i.photo}/${i.page}/${i.col}/${i.stripY[0]}`
  const srcs = new Map<MergedItem, Set<string>>()
  // 先处理正常的读法，再用核对用的读法去对
  for (const it of [...items.filter(i => !i.verifyOnly), ...items.filter(i => i.verifyOnly)]) {
    const sec = secOf.get(it)!
    const no = normNo(it.no)
    const dup = out.find(o => {
      if (o.photo !== it.photo || o.page !== it.page || o.col !== it.col) return false
      if (normNo(o.no) !== no) return false
      // 大题号要一致；核对用的读法允许一边读不出大题号
      const os = secOf.get(o)!
      if (os !== sec && !(it.verifyOnly && (!os || !sec))) return false
      if (srcs.get(o)!.has(stripKey(it))) return false
      // 同一道题在两条里的位置相差不会超过一条的重叠范围；差太远是别的大题里的同号题
      if (o.absY !== null && it.absY !== null && Math.abs(o.absY - it.absY) > 0.12) return false
      return true
    })
    if (!dup) { if (it.verifyOnly) continue; out.push(it); srcs.set(it, new Set([stripKey(it)])); continue }
    secOf.set(dup, sec)
    srcs.get(dup)!.add(stripKey(it))
    if (consistent(dup, it, subject)) {
      dup.doubleRead = true
      if (dup.absY !== null && it.absY !== null) dup.absY = (dup.absY + it.absY) / 2
      else if (dup.absY === null) dup.absY = it.absY
      // 题干取更长的那份
      if (it.stem.length > dup.stem.length) dup.stem = it.stem
      if (it.aiSure && !dup.aiSure) dup.aiSure = true
      // 一次没读出来的，用另一次读出来的补上
      if (isUnreadable(dup.student) && !isUnreadable(it.student)) dup.student = it.student
      if (noAi(dup.aiAnswer) && !noAi(it.aiAnswer) && dup.aiAnswer.trim() !== '听力') { dup.aiAnswer = it.aiAnswer; dup.aiSure = it.aiSure }
    } else {
      const keep = pickPessimistic(dup, it)
      const idx = out.indexOf(dup)
      const merged: MergedItem = { ...keep, absY: dup.absY !== null && it.absY !== null ? (dup.absY + it.absY) / 2 : (dup.absY ?? it.absY), doubleRead: false, conflict: true }
      secOf.set(merged, sec)
      srcs.set(merged, srcs.get(dup)!)
      out[idx] = merged
    }
  }
  // 补上推断出的大题号（给后面存库用）
  return out.map(o => ({ ...o, sec: secOf.get(o) || o.sec })).sort(order)
}
