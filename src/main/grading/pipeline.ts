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
import { effectiveMaxTokens } from '../ai/providers'
import { friendlyAiError, RETRY_HINT } from '../ai/friendly'
import { promptText } from '../ai/prompts'
import { extractJson } from '../parse/schema'
import { fillTemplate } from '../parse/batch'
import { convertImageToPngMac, isOcrAvailable, ocrImage, OcrError } from '../pipeline/ocr'
import type { JobProgress } from '../types'
import type { GradeItem, GradeResult } from '../../shared/grading'
import { rightAnswerOf } from '../../shared/grading'

/** 进度事件里带的答案片段：只截一小段，空的不带 */
const clip = (s: unknown): string | undefined => { const t = String(s ?? '').trim().slice(0, 40); return t || undefined }
import {
  bindingStripRects, cropBgra, decideRotation, enhanceMarks, findSpreadSplit, linesInRect, outerMarginRects, paintRects, photoQuality, privacyRects, rotateBgra, rotateBox
} from './photo-prep'
import type { Bgra, Box, TextLine, Turns } from './photo-prep'
import { dropMasked, nameHintFrom, parseStripMeta, parseStripReply, planStrips, layoutBoxes, isListeningItem, readConcurrency, topFallbackMask, FALLBACK_NOTICE, STRIPS_PER_CALL, STRIP_STEP } from './strips'
import type { StripPlan } from './strips'
import { mergeItems } from './merge'
import type { RawItem } from './merge'
import { decideVerdict } from './verdict'
import { ocrTextOf, pickPaperSubject } from './subject-detect'
import { notifyDataChanged } from '../events'
import { asSubject } from '../../shared/subject'
import { isSubjectFixed, markMoved } from './store'
import { analyzePaper, refreshTexts } from './analyze'
import type { AnalyzeInput, AnalyzeOutput } from './analyze'
import {
  applyItemAnalysis, setItemExplains, getPaperRow, getStudent, gradingDir, loadAnalysis, loadItems, replaceItems, saveAnalysis, setPaperStatus, updatePaperFields
} from './store'
import type { NewItem, StoredAnalysis } from './store'
import { kindOfItem } from '../../shared/grading-ui'
import type { GradeProgressInfo } from '../../shared/grading-ui'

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
  // 转换出来的整图没有遮挡姓名，读进内存后立刻删掉，不在磁盘上留
  if (src !== file) await fsp.rm(src, { force: true }).catch(() => undefined)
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
interface Prepared { pages: PreparedPage[]; nameHint: string; /** 本机识别出的卷面文字（只在本机用来认学科，不发给 AI） */ ocrText: string; /** 有照片没认出姓名栏、按惯例遮了最上面一条 */ maskFallback: boolean }

/** 一张照片：转正 + 识别 + 遮挡。返回转正遮挡后的整图和页范围、识别行 */
async function straighten(file: string, workDir: string, idx: number, ctx: PipelineCtx): Promise<{ up: Bgra; masked: Bgra; lines: TextLine[]; masks: Box[]; split: number | null; hint: string; fallback: boolean }> {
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
  const split = findSpreadSplit(l1, up.w, up.h)
  // 兜底：标签字 / 装订线 / 页边三种都没认出姓名栏，卷头（含手写名字）会整条发出去。这时把第一页（左页）最上面一条涂掉
  const fallback = masks.length === 0
  if (fallback) masks.push(...topFallbackMask(split))
  const masked = paintRects(up, masks)
  await fsp.rm(tmp, { force: true })
  return { up, masked, lines: l1, masks, split, hint, fallback }
}

async function preparePhotos(dir: string, files: string[], ctx: PipelineCtx, say: (p: number, m: string) => void): Promise<Prepared> {
  const pages: PreparedPage[] = []
  let nameHint = ''
  let maskFallback = false
  const texts: string[] = []
  await fsp.mkdir(path.join(dir, 'strips'), { recursive: true })
  for (const [pi, file] of files.entries()) {
    check(ctx)
    say(Math.round(2 + (pi / files.length) * 16), `正在整理第 ${pi + 1}/${files.length} 张照片`)
    const s = await straighten(file, dir, pi, ctx)
    if (!nameHint) nameHint = s.hint
    if (s.fallback) maskFallback = true
    texts.push(ocrTextOf(s.lines))
    const safeLines = dropMasked(s.lines, s.masks)
    const rects: Box[] = s.split == null ? [{ x: 0, y: 0, w: 1, h: 1 }] : [{ x: 0, y: 0, w: s.split + 0.01, h: 1 }, { x: s.split - 0.01, y: 0, w: 1 - s.split + 0.01, h: 1 }]
    for (const [k, r] of rects.entries()) {
      const pg = cropBgra(s.masked, r)
      const enh = enhanceMarks(pg).img
      const file2 = path.join(dir, `page-${pi}-${k}.png`)
      await writePng(enh, file2)
      const q = photoQuality(pg.w, pg.h)
      const pageLines = linesInRect(safeLines, r)
      // 小图：再切一套错开半格的横条，每道题读两次（两次红笔一致才自动定）
      const plans = q.level === 'small' ? [...planStrips(pageLines, pg.w, pg.h), ...planStrips(pageLines, pg.w, pg.h, STRIP_STEP / 2, true)] : planStrips(pageLines, pg.w, pg.h)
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
  return { pages, nameHint, maskFallback, ocrText: texts.join('\n') }
}

// ───────────────────────── 读题 ─────────────────────────

/** 一组读完的原始结果，落盘到 reads/<组号>.json；sig 是这一组横条的位置签名，重新整理照片后位置对不上就不用 */
interface GroupRead { sig: string; raw: RawItem[]; score: string | null; full: number | null; usage?: { calls: number; promptTokens: number; completionTokens: number } }

const groupSig = (g: PreparedPage['strips']): string => g.map(s => `${s.photo}.${s.page}.${s.col}.${s.stripY.map(v => v.toFixed(3)).join('-')}`).join('|')
const readsDir = (paperId: string): string => path.join(gradingDir(paperId), 'reads')

function loadGroupRead(paperId: string, k: number, sig: string): GroupRead | null {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(readsDir(paperId), `${k}.json`), 'utf8')) as GroupRead
    return j && j.sig === sig && Array.isArray(j.raw) ? j : null
  } catch { return null }
}

function saveGroupRead(paperId: string, k: number, g: GroupRead): void {
  try {
    fs.mkdirSync(readsDir(paperId), { recursive: true })
    fs.writeFileSync(path.join(readsDir(paperId), `${k}.json`), JSON.stringify(g))
  } catch (e) { console.warn(`[grading] 保存读图结果失败: ${(e as Error).message}`) }
}

async function readStrips(paperId: string, subject: string, pages: PreparedPage[], ctx: PipelineCtx, say: (p: number, m: string) => void, onPartial?: (raw: RawItem[], done: number, total: number) => void): Promise<{ raw: RawItem[]; calls: number; promptTokens: number; completionTokens: number; score: string | null; fullScore: number | null }> {
  const cfg = loadConfig()
  const creds = visionCreds(cfg)
  const model = cfg.vision_model.trim()
  if (!model) throw new GradeError('还没有设置读图模型，请到「设置 → AI 服务」里填写')
  if (!creds.key) throw new GradeError('还没有设置 AI 密钥，请到「设置 → AI 服务」里填写')
  const system = promptText('p8_grade_strip', 'system', subject)
  const userTpl = promptText('p8_grade_strip', 'user', subject)
  const lim = effectiveMaxTokens(cfg, model)

  const groups: Array<PreparedPage['strips']> = []
  for (const p of pages) for (let i = 0; i < p.strips.length; i += STRIPS_PER_CALL) groups.push(p.strips.slice(i, i + STRIPS_PER_CALL))
  if (!groups.length) throw new GradeError('照片里没有找到可以读的内容')

  const reads: Array<GroupRead | null> = groups.map(() => null)
  const stat = { calls: 0, promptTokens: 0, completionTokens: 0 }
  let done = 0
  // 上次已经读成功的组直接用（重试时只补失败的组）
  if (paperId !== 'lab') groups.forEach((g, k) => {
    const c = loadGroupRead(paperId, k, groupSig(g))
    if (c) { reads[k] = c; done++; stat.calls += c.usage?.calls ?? 0; stat.promptTokens += c.usage?.promptTokens ?? 0; stat.completionTokens += c.usage?.completionTokens ?? 0 }
  })
  /** 把已读完的组合并一遍，告诉界面「读到第几题了、哪几题错了」（只有题号和对错，不含任何姓名）。出错不影响读图 */
  const emitPartial = (): void => {
    if (!onPartial) return
    try { onPartial(reads.filter((r): r is GroupRead => !!r).flatMap(r => r.raw), done, groups.length) } catch { /* 进度是锦上添花 */ }
  }
  const readGroup = async (k: number): Promise<void> => {
    const g = groups[k]
    check(ctx)
    const content: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [{ type: 'text', text: fillTemplate(userTpl, { COUNT: String(g.length) }) }]
    g.forEach((s, i) => {
      content.push({ type: 'text', text: `图${i + 1}${s.label ? '：' + s.label : ''}` })
      content.push({ type: 'image_url', image_url: { url: s.dataUrl } })
    })
    let lastErr = ''
    for (let round = 0; round < 2; round++) {
      check(ctx)
      try {
        const mine = { calls: 0, promptTokens: 0, completionTokens: 0 }
        const res = await chat({
          baseUrl: creds.baseUrl, apiKey: creds.key!, model,
          messages: [{ role: 'system', content: system }, { role: 'user', content }],
          temperature: 0, maxTokens: lim.maxTokens, escalateOnLength: { ceiling: lim.ceiling }, maxTokensFallback: lim.fallback,
          jsonMode: true, timeoutMs: 240_000, maxRetries: 2, signal: ctx.signal, fetchImpl: net.fetch as unknown as typeof fetch,
          onAttempt: a => {
            stat.calls++; stat.promptTokens += a.usage?.promptTokens ?? 0; stat.completionTokens += a.usage?.completionTokens ?? 0
            mine.calls++; mine.promptTokens += a.usage?.promptTokens ?? 0; mine.completionTokens += a.usage?.completionTokens ?? 0
            recordUsage({ paperId, kind: 'grade-read', model, usage: a.usage, ok: a.ok, errCode: a.error?.code })
          }
        })
        const parsed = extractJson(res.content)
        if (!parsed.ok) { lastErr = 'AI 回的内容格式不对'; continue }
        const meta = parseStripMeta(parsed.value)
        const r: GroupRead = { sig: groupSig(g), raw: parseStripReply(parsed.value, g), score: meta.score, full: meta.full, usage: mine }
        reads[k] = r
        if (paperId !== 'lab') saveGroupRead(paperId, k, r)
        done++
        emitPartial()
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
  emitPartial()
  say(20, done ? `AI 正在读题（共 ${groups.length} 组，上次已读完 ${done} 组）` : `AI 正在读题（共 ${groups.length} 组）`)
  const todo = groups.map((_, k) => k).filter(k => !reads[k])
  const conc = readConcurrency(cfg.concurrency)
  let next = 0
  let failure: unknown = null
  await Promise.all(Array.from({ length: Math.min(conc, todo.length) }, async () => {
    while (next < todo.length && !failure) {
      const k = todo[next++]
      try { await readGroup(k) } catch (e) { failure = failure ?? e }
    }
  }))
  if (failure) throw failure
  const all = reads as GroupRead[]
  // 卷面分数：按组的先后顺序取第一个读到的
  const score = all.map(r => r.score).find(v => v) ?? null
  const fullScore = all.map(r => r.full).find(v => v != null) ?? null
  return { raw: all.flatMap(r => r.raw), ...stat, score, fullScore }
}

// ───────────────────────── 合并、定对错 ─────────────────────────

/** 横条读出来的原始题 → 合并去重 → 定对错 → 可以存库的题（还没有知识点和讲解） */
export function buildItems(raw: RawItem[], smallPages: Set<string>, subject?: string): NewItem[] {
  const merged = mergeItems(raw, subject)
  const boxes = layoutBoxes(merged)
  return merged.map((m, k) => {
    const isListening = isListeningItem(m, subject)
    const v = decideVerdict({
      teacherMark: m.teacher, studentAnswer: m.student, aiAnswer: m.aiAnswer, aiSure: m.aiSure, isListening, subject,
      photoSmall: smallPages.has(`${m.photo}/${m.page}`), mergeConflict: m.conflict, doubleRead: m.doubleRead
    })
    return {
      photo: m.photo, page: m.page, seq: 0, sec: m.sec, no: m.no, stem: m.stem, isListening, teacherMark: m.teacher, teacherEvidence: m.teacherEvidence,
      studentAnswer: m.student, aiAnswer: m.aiAnswer, aiSure: m.aiSure, verdict: v.verdict, source: v.source, reviewReason: v.reviewReason,
      box: boxes[k], kpMain: '', kpSecondary: [], qtype: '', score: null, explain: '', doubleRead: m.doubleRead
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

const noticeFile = (paperId: string): string => path.join(gradingDir(paperId), 'notice.txt')
function writeNotice(paperId: string, text: string): void {
  try { if (text) fs.writeFileSync(noticeFile(paperId), text); else fs.rmSync(noticeFile(paperId), { force: true }) } catch { /* 提示写不进去不影响分析 */ }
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
  // 真实进度：步骤、用时、读到的题（只有题号和对错）。没有逐题信息的步骤只带步骤
  const startedAt = Date.now()
  const g: GradeProgressInfo = { step: 1, startedAt, stepSeconds: [] }
  let stepT0 = startedAt
  const toStep = (n: 1 | 2 | 3 | 4): void => {
    if (n <= g.step && g.stepSeconds.length >= n - 1) return
    while (g.stepSeconds.length < n - 1) { g.stepSeconds.push(Math.max(0, Math.round((Date.now() - stepT0) / 1000))); stepT0 = Date.now() }
    g.step = n
  }
  const say = (stage: 'prepare' | 'read' | 'analyze', progress: number, message: string) => {
    if (stage === 'analyze') toStep(/写/.test(message) ? 4 : 3)
    else toStep(stage === 'read' ? 2 : 1)
    ctx.onProgress({ paperId, stage: `grading:${stage}`, progress, message, grade: { ...g, stepSeconds: [...g.stepSeconds] } })
  }
  let usage: StoredAnalysis['usage'] | undefined = loadAnalysis(paperId)?.usage

  if (loadItems(paperId).length === 0) {
    const files = photoFiles(dir)
    if (!files.length) throw new GradeError('找不到上传的照片，请删除这份卷子后重新上传')
    if (!isOcrAvailable()) throw new GradeError('这台电脑暂不支持本机文字识别，没法处理批改卷')
    setPaperStatus(paperId, 'preparing', '正在整理照片')
    say('prepare', 2, '正在整理照片')
    const prepared = await preparePhotos(dir, files, ctx, (p, m) => say('prepare', p, m))
    updatePaperFields(paperId, { photoSmall: prepared.pages.some(p => p.small), nameHint: prepared.nameHint })
    // 认学科：读图提示词要按学科选，所以放在本机识别之后、读图之前。老师手动改过学科的不再自动改
    let subject = asSubject(row.subject)
    let moveNote = ''
    if (!isSubjectFixed(paperId)) {
      const pick = pickPaperSubject(prepared.ocrText, String(row.title ?? ''), subject)
      if (pick.changed) {
        markMoved(paperId, subject, pick.subject)
        updatePaperFields(paperId, { subject: pick.subject })
        subject = pick.subject
        moveNote = pick.notice
        notifyDataChanged('grading')
      }
    }
    writeNotice(paperId, [moveNote, prepared.maskFallback ? FALLBACK_NOTICE : ''].filter(Boolean).join('。'))
    check(ctx)

    setPaperStatus(paperId, 'reading', 'AI 正在读题')
    const small = new Set(prepared.pages.filter(p => p.small).map(p => `${p.photo}/${p.page}`))
    const r = await readStrips(paperId, subject, prepared.pages, ctx, (p, m) => say('read', p, m), (raw, done, total) => {
      const part = buildItems(raw, small, subject)
      g.readDone = done; g.readTotal = total
      g.marks = part.map(i => ({ no: i.no, photo: i.photo, page: i.page, box: i.box, v: kindOfItem(i), sec: i.sec || undefined, ...(kindOfItem(i) === 'wrong' ? { kid: clip(i.studentAnswer), right: clip(rightAnswerOf(i)) } : {}) }))
      g.seen = g.marks.length; g.wrong = g.marks.filter(m => m.v === 'wrong').length
    })
    check(ctx)
    const items = buildItems(r.raw, small, subject)
    if (!items.length) throw new GradeError('没有从照片里读出题目，可能照片太模糊或不是卷子。换一张清楚的再试')
    replaceItems(paperId, items)
    // 卷面分数：读到了就存（读不到不动，老师可以手填）
    if (r.score || r.fullScore != null) updatePaperFields(paperId, { ...(r.score ? { scoreWritten: r.score } : {}), ...(r.fullScore != null ? { fullScore: r.fullScore } : {}) })
    // 读完题后：小图和中间文件都不再需要
    await fsp.rm(path.join(dir, 'strips'), { recursive: true, force: true }).catch(() => undefined)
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
  const r = await readStrips('lab', 'english', prepared.pages, ctx, say)
  const small = new Set(prepared.pages.filter(p => p.small).map(p => `${p.photo}/${p.page}`))
  const items = buildItems(r.raw, small)
  return { items, nameHint: prepared.nameHint, pages: prepared.pages.map(p => ({ photo: p.photo, page: p.page, width: p.width, height: p.height, small: p.small })), usage: { calls: r.calls, promptTokens: r.promptTokens, completionTokens: r.completionTokens } }
}

/**
 * 老师点完「看一眼」之后：重写统计相关的文字（总结、话术、薄弱知识点），新变成错的题补讲解和练习，不重新读图。
 * 失败抛出，调用方负责更新状态、告诉界面「话术没来得及更新」。
 */
export async function refreshPaperTexts(paperId: string, signal: AbortSignal): Promise<void> {
  const prevStored = loadAnalysis(paperId)
  if (!prevStored) { finishStatus(paperId); return }
  const input = analyzeInputOf(paperId)
  const prev: AnalyzeOutput = {
    items: input.items.map(i => ({ id: i.id, kpMain: i.kpMain, kpSecondary: i.kpSecondary, qtype: i.qtype, explain: i.explain })),
    weakKps: prevStored.weakKps, practice: prevStored.practice, parentMessage: prevStored.parentMessage, summary: prevStored.summary
  }
  const t = await refreshTexts(input, prev, { signal, names: namesOf(paperId) })
  if (t.explains.length) setItemExplains(t.explains)
  saveAnalysis(paperId, { ...prevStored, weakKps: t.weakKps, practice: t.practice, parentMessage: t.parentMessage, summary: t.summary })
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
