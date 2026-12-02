/**
 * 批改卷：一份卷子的完整处理（需要 electron：读照片、本机文字识别、调用模型）。
 * 照片 → 解码转正 → 本机识别 → 遮个人信息 → 拆页 → 显出红笔 → 分栏切条 → 模型读题 → 合并去重 → 定对错 → AI 分析 → 存库。
 * 设计稿第三节。中间图存 <数据目录>/grading/<paperId>/，发给 AI 的图都已经遮掉了姓名班级学校。
 */
import fs from 'node:fs'
import fsp from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { net, nativeImage } from 'electron'
import { chat, AiError } from '../ai/client'
import { loadConfig, recordUsage, visionCreds } from '../ai/config'
import { friendlyAiError, RETRY_HINT } from '../ai/friendly'
import { promptText } from '../ai/prompts'
import { extractJson } from '../parse/schema'
import { fillTemplate } from '../parse/batch'
import { convertImageToPngMac, isOcrAvailable, ocrImage, OcrError } from '../pipeline/ocr'
import type { JobProgress } from '../types'
import type { GradeItem, GradeResult } from '../../shared/grading'
import {
  bindingStripRects, cropBgra, decideRotation, enhanceMarks, findSpreadSplit, linesInRect, outerMarginRects, paintRects, photoQuality, privacyRects, rotateBgra, rotateBox
} from './photo-prep'
import type { Bgra, Box, TextLine, Turns } from './photo-prep'
import { dropMasked, nameHintFrom, parseStripReply, planStrips, boxOf, isListeningItem, STRIPS_PER_CALL } from './strips'
import type { StripPlan } from './strips'
import { mergeItems } from './merge'
import type { RawItem } from './merge'
import { decideVerdict } from './verdict'
import { analyzePaper, refreshTexts } from './analyze'
import type { AnalyzeInput, AnalyzeOutput } from './analyze'
import {
  applyItemAnalysis, getPaperRow, getStudent, gradingDir, loadAnalysis, loadItems, replaceItems, saveAnalysis, setPaperStatus, updatePaperFields
} from './store'
import type { NewItem, StoredAnalysis } from './store'

export interface PipelineCtx {
  signal: AbortSignal
  onProgress: (p: JobProgress) => void
}

export class GradeCancelled extends Error {
  constructor() { super('已取消') }
}

/** 面向用户的失败：message 直接写进 status_text */
export class GradeError extends Error {}

const MAX_SIDE = 3200
const STRIP_MIN_SIDE = 1000
const STRIP_MAX_SIDE = 2000

const check = (ctx: PipelineCtx): void => { if (ctx.signal.aborted) throw new GradeCancelled() }

// ───────────────────────── 图像小工具 ─────────────────────────

async function loadBgra(file: string, workDir: string, idx: number): Promise<Bgra> {
  let src = file
  // macOS：用系统解码器转一遍，HEIC 能打开，照片自带的方向信息也会按上
  if (process.platform === 'darwin') {
    const out = path.join(workDir, `conv-${idx}.png`)
    try { await convertImageToPngMac(file, out); src = out } catch (e) {
      if (/\.heic$/i.test(file)) throw new GradeError('这张照片是 HEIC 格式，打不开；请换成 JPG 或 PNG 再传')
      console.warn(`[grading] 系统转换失败，直接读取：${(e as Error).message}`)
    }
  } else if (/\.heic$/i.test(file)) {
    throw new GradeError('这种 HEIC 照片在这台电脑上打不开，请先转成 JPG 或 PNG 再传')
  }
  let img = nativeImage.createFromPath(src)
  if (img.isEmpty()) throw new GradeError('有一张照片打不开，请检查文件是不是损坏了')
  const { width, height } = img.getSize()
  const long = Math.max(width, height)
  if (long > MAX_SIDE) {
    const k = MAX_SIDE / long
    img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' })
  }
  const s = img.getSize()
  return { w: s.width, h: s.height, data: new Uint8Array(img.toBitmap()) }
}

function toNative(img: Bgra): Electron.NativeImage {
  return nativeImage.createFromBitmap(Buffer.from(img.data.buffer, img.data.byteOffset, img.data.length), { width: img.w, height: img.h })
}

async function writePng(img: Bgra, file: string): Promise<void> {
  await fsp.writeFile(file, toNative(img).toPNG())
}

/** 发给模型的小图：太小的放大（细笔画不会糊成一团），太大的缩小 */
function stripDataUrl(img: Bgra): string {
  let n = toNative(img)
  const long = Math.max(img.w, img.h)
  const target = long < STRIP_MIN_SIDE ? STRIP_MIN_SIDE : long > STRIP_MAX_SIDE ? STRIP_MAX_SIDE : 0
  if (target) {
    const k = target / long
    n = n.resize({ width: Math.round(img.w * k), height: Math.round(img.h * k), quality: 'best' })
  }
  return `data:image/png;base64,${n.toPNG().toString('base64')}`
}

async function ocr(file: string): Promise<TextLine[]> {
  try {
    return (await ocrImage(file)).lines.map(l => ({ text: l.text, x: l.x, y: l.y, w: l.w, h: l.h, conf: l.conf }))
  } catch (e) {
    if (e instanceof OcrError) throw new GradeError(`本机文字识别没能用：${e.message}`)
    throw e
  }
}

// ───────────────────────── 预处理 ─────────────────────────

interface PreparedPage { photo: number; page: number; width: number; height: number; small: boolean; file: string; strips: Array<StripPlan & { photo: number; page: number; img: Bgra; dataUrl: string }> }
interface Prepared { pages: PreparedPage[]; nameHint: string }

/** 一张照片：转正 + 识别 + 遮挡。返回转正遮挡后的整图和页范围、识别行 */
async function straighten(file: string, workDir: string, idx: number, ctx: PipelineCtx): Promise<{ up: Bgra; masked: Bgra; lines: TextLine[]; masks: Box[]; split: number | null; hint: string }> {
  const img = await loadBgra(file, workDir, idx)
  const tmp = path.join(workDir, `tmp-${idx}.png`)
  await writePng(img, tmp)
  check(ctx)
  const l0 = await ocr(tmp)
  const rot = decideRotation(l0, img.w, img.h)
  const up = rotateBgra(img, rot.turns as Turns)
  await writePng(up, tmp)
  check(ctx)
  const l1 = await ocr(tmp)
  // 姓名栏旁的手写字：遮挡之前读，只在本机用来建议学员
  const hint = nameHintFrom(l1)
  // 装订线里竖着印的标签：转正后的图再转 90 / 270 各读一次，框换回来
  const extra: TextLine[] = []
  for (const t of [1, 3] as const) {
    await writePng(rotateBgra(up, t), tmp)
    check(ctx)
    extra.push(...(await ocr(tmp)).map(l => rotateBox(l, ((4 - t) % 4) as Turns)))
  }
  const all = [...l1, ...extra]
  const masks = [...privacyRects(all, up.w, up.h), ...bindingStripRects(all), ...outerMarginRects(l1)]
  const masked = paintRects(up, masks)
  const split = findSpreadSplit(l1, up.w, up.h)
  await fsp.rm(tmp, { force: true })
  return { up, masked, lines: l1, masks, split, hint }
}

async function preparePhotos(dir: string, files: string[], ctx: PipelineCtx, say: (p: number, m: string) => void): Promise<Prepared> {
  const pages: PreparedPage[] = []
  let nameHint = ''
  await fsp.mkdir(path.join(dir, 'strips'), { recursive: true })
  for (const [pi, file] of files.entries()) {
    check(ctx)
    say(Math.round(2 + (pi / files.length) * 16), `正在整理第 ${pi + 1}/${files.length} 张照片`)
    const s = await straighten(file, dir, pi, ctx)
    if (!nameHint) nameHint = s.hint
    const safeLines = dropMasked(s.lines, s.masks)
    const rects: Box[] = s.split == null ? [{ x: 0, y: 0, w: 1, h: 1 }] : [{ x: 0, y: 0, w: s.split + 0.01, h: 1 }, { x: s.split - 0.01, y: 0, w: 1 - s.split + 0.01, h: 1 }]
    for (const [k, r] of rects.entries()) {
      const pg = cropBgra(s.masked, r)
      const enh = enhanceMarks(pg).img
      const file2 = path.join(dir, `page-${pi}-${k}.png`)
      await writePng(enh, file2)
      const q = photoQuality(pg.w, pg.h)
      const plans = planStrips(linesInRect(safeLines, r), pg.w, pg.h)
      const strips: PreparedPage['strips'] = []
      for (const p of plans) {
        const c = cropBgra(enh, { x: p.colX[0], y: p.stripY[0], w: p.colX[1] - p.colX[0], h: p.stripY[1] - p.stripY[0] })
        const name = `strip-${pi}-${k}-${p.col}-${Math.round(p.stripY[0] * 100)}.png`
        await writePng(c, path.join(dir, 'strips', name))
        strips.push({ ...p, photo: pi, page: k, img: c, dataUrl: stripDataUrl(c) })
      }
      pages.push({ photo: pi, page: k, width: pg.w, height: pg.h, small: q.level === 'small', file: file2, strips })
    }
  }
  return { pages, nameHint }
}

// ───────────────────────── 读题 ─────────────────────────

async function readStrips(paperId: string, pages: PreparedPage[], ctx: PipelineCtx, say: (p: number, m: string) => void): Promise<{ raw: RawItem[]; calls: number; promptTokens: number; completionTokens: number }> {
  const cfg = loadConfig()
  const creds = visionCreds(cfg)
  const model = cfg.vision_model.trim()
  if (!model) throw new GradeError('还没有设置读图模型，请到「设置 → AI 服务」里填写')
  if (!creds.key) throw new GradeError('还没有设置 AI 密钥，请到「设置 → AI 服务」里填写')
  const system = promptText('p8_grade_strip', 'system')
  const userTpl = promptText('p8_grade_strip', 'user')

  const groups: Array<PreparedPage['strips']> = []
  for (const p of pages) for (let i = 0; i < p.strips.length; i += STRIPS_PER_CALL) groups.push(p.strips.slice(i, i + STRIPS_PER_CALL))
  if (!groups.length) throw new GradeError('照片里没有找到可以读的内容')

  const raw: RawItem[] = []
  const stat = { calls: 0, promptTokens: 0, completionTokens: 0 }
  let done = 0
  const readGroup = async (g: PreparedPage['strips']): Promise<void> => {
    check(ctx)
    const content: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [{ type: 'text', text: fillTemplate(userTpl, { COUNT: String(g.length) }) }]
    g.forEach((s, k) => {
      content.push({ type: 'text', text: `图${k + 1}${s.label ? '：' + s.label : ''}` })
      content.push({ type: 'image_url', image_url: { url: s.dataUrl } })
    })
    let lastErr = ''
    for (let round = 0; round < 2; round++) {
      check(ctx)
      try {
        const res = await chat({
          baseUrl: creds.baseUrl, apiKey: creds.key!, model,
          messages: [{ role: 'system', content: system }, { role: 'user', content }],
          temperature: 0, maxTokens: 32768, jsonMode: true, timeoutMs: 240_000, maxRetries: 2, signal: ctx.signal, fetchImpl: net.fetch as unknown as typeof fetch,
          onAttempt: a => { stat.calls++; stat.promptTokens += a.usage?.promptTokens ?? 0; stat.completionTokens += a.usage?.completionTokens ?? 0; recordUsage({ paperId, kind: 'grade-read', model, usage: a.usage, ok: a.ok, errCode: a.error?.code }) }
        })
        const parsed = extractJson(res.content)
        if (!parsed.ok) { lastErr = 'AI 回的内容格式不对'; continue }
        raw.push(...parseStripReply(parsed.value, g))
        done++
        say(Math.round(20 + (done / groups.length) * 55), `AI 正在读题：已读完 ${done}/${groups.length} 组`)
        return
      } catch (e) {
        if (ctx.signal.aborted) throw new GradeCancelled()
        if (e instanceof AiError) throw new GradeError(friendlyAiError(e).message)
        throw e
      }
    }
    throw new GradeError(`${lastErr}。${RETRY_HINT}`)
  }
  say(20, `AI 正在读题（共 ${groups.length} 组）`)
  const conc = Math.max(1, Math.min(8, cfg.concurrency))
  let next = 0
  let failure: unknown = null
  await Promise.all(Array.from({ length: Math.min(conc, groups.length) }, async () => {
    while (next < groups.length && !failure) {
      const g = groups[next++]
      try { await readGroup(g) } catch (e) { failure = failure ?? e }
    }
  }))
  if (failure) throw failure
  return { raw, ...stat }
}

// ───────────────────────── 合并、定对错 ─────────────────────────

/** 横条读出来的原始题 → 合并去重 → 定对错 → 可以存库的题（还没有知识点和讲解） */
export function buildItems(raw: RawItem[], smallPages: Set<string>): NewItem[] {
  const merged = mergeItems(raw)
  return merged.map(m => {
    const isListening = isListeningItem(m)
    const v = decideVerdict({
      teacherMark: m.teacher, studentAnswer: m.student, aiAnswer: m.aiAnswer, aiSure: m.aiSure, isListening,
      photoSmall: smallPages.has(`${m.photo}/${m.page}`), mergeConflict: m.conflict
    })
    return {
      photo: m.photo, page: m.page, seq: 0, sec: m.sec, no: m.no, stem: m.stem, isListening, teacherMark: m.teacher, teacherEvidence: m.teacherEvidence,
      studentAnswer: m.student, aiAnswer: m.aiAnswer, aiSure: m.aiSure, verdict: v.verdict, source: v.source, reviewReason: v.reviewReason,
      box: boxOf(m), kpMain: '', kpSecondary: [], qtype: '', score: null, explain: '', doubleRead: m.doubleRead
    } as NewItem
  })
}

// ───────────────────────── 整份卷子 ─────────────────────────

const photoFiles = (dir: string): string[] =>
  fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => /^src-\d+\./.test(f)).sort((a, b) => parseInt(a.slice(4)) - parseInt(b.slice(4))).map(f => path.join(dir, f)) : []

function namesOf(paperId: string): string[] {
  const row = getPaperRow(paperId)
  const st = row ? getStudent(row.student_id) : null
  return [st?.name ?? '', String(row?.name_hint ?? '')].map(s => s.trim()).filter(s => s.length >= 2)
}

function analyzeInputOf(paperId: string): AnalyzeInput {
  const row = getPaperRow(paperId)
  const st = getStudent(row.student_id)
  if (!st) throw new GradeError('找不到这个学员')
  // 只给学员代号，真名不进任何发给 AI 的内容
  return { paperId, subject: row.subject, grade: row.grade ?? null, studentCode: st.code, items: loadItems(paperId) }
}

export function finishStatus(paperId: string): void {
  const items = loadItems(paperId)
  const n = items.filter(i => i.source === 'pending').length
  if (n > 0) setPaperStatus(paperId, 'review', `有 ${n} 道题拿不准，请看一眼`)
  else setPaperStatus(paperId, 'done', '')
}

/**
 * 跑一份卷子。已经读出过题的（上次是分析那一步失败）直接从分析接着做，不重新读图、不再花读图的钱。
 * 成功后状态是 review（有要老师看的题）或 done；失败抛出，由队列写成 failed。
 */
export async function runGradePaper(paperId: string, ctx: PipelineCtx): Promise<void> {
  const row = getPaperRow(paperId)
  if (!row) throw new GradeError('找不到这份卷子')
  const dir = gradingDir(paperId)
  const say = (stage: 'prepare' | 'read' | 'analyze', progress: number, message: string) => ctx.onProgress({ paperId, stage: `grading:${stage}`, progress, message })
  let usage: StoredAnalysis['usage'] | undefined = loadAnalysis(paperId)?.usage

  if (loadItems(paperId).length === 0) {
    const files = photoFiles(dir)
    if (!files.length) throw new GradeError('找不到上传的照片，请删除这份卷子后重新上传')
    if (!isOcrAvailable()) throw new GradeError('这台电脑暂不支持本机文字识别，没法处理批改卷')
    setPaperStatus(paperId, 'preparing', '正在整理照片')
    say('prepare', 2, '正在整理照片')
    const prepared = await preparePhotos(dir, files, ctx, (p, m) => say('prepare', p, m))
    updatePaperFields(paperId, { photoSmall: prepared.pages.some(p => p.small), nameHint: prepared.nameHint })
    check(ctx)

    setPaperStatus(paperId, 'reading', 'AI 正在读题')
    const r = await readStrips(paperId, prepared.pages, ctx, (p, m) => say('read', p, m))
    check(ctx)
    const small = new Set(prepared.pages.filter(p => p.small).map(p => `${p.photo}/${p.page}`))
    const items = buildItems(r.raw, small)
    if (!items.length) throw new GradeError('没有从照片里读出题目，可能照片太模糊或不是卷子。换一张清楚的再试')
    replaceItems(paperId, items)
    usage = { calls: r.calls, promptTokens: r.promptTokens, completionTokens: r.completionTokens }
    say('read', 78, `读完了，共 ${items.length} 道题`)
  }

  check(ctx)
  setPaperStatus(paperId, 'analyzing', '正在分析错题')
  say('analyze', 80, '正在分析错题')
  const input = analyzeInputOf(paperId)
  // 卷面文字里可能混进孩子的名字（OCR 读到的手写）：把真名和卷头读到的名字交给分析模块兜底抹掉
  const out = await analyzePaper(input, { signal: ctx.signal, onProgress: m => say('analyze', 85, m), names: namesOf(paperId) })
  check(ctx)
  applyItemAnalysis(out.items)
  saveAnalysis(paperId, { weakKps: out.weakKps, practice: out.practice, parentMessage: out.parentMessage, summary: out.summary, usage })
  finishStatus(paperId)
  say('analyze', 100, '完成')
}

/** 实验台用：整份卷子跑到「定对错」为止，不写库、不做 AI 分析（要真实 AI 回归时看 items 和判定）。中间图放 outDir */
export async function runGradeDry(files: string[], outDir: string, ctx: PipelineCtx): Promise<{ items: NewItem[]; nameHint: string; pages: Array<{ photo: number; page: number; width: number; height: number; small: boolean }>; usage: { calls: number; promptTokens: number; completionTokens: number } }> {
  await fsp.mkdir(outDir, { recursive: true })
  const say = (p: number, m: string) => process.stdout.write(`[lab] ${p}% ${m}\n`)
  const prepared = await preparePhotos(outDir, files, ctx, say)
  const r = await readStrips('lab', prepared.pages, ctx, say)
  const small = new Set(prepared.pages.filter(p => p.small).map(p => `${p.photo}/${p.page}`))
  const items = buildItems(r.raw, small)
  return { items, nameHint: prepared.nameHint, pages: prepared.pages.map(p => ({ photo: p.photo, page: p.page, width: p.width, height: p.height, small: p.small })), usage: { calls: r.calls, promptTokens: r.promptTokens, completionTokens: r.completionTokens } }
}

/** 老师点完「看一眼」之后：只重写统计相关的文字（总结、话术、薄弱知识点），不重新读图 */
export async function refreshPaperTexts(paperId: string, signal: AbortSignal): Promise<void> {
  const prevStored = loadAnalysis(paperId)
  if (!prevStored) { finishStatus(paperId); return }
  const input = analyzeInputOf(paperId)
  const prev: AnalyzeOutput = {
    items: input.items.map(i => ({ id: i.id, kpMain: i.kpMain, kpSecondary: i.kpSecondary, qtype: i.qtype, explain: i.explain })),
    weakKps: prevStored.weakKps, practice: prevStored.practice, parentMessage: prevStored.parentMessage, summary: prevStored.summary
  }
  const t = await refreshTexts(input, prev, { signal, names: namesOf(paperId) })
  saveAnalysis(paperId, { ...prevStored, weakKps: t.weakKps, parentMessage: t.parentMessage, summary: t.summary })
  finishStatus(paperId)
}

// ───────────────────────── 结果页用的图 ─────────────────────────

/** 处理后页面图的文件（没有就是 null） */
export function pageFile(paperId: string, photo: number, page: number): string | null {
  const f = path.join(gradingDir(paperId), `page-${photo}-${page}.png`)
  return fs.existsSync(f) ? f : null
}

/** 一道题的小截图（data URL）。读不出位置的题截整页，缩到宽 900 以内 */
export function cropItem(item: GradeItem): string | null {
  const f = pageFile(item.paperId, item.photo, item.page)
  if (!f) return null
  const img = nativeImage.createFromPath(f)
  const { width, height } = img.getSize()
  if (!width || !height) return null
  let out = img
  if (item.box) {
    const [x0, y0, x1, y1] = item.box
    const x = Math.max(0, Math.floor(x0 * width)), y = Math.max(0, Math.floor(y0 * height))
    const w = Math.max(8, Math.min(width - x, Math.ceil((x1 - x0) * width))), h = Math.max(8, Math.min(height - y, Math.ceil((y1 - y0) * height)))
    out = img.crop({ x, y, width: w, height: h })
  }
  const s = out.getSize()
  if (s.width > 900) out = out.resize({ width: 900, quality: 'best' })
  return out.toDataURL()
}

/** 卷头姓名栏旁的名字（批量上传时给每张照片建议学员）。只在本机，不发 AI；读不出返回 '' */
export async function readNameHint(file: string): Promise<string> {
  if (!isOcrAvailable()) return ''
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'ewb-hint-'))
  try {
    const ctx: PipelineCtx = { signal: new AbortController().signal, onProgress: () => undefined }
    const img = await loadBgra(file, work, 0)
    const tmp = path.join(work, 't.png')
    await writePng(img, tmp)
    const l0 = await ocr(tmp)
    const rot = decideRotation(l0, img.w, img.h)
    const up = rotateBgra(img, rot.turns as Turns)
    await writePng(up, tmp)
    void ctx
    return nameHintFrom(await ocr(tmp))
  } catch {
    return ''
  } finally {
    await fsp.rm(work, { recursive: true, force: true }).catch(() => undefined)
  }
}

/** 结果页要的数据（给导出用时由 ipc 调） */
export type { GradeResult }
