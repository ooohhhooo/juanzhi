/**
 * 批改卷按学科取数的查询（纯 SQL，db 由调用方传入，不依赖 electron，单测直接加载）。
 * 学员（students）三科共用；卷子（grade_papers）带 subject 列。
 * 约定：subject 缺省 = 不按学科筛（全部学科）；界面和助手一律传当前学科。
 */
import { countItems } from './student-code.ts'
import type { GradeItem, GradePaper, GradePaperStatus, Student, Verdict } from '../../shared/grading.ts'

export const studentOf = (r: any): Student => ({
  id: r.id, code: r.code, name: r.name, grade: r.grade ?? null, school: r.school, note: r.note,
  paperCount: Number(r.paper_count ?? 0), allPaperCount: Number(r.all_paper_count ?? r.paper_count ?? 0), lastExamDate: r.last_exam ?? null, createdAt: r.created_at
})

/** paperCount / lastExamDate 只算 subject 这一科（不传 = 全部）；allPaperCount 永远是三科合计 */
export function studentSql(subject?: string): { sql: string; args: string[] } {
  const f = subject ? ' AND p.subject = ?' : ''
  return {
    sql: `SELECT s.*, (SELECT COUNT(*) FROM grade_papers p WHERE p.student_id = s.id${f}) AS paper_count,
  (SELECT COUNT(*) FROM grade_papers p WHERE p.student_id = s.id) AS all_paper_count,
  (SELECT MAX(exam_date) FROM grade_papers p WHERE p.student_id = s.id${f}) AS last_exam FROM students s`,
    args: subject ? [subject, subject] : []
  }
}

export function listStudentsQ(db: any, subject?: string): Student[] {
  const q = studentSql(subject)
  return (db.prepare(`${q.sql} ORDER BY s.created_at DESC, s.code DESC`).all(...q.args) as any[]).map(studentOf)
}

export function getStudentQ(db: any, id: string, subject?: string): Student | null {
  const q = studentSql(subject)
  const r = db.prepare(`${q.sql} WHERE s.id = ?`).get(...q.args, id)
  return r ? studentOf(r) : null
}

export function paperOfQ(db: any, r: any, items?: Array<Pick<GradeItem, 'verdict' | 'source'>>): GradePaper {
  const its = items ?? (db.prepare('SELECT verdict, source FROM grade_items WHERE paper_id = ?').all(r.id) as any[])
  return {
    id: r.id, studentId: r.student_id, subject: r.subject, title: r.title, examDate: r.exam_date, grade: r.grade ?? null,
    semester: r.semester === '上' || r.semester === '下' ? r.semester : null,
    scoreWritten: r.score_written ?? null, fullScore: r.full_score ?? null, status: r.status as GradePaperStatus, statusText: r.status_text,
    photoCount: r.photo_count, photoSmall: !!r.photo_small, counts: countItems(its), createdAt: r.created_at, nameHint: r.name_hint ?? ''
  }
}

export function listPapersQ(db: any, studentId?: string, subject?: string): GradePaper[] {
  const where: string[] = [], args: string[] = []
  if (studentId) { where.push('student_id = ?'); args.push(studentId) }
  if (subject) { where.push('subject = ?'); args.push(subject) }
  const rows = db.prepare(`SELECT * FROM grade_papers${where.length ? ` WHERE ${where.join(' AND ')}` : ''} ORDER BY created_at DESC, id`).all(...args) as any[]
  // 一次取全部题的对错，避免每份卷子查一次
  const byPaper = new Map<string, Array<{ verdict: Verdict; source: GradeItem['source'] }>>()
  for (const r of db.prepare('SELECT paper_id, verdict, source FROM grade_items').all() as any[]) {
    const a = byPaper.get(r.paper_id) ?? []
    a.push({ verdict: r.verdict, source: r.source })
    byPaper.set(r.paper_id, a)
  }
  return rows.map(r => paperOfQ(db, r, byPaper.get(r.id) ?? []))
}

export function kpRowsOfStudentQ(db: any, studentId: string, subject?: string): Array<{ paperId: string; examDate: string; kp: string; verdict: Verdict }> {
  return db.prepare(`SELECT p.id AS paperId, p.exam_date AS examDate, i.kp_main AS kp, i.verdict AS verdict FROM grade_items i JOIN grade_papers p ON p.id = i.paper_id
    WHERE p.student_id = ? AND i.kp_main <> '' AND p.status IN ('review', 'done')${subject ? ' AND p.subject = ?' : ''}`).all(...(subject ? [studentId, subject] : [studentId])) as any[]
}

export function kpRowsAllQ(db: any, studentIds: string[] | undefined, from: string, to: string, subject?: string): Array<{ studentId: string; paperId: string; examDate: string; kp: string; verdict: Verdict }> {
  // 卷子数、学员数不能依赖题目有知识点：没标出知识点的题、一道题都没有的卷子也留一行（kp 为空，computeOverview 里只算卷子数、不算知识点）
  const rows = db.prepare(`SELECT p.student_id AS studentId, p.id AS paperId, p.exam_date AS examDate, COALESCE(i.kp_main, '') AS kp, COALESCE(i.verdict, 'unknown') AS verdict
    FROM grade_papers p LEFT JOIN grade_items i ON i.paper_id = p.id
    WHERE p.status IN ('review', 'done') AND p.exam_date >= ? AND p.exam_date <= ?${subject ? ' AND p.subject = ?' : ''}`).all(...(subject ? [from, to, subject] : [from, to])) as any[]
  const set = studentIds && studentIds.length ? new Set(studentIds) : null
  return set ? rows.filter(r => set.has(r.studentId)) : rows
}
