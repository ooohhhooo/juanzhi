/**
 * 批改卷：切条的计划、模型回复的整理、卷头名字的读取（纯函数，不依赖 electron，单测直接加载）。
 * 切条：每页按栏分开，每栏切成有重叠的横条（高 22%，步长 16%），每条带上「所在大题」的本机识别文字。
 */
import { findSpreadSplit, lineNumber } from './photo-prep.ts'
import type { TextLine } from './photo-prep.ts'
import type { RawItem } from './merge'
import type { GradeItem, TeacherMark } from '../../shared/grading'

export const STRIP_H = 0.22
export const STRIP_STEP = 0.16
/** 一次发给模型几条（每次条数多，模型要输出很久；少一点、多发几次并发跑更快） */
export const STRIPS_PER_CALL = 3

export interface StripPlan {
  col: number
  colX: [number, number]
  stripY: [number, number]
  /** 所在大题的本机识别文字（可能有错字），没有为 '' */
  label: string
  /** 小图的第二套横条：只用来核对第一套读到的题，不新增题（见 merge.ts） */
  verifyOnly?: boolean
}

/** 页内的文字行（相对这一页的 0–1 坐标）→ 每条的位置和标签 */
/**
 * 切条计划。offset：第一条从多高开始（0–1）。小图会再切一套错开半格的（offset = STRIP_STEP / 2），
 * 让每道题都被两条不同的横条读到，两次红笔读得一致才自动定（小图上单次读红笔不稳，见 verdict.ts）
 */
export function planStrips(lines: TextLine[], pageW: number, pageH: number, offset = 0, verifyOnly = false): StripPlan[] {
  // 分栏：页面不宽也照样找栏缝（把宽度当成 2 倍高，绕过「横幅才拆」的判断）
  const gut = findSpreadSplit(lines, pageH * 2, pageH)
  const cols: Array<[number, number]> = gut == null ? [[0, 1]] : [[0, gut + 0.01], [gut - 0.01, 1]]
  const secs = lines.filter(l => { const n = lineNumber(l.text); return n !== null && n < 100 })
  const out: StripPlan[] = []
  void pageW
  cols.forEach(([cx0, cx1], col) => {
    for (let y = offset; y < 0.95; y += STRIP_STEP) {
      const y0 = y, y1 = Math.min(1, y + STRIP_H)
      const sec = secs.filter(s => s.x + s.w / 2 >= cx0 && s.x + s.w / 2 <= cx1 && s.y < y1 - 0.03).sort((a, b) => b.y - a.y)[0]
      const text = sec ? lines.filter(l => l.y >= sec.y - 0.002 && l.y < sec.y + 0.045 && Math.abs(l.x - sec.x) < 0.1).map(l => l.text).join('') : ''
      out.push({ col, colX: [cx0, cx1], stripY: [y0, y1], label: text ? `这一条所在的大题（本机识别，可能有错字）：「${text.slice(0, 70)}」` : '', ...(verifyOnly ? { verifyOnly: true } : {}) })
      if (y1 >= 1) break
    }
  })
  return out
}

/** 落在遮挡框里的文字行不能发给 AI（可能是姓名栏），也不用来建议学员 */
export function dropMasked(lines: TextLine[], masks: Array<{ x: number; y: number; w: number; h: number }>): TextLine[] {
  return lines.filter(l => {
    const cx = l.x + l.w / 2, cy = l.y + l.h / 2
    return !masks.some(m => cx >= m.x && cx <= m.x + m.w && cy >= m.y && cy <= m.y + m.h)
  })
}

const TEACHER: Record<string, TeacherMark> = { right: 'right', wrong: 'wrong', none: 'none', unclear: 'unclear' }

const str = (v: unknown): string => (typeof v === 'string' ? v : typeof v === 'number' ? String(v) : '')

/**
 * 模型一次的回复（已经解析成对象）→ 题目。img 是这一组里的第几张图（从 1 开始），strips 是这一组图对应的条。
 * 容错：缺字段补空、teacher 不认识当「看不清」、img 超范围的题丢掉。不输出人名的要求在提示词里，这里不再过滤。
 */
export function parseStripReply(value: unknown, strips: Array<StripPlan & { photo: number; page: number }>): RawItem[] {
  const arr = (value as any)?.items
  if (!Array.isArray(arr)) return []
  const out: RawItem[] = []
  for (const r of arr) {
    if (!r || typeof r !== 'object') continue
    const k = Number(r.img) - 1
    const s = strips[k]
    if (!s || !Number.isInteger(k)) continue
    const y = typeof r.y === 'number' && Number.isFinite(r.y) && r.y >= 0 && r.y <= 1 ? r.y : null
    const aiSure = r.ai_sure === true || r.ai_sure === 'true'
    out.push({
      photo: s.photo, page: s.page, col: s.col, colX: s.colX, stripY: s.stripY, verifyOnly: s.verifyOnly || undefined,
      sec: str(r.sec), no: str(r.no), teacher: TEACHER[str(r.teacher).toLowerCase()] ?? 'unclear',
      teacherEvidence: str(r.teacher_evidence).slice(0, 80), student: str(r.student), aiAnswer: str(r.ai_answer), aiSure,
      stem: str(r.stem).slice(0, 60), y, note: str(r.note).slice(0, 80), secText: s.label
    })
  }
  return out
}

/** 回复顶层的卷面分数：老师写在卷头 / 分数栏的总得分（原样）和卷面满分；看不到为 null */
export function parseStripMeta(value: unknown): { score: string | null; full: number | null } {
  const v = value as any
  const sRaw = v?.score_written
  const score = (typeof sRaw === 'string' ? sRaw : typeof sRaw === 'number' ? String(sRaw) : '').trim().slice(0, 20)
  const fRaw = v?.full_score
  const f = typeof fRaw === 'number' ? fRaw : typeof fRaw === 'string' && /^\d+(\.\d+)?$/.test(fRaw.trim()) ? Number(fRaw) : NaN
  return { score: score && !/^(null|无|没有|none)$/i.test(score) ? score : null, full: Number.isFinite(f) && f > 0 && f <= 1000 ? f : null }
}

/** 一道题在页面上的位置（0–1，左上右下），读不出垂直位置返回 null：x 用栏的范围，y 取题号那行上下一小段 */
export function boxOf(it: { colX: [number, number]; absY: number | null }): GradeItem['box'] {
  if (it.absY === null) return null
  const y0 = Math.max(0, it.absY - 0.035), y1 = Math.min(1, it.absY + 0.065)
  const r = (v: number) => Math.round(v * 10000) / 10000
  return [r(it.colX[0]), r(y0), r(it.colX[1]), r(y1)]
}

/**
 * 一批题的框：同一页同一栏按位置排序，每道题下边界取「下一道题的位置减一点」和「自己位置 + 0.08」中较小的；
 * 上边界取「自己位置 - 0.02」和「上一道题的下边界」中较大的，这样题目间距小时框也不会叠在一起。读不出位置的题框是 null、不参与排序。
 * 返回和输入同样顺序的数组。
 */
export function layoutBoxes(items: Array<{ photo: number; page: number; col: number; colX: [number, number]; absY: number | null }>): Array<GradeItem['box']> {
  const out: Array<GradeItem['box']> = items.map(() => null)
  const groups = new Map<string, number[]>()
  items.forEach((it, i) => {
    if (it.absY === null) return
    const k = `${it.photo}/${it.page}/${it.col}`
    groups.set(k, [...(groups.get(k) ?? []), i])
  })
  const r = (v: number) => Math.round(v * 10000) / 10000
  for (const idx of groups.values()) {
    idx.sort((a, b) => items[a].absY! - items[b].absY!)
    let prevBottom = 0
    idx.forEach((i, n) => {
      const y = items[i].absY!
      const next = n + 1 < idx.length ? items[idx[n + 1]].absY! - 0.005 : Infinity
      const bottom = Math.min(1, y + 0.08, Math.max(next, y + 0.005))
      const top = Math.max(0, y - 0.02, prevBottom)
      out[i] = [r(items[i].colX[0]), r(top), r(items[i].colX[1]), r(bottom)]
      prevBottom = bottom
    })
  }
  return out
}

/** 听力题：AI 说「听力」，或者所在大题的标题里有「听」「录音」 */
export function isListeningItem(it: { aiAnswer: string; secText?: string }, subject?: string): boolean {
  // 只有英语有听力题：语文的「听写」、数学里的「听」字都不能被当成听力
  if (subject && subject !== 'english') return false
  return it.aiAnswer.trim() === '听力' || /听|录音|listen/i.test(it.secText ?? '')
}

const LABELS_AFTER = /(班\s*级|学\s*校|学\s*号|考\s*号|座\s*号|得\s*分|分\s*数|成\s*绩|日\s*期)/

/**
 * 卷头姓名栏旁的手写字（只在本机用来建议是哪个学员，绝不发给 AI）。lines 是转正后的识别结果，必须在遮挡之前读。
 * 读不出返回 ''。只认 2–4 个汉字（或常见的 2–12 个英文字母）。
 */
export function nameHintFrom(lines: TextLine[]): string {
  const ok = (t: string): string => {
    const s = t.replace(/[\s_:：.。、，,\-—]/g, '')
    if (/^[一-鿿]{2,4}$/.test(s) && !/姓名|班级|学校|学号|考号/.test(s)) return s
    if (/^[A-Za-z]{2,12}$/.test(s)) return s
    return ''
  }
  for (const l of lines) {
    const m = /姓\s*名/.exec(l.text)
    if (!m) continue
    const t = l.text.trim()
    if (t.length > 24 && m.index > 2) continue   // 题目里碰巧出现「姓名」
    // 同一行里标签后面的字
    const after = l.text.slice(m.index + m[0].length)
    const cut = after.search(LABELS_AFTER)
    const hit = ok(cut >= 0 ? after.slice(0, cut) : after)
    if (hit) return hit
    // 旁边另一行：垂直位置和标签重叠，在标签右边，最近的一个
    const cy = l.y + l.h / 2
    const near = lines
      .filter(o => o !== l && o.x >= l.x + l.w * 0.5 && o.y <= cy && o.y + o.h >= cy && o.x - (l.x + l.w) < 0.25)
      .sort((a, b) => a.x - b.x)
    for (const o of near) { const h = ok(o.text.replace(LABELS_AFTER, '')); if (h) return h }
  }
  return ''
}

// ───────── 小的纯函数（pipeline / queue 用，放这里方便单测）─────────

/** 兜底遮挡：标签字 / 装订线 / 页边都没认出姓名栏时，把第一页（左页）最上面一条涂掉 */
export const FALLBACK_TOP = 0.12
export const FALLBACK_NOTICE = '卷头没认出姓名栏，已按惯例遮住最上面一条，最上面的题可能读不到'
export function topFallbackMask(split: number | null): Array<{ x: number; y: number; w: number; h: number }> {
  return [{ x: 0, y: 0, w: split == null ? 1 : Math.min(1, split + 0.01), h: FALLBACK_TOP }]
}

/** 读图并发数：照 AI 设置的 concurrency，最少 4、最多 8 */
export const readConcurrency = (c: number): number => Math.max(4, Math.min(8, Number.isFinite(c) ? Math.floor(c) : 4))

/** 批量上传失败原因：全部列出来，最多 5 条 */
export function summarizeErrors(errors: string[]): string {
  const shown = errors.slice(0, 5).join('；')
  return errors.length > 5 ? `${shown}；……还有 ${errors.length - 5} 份也失败了` : shown
}
