/**
 * 批改卷：读写 students / grade_papers / grade_items 三张表，并组装结果页要的 GradeResult。
 * 真名（students.name）只在这里读出来给界面显示；任何发给 AI 的内容都只用 students.code。
 */
import fs from 'node:fs'
import path from 'node:path'
import crypto from 'node:crypto'
import { getDb, getDataDir } from '../db'
import type { CourseHit, GradeItem, GradePaper, GradePaperStatus, GradeResult, Student, Verdict } from '../../shared/grading'
import { SMALL_PAGE_SIDE, inferRightAnswer, isValidYmd } from '../../shared/grading'
import { countItems, nameForDisplay, nextStudentCode } from './student-code'
import { buildCourseMap } from './course-hit'

void SMALL_PAGE_SIDE

export function gradingDir(paperId?: string): string {
  return paperId ? path.join(getDataDir(), 'grading', paperId) : path.join(getDataDir(), 'grading')
}

const today = (): string => {
  const d = new Date()
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

// ───────────────────────── 学员 ─────────────────────────

const studentOf = (r: any): Student => ({
  id: r.id, code: r.code, name: r.name, grade: r.grade ?? null, school: r.school, note: r.note,
  paperCount: Number(r.paper_count ?? 0), lastExamDate: r.last_exam ?? null, createdAt: r.created_at
})

const STUDENT_SQL = `SELECT s.*, (SELECT COUNT(*) FROM grade_papers p WHERE p.student_id = s.id) AS paper_count,
  (SELECT MAX(exam_date) FROM grade_papers p WHERE p.student_id = s.id) AS last_exam FROM students s`

export function listStudents(): Student[] {
  return (getDb().prepare(`${STUDENT_SQL} ORDER BY s.created_at DESC, s.code DESC`).all() as any[]).map(studentOf)
}

export function getStudent(id: string): Student | null {
  const r = getDb().prepare(`${STUDENT_SQL} WHERE s.id = ?`).get(id)
  return r ? studentOf(r) : null
}

export interface StudentInput { id?: string; code?: string; name?: string; grade?: number | null; school?: string; note?: string }

/** 新建（没有 id）或修改。代号留空自动生成，改代号时不能和别人重复。 */
export function saveStudent(s: StudentInput): Student {
  const db = getDb()
  const codes = (db.prepare('SELECT code FROM students').all() as any[]).map(r => r.code as string)
  if (!s.id) {
    const id = crypto.randomUUID()
    const wanted = (s.code ?? '').trim()
    if (wanted && codes.includes(wanted)) throw new Error('这个代号已经有人用了，请换一个')
    const code = wanted || nextStudentCode(codes)
    db.prepare('INSERT INTO students (id, code, name, grade, school, note) VALUES (?, ?, ?, ?, ?, ?)')
      .run(id, code, (s.name ?? '').trim(), s.grade ?? null, (s.school ?? '').trim(), (s.note ?? '').trim())
    return getStudent(id)!
  }
  const cur = getStudent(s.id)
  if (!cur) throw new Error('找不到这个学员')
  const code = (s.code ?? cur.code).trim() || cur.code
  if (code !== cur.code && codes.includes(code)) throw new Error('这个代号已经有人用了，请换一个')
  db.prepare('UPDATE students SET code = ?, name = ?, grade = ?, school = ?, note = ? WHERE id = ?')
    .run(code, (s.name ?? cur.name).trim(), s.grade === undefined ? cur.grade : s.grade, (s.school ?? cur.school).trim(), (s.note ?? cur.note).trim(), s.id)
  return getStudent(s.id)!
}

/** 删学员：连带卷子和中间图 */
export function removeStudent(id: string): void {
  const db = getDb()
  const ids = (db.prepare('SELECT id FROM grade_papers WHERE student_id = ?').all(id) as any[]).map(r => r.id as string)
  db.prepare('DELETE FROM students WHERE id = ?').run(id)
  for (const p of ids) rmPaperFiles(p)
}

// ───────────────────────── 卷子 ─────────────────────────

export function rmPaperFiles(paperId: string): void {
  try { fs.rmSync(gradingDir(paperId), { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }) } catch (e) { console.warn(`[grading] 清理文件失败: ${(e as Error).message}`) }
}

function paperOf(r: any, items?: Array<Pick<GradeItem, 'verdict' | 'source'>>): GradePaper {
  const its = items ?? (getDb().prepare('SELECT verdict, source FROM grade_items WHERE paper_id = ?').all(r.id) as any[])
  return {
    id: r.id, studentId: r.student_id, subject: r.subject, title: r.title, examDate: r.exam_date, grade: r.grade ?? null,
    semester: r.semester === '上' || r.semester === '下' ? r.semester : null,
    scoreWritten: r.score_written ?? null, fullScore: r.full_score ?? null, status: r.status as GradePaperStatus, statusText: r.status_text,
    photoCount: r.photo_count, photoSmall: !!r.photo_small, counts: countItems(its), createdAt: r.created_at, nameHint: r.name_hint ?? ''
  }
}

export function createPaper(o: { studentId: string; subject?: string; title?: string; examDate?: string; photoCount: number }): string {
  const st = getStudent(o.studentId)
  if (!st) throw new Error('找不到这个学员')
  if (o.examDate && !isValidYmd(o.examDate)) throw new Error('考试日期格式不对，应该是 2026-12-02 这样')
  const id = crypto.randomUUID()
  getDb().prepare(`INSERT INTO grade_papers (id, student_id, subject, title, exam_date, grade, status, status_text, photo_count) VALUES (?, ?, ?, ?, ?, ?, 'queued', '排队中', ?)`)
    .run(id, o.studentId, o.subject || 'english', (o.title ?? '').trim(), o.examDate || today(), st.grade, o.photoCount)
  return id
}

/** 处理时留下的一句话提示（pipeline 写的 notice.txt）；没有为 undefined */
function readNotice(paperId: string): string | undefined {
  try { return fs.readFileSync(path.join(gradingDir(paperId), 'notice.txt'), 'utf8').trim() || undefined } catch { return undefined }
}

export function getPaperRow(id: string): any | null {
  return getDb().prepare('SELECT * FROM grade_papers WHERE id = ?').get(id) ?? null
}

export function getPaper(id: string): GradePaper | null {
  const r = getPaperRow(id)
  return r ? paperOf(r) : null
}

export function listPapers(studentId?: string): GradePaper[] {
  const rows = (studentId
    ? getDb().prepare('SELECT * FROM grade_papers WHERE student_id = ? ORDER BY created_at DESC, id').all(studentId)
    : getDb().prepare('SELECT * FROM grade_papers ORDER BY created_at DESC, id').all()) as any[]
  // 一次取全部题的对错，避免每份卷子查一次
  const byPaper = new Map<string, Array<{ verdict: Verdict; source: GradeItem['source'] }>>()
  for (const r of getDb().prepare('SELECT paper_id, verdict, source FROM grade_items').all() as any[]) {
    const a = byPaper.get(r.paper_id) ?? []
    a.push({ verdict: r.verdict, source: r.source })
    byPaper.set(r.paper_id, a)
  }
  return rows.map(r => paperOf(r, byPaper.get(r.id) ?? []))
}

export function setPaperStatus(id: string, status: GradePaperStatus, text: string): void {
  getDb().prepare("UPDATE grade_papers SET status = ?, status_text = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(status, text, id)
}

export function updatePaperFields(id: string, patch: { title?: string; examDate?: string; grade?: number | null; semester?: '上' | '下' | null; scoreWritten?: string | null; fullScore?: number | null; photoSmall?: boolean; nameHint?: string }): void {
  const sets: string[] = [], vals: any[] = []
  const add = (col: string, v: unknown) => { sets.push(`${col} = ?`); vals.push(v) }
  if (patch.title !== undefined) add('title', patch.title.trim().slice(0, 80))
  if (patch.examDate !== undefined) {
    if (!isValidYmd(patch.examDate)) throw new Error('考试日期格式不对，应该是 2026-12-02 这样')
    add('exam_date', patch.examDate)
  }
  if (patch.grade !== undefined) add('grade', patch.grade)
  if (patch.semester !== undefined) add('semester', patch.semester)
  if (patch.scoreWritten !== undefined) add('score_written', patch.scoreWritten)
  if (patch.fullScore !== undefined) add('full_score', patch.fullScore)
  if (patch.photoSmall !== undefined) add('photo_small', patch.photoSmall ? 1 : 0)
  if (patch.nameHint !== undefined) add('name_hint', patch.nameHint)
  if (!sets.length) return
  getDb().prepare(`UPDATE grade_papers SET ${sets.join(', ')}, updated_at = datetime('now','localtime') WHERE id = ?`).run(...vals, id)
}

export function removePaper(id: string): void {
  getDb().prepare('DELETE FROM grade_papers WHERE id = ?').run(id)
  rmPaperFiles(id)
}

// ───────────────────────── 题 ─────────────────────────

const itemOf = (r: any): GradeItem => {
  let box: GradeItem['box'] = null
  try { const b = r.box_json ? JSON.parse(r.box_json) : null; if (Array.isArray(b) && b.length === 4) box = b as GradeItem['box'] } catch { /* 坏数据当没有位置 */ }
  let sec: string[] = []
  try { const s = JSON.parse(r.kp_secondary_json || '[]'); if (Array.isArray(s)) sec = s.map(String) } catch { /* 同上 */ }
  const it: GradeItem = {
    id: r.id, paperId: r.paper_id, photo: r.photo, page: r.page, sec: r.sec, no: r.no, stem: r.stem, isListening: !!r.is_listening,
    teacherMark: r.teacher_mark, teacherEvidence: r.teacher_evidence, studentAnswer: r.student_answer, aiAnswer: r.ai_answer, aiSure: !!r.ai_sure,
    verdict: r.verdict, source: r.source, reviewReason: r.review_reason ?? null, box, kpMain: r.kp_main, kpSecondary: sec, qtype: r.qtype,
    score: r.score ?? null, explain: r.explain, doubleRead: !!r.double_read
  }
  const ra = inferRightAnswer(it)
  if (ra) it.rightAnswer = ra
  return it
}

export function loadItems(paperId: string): GradeItem[] {
  return (getDb().prepare('SELECT * FROM grade_items WHERE paper_id = ? ORDER BY seq, id').all(paperId) as any[]).map(itemOf)
}

export function getItem(id: number): GradeItem | null {
  const r = getDb().prepare('SELECT * FROM grade_items WHERE id = ?').get(id)
  return r ? itemOf(r) : null
}

export type NewItem = Omit<GradeItem, 'id' | 'paperId'>

/** 整份卷子的题重写一遍（重读图时用） */
export function replaceItems(paperId: string, items: NewItem[]): void {
  const db = getDb()
  db.exec('BEGIN')
  try {
    db.prepare('DELETE FROM grade_items WHERE paper_id = ?').run(paperId)
    const ins = db.prepare(`INSERT INTO grade_items (paper_id, photo, page, seq, sec, no, stem, is_listening, teacher_mark, teacher_evidence, student_answer, ai_answer, ai_sure,
      verdict, source, review_reason, box_json, kp_main, kp_secondary_json, qtype, score, explain, double_read) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`)
    items.forEach((i, k) => ins.run(paperId, i.photo, i.page, k, i.sec, i.no, i.stem, i.isListening ? 1 : 0, i.teacherMark, i.teacherEvidence, i.studentAnswer, i.aiAnswer, i.aiSure ? 1 : 0,
      i.verdict, i.source, i.reviewReason, i.box ? JSON.stringify(i.box) : null, i.kpMain, JSON.stringify(i.kpSecondary), i.qtype, i.score, i.explain, i.doubleRead ? 1 : 0))
    db.exec('COMMIT')
  } catch (e) { db.exec('ROLLBACK'); throw e }
}

/** 分析结果写回每道题的知识点、题型、讲解 */
export function applyItemAnalysis(rows: Array<{ id: number; kpMain: string; kpSecondary: string[]; qtype: string; explain: string }>): void {
  const upd = getDb().prepare('UPDATE grade_items SET kp_main = ?, kp_secondary_json = ?, qtype = ?, explain = ? WHERE id = ?')
  for (const r of rows) upd.run(r.kpMain, JSON.stringify(r.kpSecondary ?? []), r.qtype, r.explain, r.id)
}

/** 只补讲解（老师把题改成错之后补写的） */
export function setItemExplains(rows: Array<{ id: number; explain: string }>): void {
  const upd = getDb().prepare('UPDATE grade_items SET explain = ? WHERE id = ?')
  for (const r of rows) upd.run(r.explain, r.id)
}

/** 老师点的结果：定下对错，来源记「老师」 */
export function setHumanVerdict(itemId: number, verdict: Verdict): void {
  getDb().prepare("UPDATE grade_items SET verdict = ?, source = 'human', review_reason = NULL WHERE id = ?").run(verdict, itemId)
}

// ───────────────────────── 分析结果 ─────────────────────────

export interface StoredAnalysis {
  weakKps: GradeResult['weakKps']
  practice: GradeResult['practice']
  /** 代号版（真名不落库） */
  parentMessage: string
  summary: string
  usage?: { calls: number; promptTokens: number; completionTokens: number }
}

export function loadAnalysis(paperId: string): StoredAnalysis | null {
  const r = getDb().prepare('SELECT analysis_json FROM grade_papers WHERE id = ?').get(paperId) as any
  if (!r?.analysis_json) return null
  try { return JSON.parse(r.analysis_json) } catch { return null }
}

export function saveAnalysis(paperId: string, a: StoredAnalysis): void {
  getDb().prepare("UPDATE grade_papers SET analysis_json = ?, updated_at = datetime('now','localtime') WHERE id = ?").run(JSON.stringify(a), paperId)
}

export function clearAnalysis(paperId: string): void {
  getDb().prepare("UPDATE grade_papers SET analysis_json = NULL, updated_at = datetime('now','localtime') WHERE id = ?").run(paperId)
}

/** 结果页一次取全。话术和总结里的代号在这里换成真名（只用于显示） */
export function getResult(paperId: string): GradeResult {
  const paper = getPaper(paperId)
  if (!paper) throw new Error('找不到这份卷子')
  const student = getStudent(paper.studentId)
  if (!student) throw new Error('找不到这个学员')
  const items = loadItems(paperId)
  const a = loadAnalysis(paperId)
  const swap = (t: string) => nameForDisplay(t, student.code, student.name)
  let courseMap: GradeResult['courseMap'] = []
  try { courseMap = buildCourseMap(getDb(), items, paper.subject) } catch (e) { console.warn(`[grading] 课程对标失败: ${(e as Error).message}`) }
  return { paper, student, items, weakKps: a?.weakKps ?? [], practice: a?.practice ?? [], parentMessage: swap(a?.parentMessage ?? ''), summary: swap(a?.summary ?? ''), courseMap, notice: readNotice(paperId) }
}

// ───────────────────────── 知识点状态 / 总览用的行 ─────────────────────────

export function kpRowsOfStudent(studentId: string): Array<{ paperId: string; examDate: string; kp: string; verdict: Verdict }> {
  return (getDb().prepare(`SELECT p.id AS paperId, p.exam_date AS examDate, i.kp_main AS kp, i.verdict AS verdict FROM grade_items i JOIN grade_papers p ON p.id = i.paper_id
    WHERE p.student_id = ? AND i.kp_main <> '' AND p.status IN ('review', 'done')`).all(studentId) as any[])
}

export function kpRowsAll(studentIds: string[] | undefined, from: string, to: string): Array<{ studentId: string; paperId: string; examDate: string; kp: string; verdict: Verdict }> {
  // 卷子数、学员数不能依赖题目有知识点：没标出知识点的题、一道题都没有的卷子也留一行（kp 为空，computeOverview 里只算卷子数、不算知识点）
  const rows = getDb().prepare(`SELECT p.student_id AS studentId, p.id AS paperId, p.exam_date AS examDate, COALESCE(i.kp_main, '') AS kp, COALESCE(i.verdict, 'unknown') AS verdict
    FROM grade_papers p LEFT JOIN grade_items i ON i.paper_id = p.id
    WHERE p.status IN ('review', 'done') AND p.exam_date >= ? AND p.exam_date <= ?`).all(from, to) as any[]
  const set = studentIds && studentIds.length ? new Set(studentIds) : null
  return set ? rows.filter(r => set.has(r.studentId)) : rows
}

export function kpInfoMap(): Map<string, { name: string; plain: string }> {
  const m = new Map<string, { name: string; plain: string }>()
  for (const r of getDb().prepare('SELECT code, name, plain FROM kps').all() as any[]) m.set(r.code, { name: r.name, plain: r.plain ?? '' })
  return m
}

export function studentName(id: string): string {
  return (getDb().prepare('SELECT name FROM students WHERE id = ?').get(id) as any)?.name ?? ''
}

/** 一个学员的课程对标显示用（占位导出类型，避免 C 的类型改动影响这里） */
export type { CourseHit }
