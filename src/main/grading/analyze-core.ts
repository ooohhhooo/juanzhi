/**
 * 批改卷分析的纯逻辑：组装发给 AI 的文字、校验和整理 AI 的输出。不依赖 electron / 数据库，单测直接加载。
 * 发给 AI 的内容只含学员代号；真名不在输入里，调用方还可以传一份「要抹掉的名字」做兜底（见 scrub）。
 */
import { z } from 'zod'
import { EXPLAIN_CLIP, encodeExplain, rightAnswerOf } from '../../shared/grading.ts'
import type { CourseHit, ExplainParts, GradeItem, GradeResult, Verdict } from '../../shared/grading.ts'
import { courseLine } from './course-hit.ts'

export type WeakKp = GradeResult['weakKps'][number]
export type Practice = GradeResult['practice'][number]
export interface KpInfo { name: string; plain: string }

export const isWrongVerdict = (v: Verdict): boolean => v === 'wrong' || v === 'half'

// ───────── 输出 schema ─────────

const idNum = z.coerce.number().int()
export const KpOutSchema = z.object({
  items: z.array(z.object({
    id: idNum,
    kp: z.string().default(''),
    kp2: z.array(z.string()).default([]),
    qtype: z.string().default('')
  }))
})
const optStr = z.string().nullish().transform(v => v ?? '')
export const ExplainOutSchema = z.object({
  // 1.7.1 起每道错题四项（wrongAt / kp / method / trick）；模型偶尔仍只给一段 text，当作 wrongAt（见 explainPartsOf）
  explain: z.array(z.object({ id: idNum, text: optStr, wrongAt: optStr, kp: optStr, method: optStr, trick: optStr })).default([]),
  practice: z.array(z.object({
    kp: z.string(),
    questions: z.array(z.object({
      q: z.string().min(1),
      options: z.array(z.string()).default([]),
      answer: z.string().min(1),
      why: z.string().default('')
    })).default([])
  })).default([]),
  parentMessage: z.string().default(''),
  summary: z.string().default('')
})
/**
 * 孩子的答案在照片上看不清时，模型偶尔仍写成「孩子没写」（家长会以为交了白卷）。规则写在提示词里也会被忽略，
 * 所以程序再兜一道：把「没写 / 没答 / 没作答 / 空着 / 没填」改成「看不清」。「没答对」「没写对」这类不动。
 */
const NOT_WRITTEN_RE = /(孩子)?(?:没有?写(?![对错好全完])(?:答案|出来)?|没有?作答|未作答|没有?答(?![对错好全完案])|空着(?:没写)?|没有?填(?![对错好全完])(?:写)?)/g
export function fixUnreadClaims(text: string): string {
  if (!text) return text
  return text.replace(NOT_WRITTEN_RE, (_m, kid) => (kid ? '孩子的答案照片上看不清' : '答案看不清'))
}

export const TextOutSchema = z.object({ parentMessage: z.string().min(1), summary: z.string().min(1) })

/** 模型给的一条讲解 → 四段；只给了 text 的当作「错在哪儿」；什么内容都没有返回 null */
export function explainPartsOf(e: { text?: string; wrongAt?: string; kp?: string; method?: string; trick?: string }): ExplainParts | null {
  const p: ExplainParts = { wrongAt: (e.wrongAt || e.text || '').trim(), kp: (e.kp ?? '').trim(), method: (e.method ?? '').trim(), trick: (e.trick ?? '').trim() }
  return p.wrongAt || p.kp || p.method ? p : null
}
/** 去代码、按每段长度截断，转成存库用的文本 */
export function storeExplain(p: ExplainParts, kpInfo: Map<string, KpInfo>): string {
  const f = (s: string, n: number): string => clipText(stripCodes(s, kpInfo), n)
  return encodeExplain({ wrongAt: f(p.wrongAt, EXPLAIN_CLIP.wrongAt), kp: f(p.kp, EXPLAIN_CLIP.kp), method: f(p.method, EXPLAIN_CLIP.method), trick: f(p.trick, EXPLAIN_CLIP.trick) })
}

// ───────── 小工具 ─────────

/** 一行表格里的一格：换行、竖线折成空格，截断 */
export const cell = (s: string | null | undefined, n = 80): string => {
  const t = String(s ?? '').replace(/[\r\n|]+/g, ' ').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}

/** 超长时在最近的标点处截断，没有标点再硬截 */
export function clipText(s: string, max: number): string {
  const t = s.trim()
  if (t.length <= max) return t
  const cut = t.slice(0, max)
  const p = Math.max(cut.lastIndexOf('。'), cut.lastIndexOf('！'), cut.lastIndexOf('？'), cut.lastIndexOf('；'), cut.lastIndexOf('.'), cut.lastIndexOf('，'))
  return p >= max * 0.6 ? cut.slice(0, p + 1) : cut.slice(0, max - 1) + '…'
}

/** 把给 AI 的文字里的真名换成代号（名字至少 2 个字才处理，免得误伤单字） */
export function scrub(text: string, code: string, names: string[] = []): string {
  let t = text
  for (const n of names) { const x = n.trim(); if (x.length >= 2) t = t.split(x).join(code) }
  return t
}

const KP_CODE_RE = /\b[A-Z]{2,}[A-Z0-9_]*(?:\.[A-Z0-9_]+)+\b/g
/** 模型偶尔会把知识点代码写进文字里：换成名称，不认识的删掉 */
export function stripCodes(text: string, kpInfo: Map<string, KpInfo>): string {
  return text.replace(KP_CODE_RE, m => kpInfo.get(m)?.name ?? '').replace(/[（(]\s*[）)]/g, '').replace(/\s{2,}/g, ' ').trim()
}

export const verdictText = (v: Verdict): string => (v === 'right' ? '对' : v === 'wrong' ? '错' : v === 'half' ? '半对' : '待定')
const GRADE_INFO = (g: number | null): string => (g ? `${g} 年级` : '')
export const gradeInfo = GRADE_INFO

/** 正确答案：程序推出来的（判断题）优先，其次 AI 做的参考答案；都没法用（听力、AI 做不了）时写「（未知）」 */
export const correctAnswerOf = (it: GradeItem): string => rightAnswerOf(it) || '（未知）'

/** 学生答案给 AI 看时的说明：原样给，并说清 ✗ / × 是学生写的「错」、√ 是「对」；读不出写「（没写）」或「（看不清）」 */
export function studentAnswerText(it: GradeItem): string {
  const a = it.studentAnswer.trim()
  if (!a) return '（没写）'
  if (/^[?？\s]+$/.test(a)) return '（看不清）'
  const n = a.normalize('NFKC').replace(/[\s()（）.。]/g, '').toLowerCase()
  if (['✗', '✘', '×', '✕', '❌', 'f', 'false', '错', '错误'].includes(n)) return `${cell(a, 30)}（学生写的“错”）`
  if (['√', '✓', '✔', '☑', 't', 'true', '对', '正确'].includes(n)) return `${cell(a, 30)}（学生写的“对”）`
  return cell(a, 40)
}

// ───────── 给 AI 的文字 ─────────

/** 按大题分组、每组不拆开（单个大题超过 max 才拆），每批不超过 max 道题 */
export function chunkBySection(items: GradeItem[], max = 60): GradeItem[][] {
  const groups: GradeItem[][] = []
  for (const it of items) {
    const g = groups[groups.length - 1]
    if (g && g[0].sec === it.sec) g.push(it)
    else groups.push([it])
  }
  const chunks: GradeItem[][] = []
  let cur: GradeItem[] = []
  for (const g of groups) {
    if (cur.length && cur.length + g.length > max) { chunks.push(cur); cur = [] }
    if (g.length > max) { for (let i = 0; i < g.length; i += max) chunks.push(g.slice(i, i + max)); continue }
    cur.push(...g)
  }
  if (cur.length) chunks.push(cur)
  return chunks
}

export function itemLines(items: GradeItem[], code: string, names: string[]): string {
  return items.map(it => [it.id, cell(it.sec, 20), cell(it.no, 12), it.isListening ? '听力' : '', cell(it.stem, 40), cell(it.studentAnswer, 40), cell(it.aiAnswer, 40), verdictText(it.verdict)].join(' | ')).map(l => scrub(l, code, names)).join('\n')
}

export function totalsText(items: GradeItem[]): string {
  const c = { right: 0, wrong: 0, half: 0, unknown: 0 }
  for (const it of items) c[it.verdict]++
  return `共 ${items.length} 题，对 ${c.right} 题，错 ${c.wrong + c.half} 题${c.half ? `（其中半对 ${c.half} 题）` : ''}${c.unknown ? `，还有 ${c.unknown} 题老师没确认` : ''}`
}

/** 做对的题所属的知识点（供话术先肯定），最多 5 个 */
export function goodKps(items: GradeItem[], kpInfo: Map<string, KpInfo>): string {
  const n = new Map<string, number>()
  for (const it of items) if (it.verdict === 'right' && it.kpMain) n.set(it.kpMain, (n.get(it.kpMain) ?? 0) + 1)
  const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, 5)
  return top.length ? top.map(([kp, c]) => `${cell(kpInfo.get(kp)?.name ?? '其他', 30)}（${cell(kpInfo.get(kp)?.plain ?? '', 40) || '—'}）做对 ${c} 题`).join('\n') : '（无）'
}

export function coursesText(weak: WeakKp[]): string {
  const lines = weak.filter(w => w.courses.length).map(w => `${w.kpName}：${w.courses.map(courseLine).join('；')}`)
  return lines.length ? lines.join('\n') : '（无）'
}

/** 错题按知识点归类（知识点不详的题不进来），错得多的在前 */
export function buildWeakKps(items: GradeItem[], kpInfo: Map<string, KpInfo>, hits: Map<string, CourseHit[]>): WeakKp[] {
  const by = new Map<string, number[]>()
  for (const it of items) if (isWrongVerdict(it.verdict) && it.kpMain) { const a = by.get(it.kpMain) ?? []; a.push(it.id); by.set(it.kpMain, a) }
  return [...by].map(([kp, ids]): WeakKp => ({ kp, kpName: kpInfo.get(kp)?.name ?? '其他知识点', plain: kpInfo.get(kp)?.plain ?? '', wrongItems: ids, courses: hits.get(kp) ?? [] }))
    .sort((a, b) => b.wrongItems.length - a.wrongItems.length || a.kp.localeCompare(b.kp))
}

export function wrongLines(wrong: GradeItem[], kpInfo: Map<string, KpInfo>, code: string, names: string[]): string {
  return wrong.map(it => {
    const k = kpInfo.get(it.kpMain)
    return [it.id, cell(it.sec, 20), cell(it.no, 12), cell(it.stem, 60), studentAnswerText(it), cell(correctAnswerOf(it), 40), it.isListening ? '听力' : '笔试', cell(k ? (k.plain || k.name) : '', 50)].join(' | ')
  }).map(l => scrub(l, code, names)).join('\n')
}

export function practiceKpLines(weak: WeakKp[]): string {
  return weak.map(w => `${w.kp} | ${cell(w.kpName, 30)} | ${cell(w.plain, 60) || '—'} | ${w.wrongItems.length}`).join('\n')
}

/** 话术用：错在哪（白话 | 几题 | 一个例子） */
export function weakLines(weak: WeakKp[], items: GradeItem[], code: string, names: string[]): string {
  const byId = new Map(items.map(i => [i.id, i]))
  if (!weak.length) return '（没有错题）'
  return weak.map(w => {
    const ex = byId.get(w.wrongItems[0])
    return scrub(`${cell(w.plain || w.kpName, 60)} | ${w.wrongItems.length} 题 | ${ex ? `孩子写「${cell(ex.studentAnswer, 30) || '?'}」，正确是「${cell(correctAnswerOf(ex), 30)}」` : ''}`, code, names)
  }).join('\n')
}

// ───────── 整理 AI 的输出 ─────────

export interface KpTag { kpMain: string; kpSecondary: string[]; qtype: string }

/** 代码不在树 / 表里的丢掉；主知识点没了就用第一个有效的次知识点顶上；次知识点最多 2 个、不重复 */
export function cleanTags(out: z.infer<typeof KpOutSchema>, ids: Set<number>, kps: Set<string>, qtypes: Set<string>): Map<number, KpTag> {
  const m = new Map<number, KpTag>()
  for (const r of out.items) {
    if (!ids.has(r.id) || m.has(r.id)) continue
    let main = r.kp.trim()
    const sec: string[] = []
    for (const c of r.kp2.map(x => x.trim())) if (kps.has(c) && !sec.includes(c)) sec.push(c)
    if (!kps.has(main)) main = ''
    if (!main && sec.length) main = sec.shift()!
    const q = r.qtype.trim()
    m.set(r.id, { kpMain: main, kpSecondary: sec.filter(c => c !== main).slice(0, 2), qtype: qtypes.has(q) ? q : '' })
  }
  return m
}

const normQ = (s: string): string => s.replace(/[\s_]+/g, '').toLowerCase()

/** 整理举一反三：只留要出练习的知识点；字母答案换成选项原文；答案不在选项里的、照抄原题的丢掉；每个知识点最多 3 道 */
export function cleanPractice(raw: z.infer<typeof ExplainOutSchema>['practice'], allowed: Set<string>, stems: string[]): Practice[] {
  const bad = new Set(stems.map(normQ).filter(s => s.length >= 6))
  const merged = new Map<string, Practice['questions']>()
  for (const p of raw) {
    const kp = p.kp.trim()
    if (!allowed.has(kp)) continue
    const list = merged.get(kp) ?? []
    for (const q of p.questions) {
      const options = q.options.map(o => o.trim()).filter(Boolean)
      let answer = q.answer.trim()
      if (options.length) {
        const letter = /^([A-Da-d])(?:[.、:：]|$)/.exec(answer)
        if (letter && options.length > letter[1].toUpperCase().charCodeAt(0) - 65) answer = options[letter[1].toUpperCase().charCodeAt(0) - 65]
        if (!options.includes(answer)) continue
      }
      if (bad.has(normQ(q.q))) continue
      list.push({ q: q.q.trim(), options, answer, why: clipText(q.why, 80) })
    }
    merged.set(kp, list)
  }
  return [...merged].filter(([, qs]) => qs.length).map(([kp, qs]) => ({ kp, questions: qs.slice(0, 3) }))
}

/** AI 漏了某道错题的讲解时，用程序拼一句保底的 */
export function fallbackExplain(it: GradeItem): string {
  const raw = it.studentAnswer.trim()
  const sa = studentAnswerText(it)
  const mine2 = sa === '（没写）' || sa === '（看不清）' ? '' : sa.endsWith('”）') ? `孩子写的是「${cell(raw, 30)}」（判断为“${sa.slice(-3, -2)}”），` : `孩子写的是「${cell(raw, 30)}」，`
  const right = correctAnswerOf(it)
  if (right !== '（未知）') return `${mine2}正确答案是「${cell(right, 30)}」，建议对照课本再看一遍。`
  return it.isListening ? `${mine2}这道听力题没做对，平时可以多听几遍原文、边听边抓关键词。` : `${mine2}这道题没做对，建议结合课本再练一练同类题。`
}

// ───────── 没有 AI 时的保底话术 ─────────

export function templateTexts(code: string, items: GradeItem[], weak: WeakKp[]): { parentMessage: string; summary: string } {
  const wrong = items.filter(i => isWrongVerdict(i.verdict)).length
  const right = items.filter(i => i.verdict === 'right').length
  if (!wrong && !right) return { parentMessage: '', summary: '还没有确定对错的题，请先看一眼拿不准的题。' }
  if (!wrong) return { parentMessage: `${code}这次卷子完成得很不错，题目基本都做对了，说明平时学得扎实。继续保持，平时多读多练，把已经会的巩固牢。`, summary: `${code}这次没有错题，保持现状即可。` }
  const names = weak.slice(0, 2).map(w => w.kpName).join('、')
  return { parentMessage: `${code}这次有 ${right} 道题做对了，基础是有的。有 ${wrong} 道题还需要加强${names ? `，主要集中在「${names}」` : ''}，可以针对这几处专门练一练。`, summary: `错 ${wrong} 题${names ? `，主要是${names}` : ''}。` }
}
