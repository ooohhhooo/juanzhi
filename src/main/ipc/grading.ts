/**
 * 1.7 批改卷分析的 IPC（设计稿第五节）。真名只在显示和导出到本机时出现，发给 AI 的内容只用学员代号。
 */
import { ipcMain, dialog } from 'electron'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { z } from 'zod'
import { getDb } from '../db'
import { notifyDataChanged } from '../events'
import { allowPath, isPathAllowed } from '../allowedPaths'
import { getMainWindow } from '../window'
import { isValidYmd } from '../../shared/grading'
import { SUBJECT_IDS, asSubject } from '../../shared/subject'
import type { CourseHit, GradeItem, GradeResult, GradeReviewResult, OverviewResult } from '../../shared/grading'
import {
  dismissMoved, getItem, getPaper, listMovedFrom, markSubjectFixed, getResult, getStudent, kpInfoMap, kpRowsAll, kpRowsOfStudent, listPapers, listStudents, removeStudent, saveStudent, setHumanVerdict, updatePaperFields
} from '../grading/store'
import { cancelGrading, isGradingActive, progressSnapshot, readPrefs, writePrefs, removeGradingPaper, retryGrading, uploadGradeBatch, uploadGradePaper, pendingRemovals } from '../grading/queue'
import { discardPasted, makePasteDir } from '../grading/paste-temp'
import { cropItem, finishStatus, pageFile, readNameHint, refreshPaperTexts } from '../grading/pipeline'
import { computeKpStates, computeOverview } from '../grading/kp-state'
import { courseHitsFor } from '../grading/course-hit'
import { exportParentDocx, exportParentPng, exportRenewalDocx } from '../grading/export'

const Id = z.string().min(1).max(64)
/** 学科：只认 SUBJECT_IDS；老调用没传就按英语 */
const Subject = z.enum(SUBJECT_IDS)
const Verdict = z.enum(['right', 'wrong', 'half', 'unknown'])
const Date10 = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine(isValidYmd, '日期不存在')

const StudentSchema = z.object({
  id: Id.optional(), code: z.string().max(30).optional(), name: z.string().max(40).optional(),
  grade: z.number().int().min(1).max(12).nullable().optional(), school: z.string().max(60).optional(), note: z.string().max(500).optional()
})
const UploadSchema = z.object({
  studentId: Id, photos: z.array(z.string().min(1).max(4096)).min(1).max(6),
  title: z.string().max(80).optional(), examDate: Date10.optional(), subject: Subject.optional()
})
const BatchSchema = z.object({
  groups: z.array(z.object({
    studentId: Id.optional(), newStudentName: z.string().max(40).optional(), photos: z.array(z.string().min(1).max(4096)).min(1).max(6),
    title: z.string().max(80).optional(), examDate: Date10.optional()
  })).min(1).max(100),
  subject: Subject.optional()
})
const ReviewSchema = z.array(z.object({ itemId: z.number().int().positive(), verdict: Verdict })).min(1).max(500)
const PatchSchema = z.object({
  title: z.string().max(80).optional(), examDate: Date10.optional(), grade: z.number().int().min(1).max(12).nullable().optional(),
  semester: z.enum(['上', '下']).nullable().optional(), scoreWritten: z.string().max(20).nullable().optional(), fullScore: z.number().min(0).max(1000).nullable().optional(), subject: Subject.optional()
})
const OverviewSchema = z.object({ studentIds: z.array(Id).max(500).optional(), from: Date10.optional(), to: Date10.optional(), subject: Subject.optional() })

const ymd = (d: Date): string => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const addDays = (s: string, n: number): string => { const d = new Date(`${s}T12:00:00`); d.setDate(d.getDate() + n); return ymd(d) }
const daysBetween = (a: string, b: string): number => Math.round((new Date(`${b}T12:00:00`).getTime() - new Date(`${a}T12:00:00`).getTime()) / 86_400_000)
const safeName = (s: string): string => s.replace(/[\\/:*?"<>|]/g, '_').slice(0, 40)

/** 学情总览：默认最近 90 天，和前 90 天比；取数时把「前一段」的行也带上，由 computeOverview 按范围长度分开算 */
export function buildOverview(req: { studentIds?: string[]; from?: string; to?: string; subject?: string }): OverviewResult {
  const subject = asSubject(req.subject)
  const to = req.to ?? ymd(new Date())
  const from = req.from ?? addDays(to, -90)
  if (from > to) throw new Error('开始日期不能晚于结束日期')
  const span = Math.max(1, daysBetween(from, to) + 1)
  const rows = kpRowsAll(req.studentIds, addDays(from, -span), to, subject)
  const db = getDb()
  // 知识点 → 机构课程：只按当前学科查
  const courses = (kps: string[]): Map<string, CourseHit[]> => {
    try { return courseHitsFor(db, kps, subject) } catch (e) { console.warn(`[grading] 总览对应课程失败: ${(e as Error).message}`); return new Map() }
  }
  return computeOverview(rows, kpInfoMap(), { from, to }, courses)
}

async function pickSave(title: string, defaultName: string, ext: 'docx' | 'png'): Promise<string | null> {
  const win = getMainWindow()
  const opts: Electron.SaveDialogOptions = { title, defaultPath: defaultName, filters: [{ name: ext === 'docx' ? 'Word 文档' : 'PNG 图片', extensions: [ext] }] }
  const r = win ? await dialog.showSaveDialog(win, opts) : await dialog.showSaveDialog(opts)
  if (r.canceled || !r.filePath) return null
  return r.filePath.toLowerCase().endsWith(`.${ext}`) ? r.filePath : `${r.filePath}.${ext}`
}

/** 每张卷子最近一次「看一眼」的收尾（后来的排在它后面） */
const reviewTails = new Map<string, Promise<unknown>>()

export function registerGradingIpc(): void {
  ipcMain.handle('grading:students', async (_e, rawSubject?: unknown) => listStudents(asSubject(rawSubject)))

  ipcMain.handle('grading:studentSave', async (_e, raw: unknown) => {
    const s = saveStudent(StudentSchema.parse(raw))
    notifyDataChanged('students')
    return s
  })

  ipcMain.handle('grading:studentRemove', async (_e, rawId: unknown) => {
    const id = Id.parse(rawId)
    for (const p of listPapers(id)) cancelGrading(p.id)
    removeStudent(id)
    notifyDataChanged('students', 'grading')
    return true
  })

  ipcMain.handle('grading:upload', async (_e, raw: unknown) => {
    const req = UploadSchema.parse(raw)
    const paperId = await uploadGradePaper(req)
    discardPasted(req.photos)   // 照片已复制进批改目录，粘贴来的临时文件不留
    return { paperId }
  })

  ipcMain.handle('grading:uploadBatch', async (_e, raw: unknown) => {
    const req = BatchSchema.parse(raw)
    const res = await uploadGradeBatch(req)
    // 整批有成功的就把这批里粘贴来的临时文件都清掉（失败的组老师会重新添加）
    discardPasted(req.groups.flatMap(g => g.photos))
    return res
  })

  /** 上传弹窗取消 / 关闭 / 移除一张粘贴来的图：只会删本进程自己建的 ewb-paste 临时目录，别的路径一律忽略 */
  ipcMain.handle('grading:discardPasted', async (_e, raw: unknown) => {
    const paths = z.array(z.string().min(1).max(4096)).max(200).parse(raw)
    return discardPasted(paths)
  })

  ipcMain.handle('grading:nameHint', async (_e, rawPath: unknown) => {
    const p = z.string().min(1).max(4096).parse(rawPath)
    if (!path.isAbsolute(p) || !isPathAllowed(p)) return { nameHint: '' }
    return { nameHint: await readNameHint(p) }
  })

  ipcMain.handle('grading:papers', async (_e, rawStudentId?: unknown, rawSubject?: unknown) => listPapers(rawStudentId == null ? undefined : Id.parse(rawStudentId), asSubject(rawSubject)))

  ipcMain.handle('grading:result', async (_e, rawId: unknown): Promise<GradeResult> => getResult(Id.parse(rawId)))

  /** 老师点完「看一眼」：定下对错，重算统计，只重写总结 / 话术 / 薄弱知识点，不重新读图 */
  ipcMain.handle('grading:review', async (_e, raw: unknown): Promise<GradeReviewResult> => {
    const reqs = ReviewSchema.parse(raw)
    // 同一张卷子的「看一眼」同时只跑一个，后来的排队：并发的 AI 重写会互相覆盖
    const keys = [...new Set(reqs.map(r => getItem(r.itemId)?.paperId ?? `item:${r.itemId}`))].sort()
    const prev = keys.map(k => reviewTails.get(k)).filter(Boolean) as Array<Promise<unknown>>
    let release!: () => void
    const mine = new Promise<void>(r => { release = r })
    for (const k of keys) reviewTails.set(k, mine)
    try {
      await Promise.all(prev.map(p => p.catch(() => undefined)))
      return await reviewNow(reqs)
    } finally {
      release()
      for (const k of keys) if (reviewTails.get(k) === mine) reviewTails.delete(k)
    }
  })

  const reviewNow = async (reqs: z.infer<typeof ReviewSchema>): Promise<GradeReviewResult> => {
    const paperIds = new Set<string>()
    for (const r of reqs) {
      const it = getItem(r.itemId)
      if (!it) throw new Error('有一道题找不到了，请刷新后再试')
      if (isGradingActive(it.paperId)) throw new Error('这份卷子还在处理中，处理完再看一眼')
      const p = getPaper(it.paperId)
      if (!p || (p.status !== 'review' && p.status !== 'done')) throw new Error('这份卷子还没处理完（或处理失败了），现在不能看一眼')
      paperIds.add(it.paperId)
    }
    for (const r of reqs) setHumanVerdict(r.itemId, r.verdict)
    notifyDataChanged('grading')
    let textsUpdated = true
    for (const pid of paperIds) {
      try { await refreshPaperTexts(pid, new AbortController().signal) } catch (e) {
        // 文字没重写成功不影响老师点的结果：对错已经保存，状态照常更新，界面提示「话术没来得及更新」
        textsUpdated = false
        console.warn(`[grading] 重写总结失败: ${(e as Error).message}`)
        finishStatus(pid)
      }
    }
    notifyDataChanged('grading')
    return { ...getResult([...paperIds][0]), textsUpdated }
  }

  ipcMain.handle('grading:paperUpdate', async (_e, rawId: unknown, rawPatch: unknown) => {
    const id = Id.parse(rawId)
    const cur = getPaper(id)
    if (!cur) throw new Error('找不到这份卷子')
    const patch = PatchSchema.parse(rawPatch)
    if (patch.subject && patch.subject !== cur.subject && isGradingActive(id)) throw new Error('这份卷子还在处理中，处理完再改学科')
    const subjectChanged = !!patch.subject && patch.subject !== cur.subject
    updatePaperFields(id, patch)
    if (subjectChanged) {
      markSubjectFixed(id)   // 老师亲自改的，之后重新识别不再自动改
      // 在主进程里一步做完：改学科后马上清掉上一科读出的题、知识点和讲解，按新学科整份重读（不留「新学科显示旧内容」的中间状态）
      retryGrading(id, { reread: true })
    }
    notifyDataChanged('grading')
    return getPaper(id)
  })

  ipcMain.handle('grading:paperRemove', async (_e, rawId: unknown) => {
    removeGradingPaper(Id.parse(rawId))
    return true
  })

  /** 删除：主进程记下、8 秒后才真删（界面里是可撤销的）；正在批的先停；退出应用前没到点的会立刻删 */
  ipcMain.handle('grading:removeLater', async (_e, rawId: unknown) => {
    const id = Id.parse(rawId)
    if (!getPaper(id)) return false
    pendingRemovals.schedule(id)
    return true
  })
  ipcMain.handle('grading:undoRemove', async (_e, rawId: unknown) => {
    const ok = pendingRemovals.undo(Id.parse(rawId))
    notifyDataChanged('grading')
    return ok
  })

  ipcMain.handle('grading:retry', async (_e, rawId: unknown, rawOpts?: unknown) => {
    const opts = z.object({ reread: z.boolean().optional() }).parse(rawOpts ?? {})
    retryGrading(Id.parse(rawId), opts)
    return true
  })

  ipcMain.handle('grading:kpStates', async (_e, rawId: unknown, rawSubject?: unknown) => {
    const id = Id.parse(rawId)
    if (!getStudent(id)) throw new Error('找不到这个学员')
    return computeKpStates(kpRowsOfStudent(id, asSubject(rawSubject)), kpInfoMap())
  })

  ipcMain.handle('grading:pageImage', async (_e, rawId: unknown, rawPhoto: unknown, rawPage: unknown) => {
    const id = Id.parse(rawId), photo = z.number().int().min(0).max(5).parse(rawPhoto), page = z.number().int().min(0).max(1).parse(rawPage)
    const f = pageFile(id, photo, page)
    if (!f) return null
    return `ewb://grading/${id}/page-${photo}-${page}.png`
  })

  ipcMain.handle('grading:crop', async (_e, rawId: unknown) => {
    const it = getItem(z.number().int().positive().parse(rawId))
    return it ? cropItem(it) : null
  })

  ipcMain.handle('grading:exportParent', async (_e, rawId: unknown, rawFormat: unknown) => {
    const id = Id.parse(rawId)
    const format = z.enum(['docx', 'png']).parse(rawFormat)
    const r = getResult(id)
    const who = safeName(r.student.name || r.student.code)
    const file = await pickSave('导出家长版', `${who}-家长版-${r.paper.examDate}.${format}`, format)
    if (!file) return { saved: false }
    if (format === 'docx') await exportParentDocx(r, file)
    else await exportParentPng(r, file)
    return { saved: true, path: file }
  })

  ipcMain.handle('grading:renewalReport', async (_e, rawId: unknown, rawSubject?: unknown) => {
    const id = Id.parse(rawId)
    const subject = asSubject(rawSubject)
    const student = getStudent(id)
    if (!student) throw new Error('找不到这个学员')
    const done = listPapers(id, subject).filter(p => p.status === 'done' || p.status === 'review').sort((a, b) => a.examDate.localeCompare(b.examDate))
    if (!done.length) throw new Error('这个学员在这一科还没有处理完的卷子')
    const file = await pickSave('导出续报报告', `${safeName(student.name || student.code)}-续报报告.docx`, 'docx')
    if (!file) return { saved: false }
    await exportRenewalDocx(student, done.map(p => getResult(p.id)), computeKpStates(kpRowsOfStudent(id, subject), kpInfoMap()), file)
    return { saved: true, path: file }
  })

  /** 在这个学科下传的、被自动放到别的学科的卷子（老师还没点掉提示的） */
  ipcMain.handle('grading:moved', async (_e, rawSubject?: unknown) => listMovedFrom(asSubject(rawSubject)))
  ipcMain.handle('grading:movedDismiss', async (_e, raw: unknown) => { dismissMoved(z.array(Id).max(500).parse(raw)); return true })

  /** 正在处理的卷子最近一条进度（界面刚打开时补上；只有题号和对错，不含姓名） */
  ipcMain.handle('grading:progress', async () => progressSnapshot())

  /** 批完提醒开关、上次的考试名和学员（存在 settings 表的 grading_prefs 里） */
  ipcMain.handle('grading:prefsGet', async () => readPrefs())
  ipcMain.handle('grading:prefsSet', async (_e, raw: unknown) => {
    const p = z.object({ notify: z.boolean().optional(), lastTitle: z.string().max(80).optional(), lastStudentId: z.string().max(64).optional() }).parse(raw)
    writePrefs(p)
    return true
  })

  /** 粘贴进来的截图（比如微信里复制的图）：存成临时文件、登记授权，当作一张照片。只认真的图片（看文件头），最大 40MB */
  ipcMain.handle('grading:pastedImage', async (_e, raw: unknown) => {
    const bytes = z.custom<Uint8Array>(v => v instanceof Uint8Array, '不是图片数据').parse(raw)
    if (bytes.byteLength < 16 || bytes.byteLength > 40 * 1024 * 1024) throw new Error('剪贴板里的图片太大或不是图片')
    const b = Buffer.from(bytes)
    const ext = b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) ? 'png'
      : b[0] === 0xff && b[1] === 0xd8 ? 'jpg'
      : b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' ? 'webp' : ''
    if (!ext) throw new Error('剪贴板里的不是 jpg、png、webp 图片')
    const dir = makePasteDir()
    const file = path.join(dir, `微信截图.${ext}`)
    fs.writeFileSync(file, b)
    allowPath(file)
    return { path: file, name: path.basename(file) }
  })

  ipcMain.handle('grading:overview', async (_e, raw?: unknown) => buildOverview(OverviewSchema.parse(raw ?? {})))
}
