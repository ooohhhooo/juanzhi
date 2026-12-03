/**
 * 批改卷分析（AI 文字部分）：标知识点和题型 → 错题讲解 + 举一反三 + 家长话术 + 总结。
 * 提示词：p8_grade_kp（标知识点）、p8_grade_explain（讲解等四样）、p8_grade_text（只重写话术和总结：没有错题 / 老师改了对错后）。
 * 发给 AI 的只有学员代号和卷面文字；真名既不在输入里，ctx.names 里给了的名字还会被抹掉。
 * 为了单测不联网、不依赖 electron，所有外部依赖（模型、提示词、知识点树、课程）都在 AnalyzeDeps 里，默认用真实的，测试传假的。
 */
import type { ZodType, z } from 'zod'
import type { CourseHit, ExplainParts, GradeItem, GradeResult } from '../../shared/grading.ts'
import { subjectName } from '../../shared/subject.ts'
import { isUnreadable } from './verdict.ts'
import { extractJson, formatZodError } from '../parse/schema.ts'
import {
  ExplainOutSchema, KpOutSchema, TextOutSchema, fixUnreadClaims, buildWeakKps, chunkBySection, cleanPractice, cleanTags, clipText, coursesText, fallbackExplain, explainPartsOf, storeExplain,
  gradeInfo, goodKps, isWrongVerdict, itemLines, practiceKpLines, stripCodes, templateTexts, totalsText, weakLines, wrongLines
} from './analyze-core.ts'
import type { KpInfo, KpTag } from './analyze-core.ts'

export interface AnalyzeInput { paperId: string; subject: string; grade: number | null; studentCode: string; items: GradeItem[] }
export interface AnalyzeOutput {
  items: Array<{ id: number; kpMain: string; kpSecondary: string[]; qtype: string; explain: string }>
  weakKps: GradeResult['weakKps']
  practice: GradeResult['practice']
  parentMessage: string
  summary: string
}

export interface Msg { role: 'system' | 'user' | 'assistant'; content: string }
/** 模型没给这道题的讲解时的保底：只有「错在哪儿」一段 */
const fallbackParts = (i: GradeItem): ExplainParts => ({ wrongAt: fallbackExplain(i), kp: '', method: '', trick: '' })

export type CallKind = 'grade-kp' | 'grade-explain' | 'grade-text'
export type PromptName = 'p8_grade_kp' | 'p8_grade_explain' | 'p8_grade_text'

export interface AnalyzeDeps {
  /** 调一次文字模型，返回正文（JSON 文本）；用量由实现记录 */
  call(kind: CallKind, messages: Msg[], o: { paperId: string; signal: AbortSignal }): Promise<string>
  prompt(id: PromptName, part: 'system' | 'user', subject: string): string
  taxonomy(subject: string): { kps: Set<string>; qtypes: Set<string>; treeText: string; qtypeText: string }
  kpInfo(codes: string[]): Map<string, KpInfo>
  courseHits(codes: string[], subject: string): Map<string, CourseHit[]>
}
export interface AnalyzeCtx { signal: AbortSignal; onProgress: (msg: string) => void; /** 兜底：要从发给 AI 的文字里抹掉的名字（比如学员真名） */ names?: string[] }

/** 单批讲解最多几道错题；超过就分批（只有第一批写话术和练习） */
export const EXPLAIN_BATCH = 30
/** 最多给几个知识点出举一反三 */
export const PRACTICE_KP_MAX = 4

const fill = (tpl: string, vars: Record<string, string>): string => tpl.replace(/\{\{([A-Z_]+)\}\}/g, (m, k: string) => (k in vars ? vars[k] : m))
const aborted = (s: AbortSignal): void => { if (s.aborted) throw new Error('已取消') }

/** 调模型 → 取 JSON → 用 zod 校验（再过一道额外检查）；失败带着错误信息让模型重来一次 */
export async function callJson<T>(deps: AnalyzeDeps, kind: CallKind, base: Msg[], schema: ZodType<T, any, any>, o: { paperId: string; signal: AbortSignal }, extra?: (v: T) => string | null): Promise<T> {
  let msgs = base
  let lastErr = ''
  for (let attempt = 0; attempt < 2; attempt++) {
    aborted(o.signal)
    const raw = await deps.call(kind, msgs, o)
    const j = extractJson(raw)
    let problem = ''
    if (!j.ok) problem = `不是合法的 JSON（${j.error}）`
    else {
      const r = schema.safeParse(j.value)
      if (r.success) { const bad = extra?.(r.data); if (!bad) return r.data; problem = bad } else problem = formatZodError(r.error)
    }
    lastErr = problem
    msgs = [...base, { role: 'assistant', content: raw }, { role: 'user', content: `你上一次的输出不符合要求：\n${problem}\n请严格按 system 中的格式重新输出完整的 JSON（只输出 JSON，不要解释）。` }]
  }
  throw new Error(`AI 返回的内容格式不对，已重试一次仍不行：${lastErr}`)
}

const tplVars = (inp: AnalyzeInput): Record<string, string> => ({ SUBJECT_NAME: subjectName(inp.subject), STUDENT_CODE: inp.studentCode, GRADE_INFO: gradeInfo(inp.grade) })
const build = (deps: AnalyzeDeps, id: PromptName, subject: string, vars: Record<string, string>): Msg[] => [
  { role: 'system', content: fill(deps.prompt(id, 'system', subject), vars) },
  { role: 'user', content: fill(deps.prompt(id, 'user', subject), vars) }
]

/** 第 1 步：每道题标知识点和题型（按大题分组，一次发完；题很多时分批） */
async function tagItems(inp: AnalyzeInput, deps: AnalyzeDeps, ctx: AnalyzeCtx): Promise<Map<number, KpTag>> {
  const tax = deps.taxonomy(inp.subject)
  const tags = new Map<number, KpTag>()
  for (const chunk of chunkBySection(inp.items)) {
    const msgs = build(deps, 'p8_grade_kp', inp.subject, { ...tplVars(inp), KNOWLEDGE_TREE: tax.treeText, QUESTION_TYPES: tax.qtypeText, ITEMS: itemLines(chunk, inp.studentCode, ctx.names ?? []) })
    const out = await callJson(deps, 'grade-kp', msgs, KpOutSchema, { paperId: inp.paperId, signal: ctx.signal })
    for (const [id, t] of cleanTags(out, new Set(chunk.map(i => i.id)), tax.kps, tax.qtypes)) tags.set(id, t)
  }
  return tags
}

const withTags = (items: GradeItem[], tags: Map<number, KpTag>): GradeItem[] => items.map(it => { const t = tags.get(it.id); return t ? { ...it, ...t } : { ...it, kpMain: '', kpSecondary: [], qtype: '' } })

/** 重新分析：整份卷子的文字内容都重写 */
export async function analyzePaper(input: AnalyzeInput, ctx: { signal: AbortSignal; onProgress: (msg: string) => void; names?: string[] }, depsIn?: AnalyzeDeps): Promise<AnalyzeOutput> {
  const deps = depsIn ?? await realDeps()
  const names = ctx.names ?? []
  ctx.onProgress('正在给每道题标知识点…')
  const tags = await tagItems(input, deps, ctx)
  aborted(ctx.signal)
  const items = withTags(input.items, tags)
  const codes = [...new Set(items.flatMap(i => [i.kpMain, ...i.kpSecondary]).filter(Boolean))]
  const kpInfo = deps.kpInfo(codes)
  const wrong = items.filter(i => isWrongVerdict(i.verdict))
  const weakKps = buildWeakKps(items, kpInfo, deps.courseHits([...new Set(wrong.map(i => i.kpMain).filter(Boolean))], input.subject))
  const baseOut = (): AnalyzeOutput['items'] => items.map(i => ({ id: i.id, kpMain: i.kpMain, kpSecondary: i.kpSecondary, qtype: i.qtype, explain: '' }))

  if (!wrong.length) {
    // 没有错题：讲解和练习都没有，只需要一段表扬 + 保持的话术。调一次很短的 p8_grade_text；调不通就用程序模板，不让整份卷子因此失败
    const hasAnswered = items.some(i => i.verdict === 'right')
    let texts = templateTexts(input.studentCode, items, weakKps)
    if (hasAnswered) {
      ctx.onProgress('正在写家长话术…')
      try { texts = await writeTexts(input, items, weakKps, kpInfo, deps, ctx) } catch (e) { if (ctx.signal.aborted) throw e }
    }
    return { items: baseOut(), weakKps, practice: [], parentMessage: texts.parentMessage, summary: texts.summary }
  }

  ctx.onProgress('正在写错题讲解和家长话术…')
  const practiceKps = weakKps.slice(0, PRACTICE_KP_MAX)
  const batches: GradeItem[][] = []
  for (let i = 0; i < wrong.length; i += EXPLAIN_BATCH) batches.push(wrong.slice(i, i + EXPLAIN_BATCH))
  const explain = new Map<number, ExplainParts>()
  let practice: GradeResult['practice'] = []
  let parentMessage = ''
  let summary = ''
  for (const [bi, batch] of batches.entries()) {
    aborted(ctx.signal)
    const first = bi === 0
    const note = batches.length === 1 ? '' : first
      ? `这次只给你一部分错题（第 1 批，共 ${batches.length} 批）的讲解，其余批次另外写；practice、parentMessage、summary 照常根据整卷情况写。`
      : `这是第 ${bi + 1} 批（共 ${batches.length} 批）：这一批只写 explain，practice 写 []，parentMessage 和 summary 都写空字符串 ""。`
    const msgs = build(deps, 'p8_grade_explain', input.subject, {
      ...tplVars(input), TOTALS: totalsText(items), GOOD_KPS: goodKps(items, kpInfo),
      WRONG_ITEMS: wrongLines(batch, kpInfo, input.studentCode, names), PRACTICE_KPS: practiceKpLines(practiceKps), COURSES: coursesText(weakKps), PART_NOTE: note
    })
    const out = await callJson(deps, 'grade-explain', msgs, ExplainOutSchema, { paperId: input.paperId, signal: ctx.signal },
      v => (first && (!v.parentMessage.trim() || !v.summary.trim()) ? 'parentMessage 和 summary 不能是空的' : null))
    const ids = new Set(batch.map(i => i.id))
    for (const e of out.explain) { const p = explainPartsOf(e); if (ids.has(e.id) && p && !explain.has(e.id)) explain.set(e.id, p) }
    if (first) {
      practice = cleanPractice(out.practice, new Set(practiceKps.map(w => w.kp)), items.map(i => i.stem))
      parentMessage = out.parentMessage
      summary = out.summary
    }
  }
  const fixTexts = unreadFixer(items)
  const clean = (s: string, n: number): string => clipText(stripCodes(fixTexts(s), kpInfo), n)
  return {
    items: items.map(i => ({ id: i.id, kpMain: i.kpMain, kpSecondary: i.kpSecondary, qtype: i.qtype, explain: isWrongVerdict(i.verdict) ? storeExplain(fixUnreadParts(i, explain.get(i.id) ?? fallbackParts(i)), kpInfo) : '' })),
    weakKps,
    practice: practice.map(p => ({ ...p, questions: p.questions.map(q => ({ ...q, q: stripCodes(q.q, kpInfo), why: stripCodes(q.why, kpInfo) })) })),
    parentMessage: clean(parentMessage, 200),
    summary: clean(summary, 50)
  }
}

/** 答案看不清的错题：讲解里的「没写 / 没答」改成「看不清」 */
function fixUnreadParts(i: GradeItem, p: ExplainParts): ExplainParts {
  if (!isUnreadable(i.studentAnswer)) return p
  return { wrongAt: fixUnreadClaims(p.wrongAt), kp: fixUnreadClaims(p.kp), method: fixUnreadClaims(p.method), trick: p.trick }
}
/** 整卷的话术、总结：错题里有看不清的、又没有真正空着的，才把「没写」改成「看不清」（有真正没写的题时不能动） */
function unreadFixer(items: GradeItem[]): (s: string) => string {
  const wrong = items.filter(i => isWrongVerdict(i.verdict))
  const hasUnread = wrong.some(i => isUnreadable(i.studentAnswer))
  const hasBlank = wrong.some(i => String(i.studentAnswer ?? '').trim() === '')
  return hasUnread && !hasBlank ? fixUnreadClaims : (s: string) => s
}
async function writeTexts(input: AnalyzeInput, items: GradeItem[], weakKps: GradeResult['weakKps'], kpInfo: Map<string, KpInfo>, deps: AnalyzeDeps, ctx: { signal: AbortSignal; names?: string[] }): Promise<{ parentMessage: string; summary: string }> {
  const msgs = build(deps, 'p8_grade_text', input.subject, {
    ...tplVars(input), TOTALS: totalsText(items), GOOD_KPS: goodKps(items, kpInfo),
    WEAK_KPS: weakLines(weakKps, items, input.studentCode, ctx.names ?? []), COURSES: coursesText(weakKps)
  })
  const out = await callJson(deps, 'grade-text', msgs, TextOutSchema, { paperId: input.paperId, signal: ctx.signal })
  const fixTexts = unreadFixer(items)
  return { parentMessage: clipText(stripCodes(fixTexts(out.parentMessage), kpInfo), 200), summary: clipText(stripCodes(fixTexts(out.summary), kpInfo), 50) }
}

/**
 * 老师改了对错之后：重算 weakKps，重写家长话术和总结；
 * 「新变成错、还没有讲解」的题补一次讲解（失败用保底句），对应知识点没有举一反三的也补上（只补缺的，已有的不动）。
 * 知识点沿用 prev.items（input.items 里已有就用 input 的）。
 */
export async function refreshTexts(input: AnalyzeInput, prev: AnalyzeOutput, ctx: { signal: AbortSignal; names?: string[] }, depsIn?: AnalyzeDeps): Promise<Pick<AnalyzeOutput, 'weakKps' | 'parentMessage' | 'summary' | 'practice'> & { explains: Array<{ id: number; explain: string }> }> {
  const deps = depsIn ?? await realDeps()
  const old = new Map(prev.items.map(i => [i.id, i]))
  const items = input.items.map(it => { const p = old.get(it.id); if (!p) return it; const e = it.explain.trim() ? it.explain : p.explain; return it.kpMain ? { ...it, explain: e } : { ...it, kpMain: p.kpMain, kpSecondary: p.kpSecondary, qtype: p.qtype, explain: e } })
  const codes = [...new Set(items.flatMap(i => [i.kpMain, ...i.kpSecondary]).filter(Boolean))]
  const kpInfo = deps.kpInfo(codes)
  const wrong = items.filter(i => isWrongVerdict(i.verdict))
  const weakKps = buildWeakKps(items, kpInfo, deps.courseHits([...new Set(wrong.map(i => i.kpMain).filter(Boolean))], input.subject))
  if (!items.some(i => i.verdict === 'right' || isWrongVerdict(i.verdict))) return { weakKps, practice: prev.practice, explains: [], ...templateTexts(input.studentCode, items, weakKps) }

  // 补讲解 + 补练习
  const names = ctx.names ?? []
  const need = wrong.filter(i => !i.explain.trim()).slice(0, EXPLAIN_BATCH)
  const havePractice = new Set(prev.practice.map(p => p.kp))
  const needKps = weakKps.slice(0, PRACTICE_KP_MAX).filter(w => !havePractice.has(w.kp))
  const explains: Array<{ id: number; explain: string }> = []
  let practice = prev.practice
  if (need.length || needKps.length) {
    let out: z.infer<typeof ExplainOutSchema> | null = null
    if (need.length) {
      try {
        const msgs = build(deps, 'p8_grade_explain', input.subject, {
          ...tplVars(input), TOTALS: totalsText(items), GOOD_KPS: goodKps(items, kpInfo),
          WRONG_ITEMS: wrongLines(need, kpInfo, input.studentCode, names), PRACTICE_KPS: practiceKpLines(needKps),
          COURSES: coursesText(weakKps), PART_NOTE: '这次只给你几道刚被老师改成“错”的题写讲解，practice 照常给要出练习的知识点写（没有就写 []），parentMessage 和 summary 写空字符串 ""。'
        })
        out = await callJson(deps, 'grade-explain', msgs, ExplainOutSchema, { paperId: input.paperId, signal: ctx.signal })
      } catch (e) { if (ctx.signal.aborted) throw e }
    }
    const got = new Map<number, ExplainParts>()
    if (out) for (const e of out.explain) { const p = explainPartsOf(e); if (p && !got.has(e.id)) got.set(e.id, p) }
    const clean = (t: string, n: number): string => clipText(stripCodes(t, kpInfo), n)
    for (const i of need) explains.push({ id: i.id, explain: storeExplain(got.get(i.id) ?? fallbackParts(i), kpInfo) })
    if (out && needKps.length) {
      const extra = cleanPractice(out.practice, new Set(needKps.map(w => w.kp)), items.map(i => i.stem))
        .map(p => ({ ...p, questions: p.questions.map(q => ({ ...q, q: stripCodes(q.q, kpInfo), why: stripCodes(q.why, kpInfo) })) }))
      practice = [...prev.practice, ...extra]
    }
  }
  const t = await writeTexts(input, items, weakKps, kpInfo, deps, ctx)
  return { weakKps, practice, explains, ...t }
}

// ───────── 真实依赖（用到才加载：electron、数据库、提示词资源） ─────────

export async function realDeps(): Promise<AnalyzeDeps> {
  const [{ chat }, { loadConfig, recordUsage }, { getApiKey }, { parseModelOf }, { effectiveMaxTokens }, prompts, { loadTaxonomy }, { getDb }, hit, electron] = await Promise.all([
    import('../ai/client'), import('../ai/config'), import('../ai/secret'), import('../ai/types'), import('../ai/providers'),
    import('../ai/prompts'), import('../ai/taxonomy'), import('../db'), import('./course-hit'), import('electron')
  ])
  return {
    async call(kind, messages, o) {
      const cfg = loadConfig()
      const key = getApiKey()
      if (!key) throw new Error('尚未设置 API Key，请先到「设置 → AI 服务」配置')
      const model = parseModelOf(cfg)
      const lim = effectiveMaxTokens(cfg, model)
      const r = await chat({
        baseUrl: cfg.base_url, apiKey: key, model, messages, temperature: 0.3, maxTokens: lim.maxTokens, jsonMode: true, stream: true,
        timeoutMs: cfg.timeout_sec * 1000, signal: o.signal, fetchImpl: electron.net.fetch as unknown as typeof fetch,
        escalateOnLength: { ceiling: lim.ceiling }, maxTokensFallback: lim.fallback,
        onAttempt: a => recordUsage({ paperId: o.paperId, kind, model, usage: a.usage, ok: a.ok, errCode: a.error?.code })
      })
      return r.content
    },
    prompt: (id, part, subject) => prompts.promptText(id, part, subject),
    taxonomy: subject => loadTaxonomy(subject as any),
    kpInfo: codes => hit.loadKpInfo(getDb(), codes),
    courseHits: (codes, subject) => hit.courseHitsFor(getDb(), codes, subject)
  }
}
