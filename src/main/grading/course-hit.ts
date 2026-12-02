/**
 * 知识点 → 机构课程（只读 course_kp_map）。纯函数，传入数据库句柄，单测用内存库。
 * 规则：只取 active 的、机构课程（不含学校教材）的大纲；已确认的对应优先，没有已确认的才用建议的；被否决的不算；
 * 同一个知识点最多 3 课，按大纲 → 级别 → 课序排。没有导入过课程就是空 Map。
 */
import type { CourseHit, CourseMapRow, GradeItem } from '../../shared/grading.ts'

export const MAX_COURSES_PER_KP = 3

function lessonLabelOf(noLabel: string | null, seq: number): string {
  const no = (noLabel ?? '').trim()
  return !no || /^\d+$/.test(no) ? `第 ${no || seq} 课` : no
}

export function courseHitsFor(db: any, kpCodes: string[], subject: string): Map<string, CourseHit[]> {
  const out = new Map<string, CourseHit[]>()
  const codes = [...new Set(kpCodes.filter(Boolean))]
  if (!codes.length) return out
  const ph = codes.map(() => '?').join(',')
  let rows: any[] = []
  try {
    rows = db.prepare(`SELECT m.kp_code AS kp, m.state AS state, o.id AS oid, o.name AS oname, lv.name AS lname, ls.seq AS seq, ls.no_label AS no_label, ls.title AS title
      FROM course_kp_map m
      JOIN course_outlines o ON o.id = m.outline_id
      JOIN course_lessons ls ON ls.id = m.lesson_id
      JOIN course_levels lv ON lv.id = ls.level_id
      WHERE m.kp_code IN (${ph}) AND m.state <> 'rejected' AND o.active = 1 AND o.status = 'active' AND COALESCE(o.kind, 'course') = 'course' AND o.subject = ?
      ORDER BY o.created_at, o.rowid, lv.sort, lv.id, ls.seq, ls.id`).all(...codes, subject || 'english') as any[]
  } catch { return out }   // 没有课程表（老库）或表结构不同：当作没有课程
  const byKp = new Map<string, any[]>()
  for (const r of rows) { const a = byKp.get(r.kp) ?? []; a.push(r); byKp.set(r.kp, a) }
  for (const [kp, list] of byKp) {
    const confirmed = list.filter(r => r.state === 'confirmed')
    // rows 已经按 大纲 → 级别 → 课序 排好，取前 3 保持这个顺序
    const pick = (confirmed.length ? confirmed : list).slice(0, MAX_COURSES_PER_KP)
    out.set(kp, pick.map((r): CourseHit => ({ outlineId: r.oid, outlineName: r.oname, levelName: r.lname, lessonLabel: lessonLabelOf(r.no_label, r.seq), lessonTitle: (r.title ?? '').trim() })))
  }
  return out
}

/** 「机构课程名 · 级别 · 第几课 标题」一句话（话术、报告、界面共用） */
export function courseLine(c: CourseHit): string {
  return `${c.outlineName} · ${c.levelName} · ${c.lessonLabel}${c.lessonTitle ? ` ${c.lessonTitle}` : ''}`
}

/** 从 kps 表取名称和白话（plain 为空就留空） */
export function loadKpInfo(db: any, codes: string[]): Map<string, { name: string; plain: string }> {
  const m = new Map<string, { name: string; plain: string }>()
  if (!codes.length) return m
  try {
    for (const r of db.prepare(`SELECT code, name, plain FROM kps WHERE code IN (${codes.map(() => '?').join(',')})`).all(...codes) as any[]) m.set(r.code, { name: String(r.name ?? ''), plain: String(r.plain ?? '') })
  } catch { /* 没有 kps 表：名称留空 */ }
  return m
}

/** 课程对标：这张卷子考到的每个知识点（主、次都算出现）：出现几题、错几题、对应哪几课；错的排前面。没导入课程时 courses 为空数组 */
export function buildCourseMap(db: any, items: GradeItem[], subject: string, kpInfo?: Map<string, { name: string; plain: string }>): CourseMapRow[] {
  const stat = new Map<string, { total: number; wrong: number }>()
  for (const it of items) {
    if (it.verdict === 'unknown') continue
    const wrong = it.verdict === 'wrong' || it.verdict === 'half'
    for (const kp of new Set([it.kpMain, ...it.kpSecondary].filter(Boolean))) {
      const s = stat.get(kp) ?? { total: 0, wrong: 0 }
      s.total++
      if (wrong) s.wrong++
      stat.set(kp, s)
    }
  }
  const info = kpInfo ?? loadKpInfo(db, [...stat.keys()])
  const hits = courseHitsFor(db, [...stat.keys()], subject)
  return [...stat].map(([kp, s]): CourseMapRow => ({ kp, kpName: info.get(kp)?.name ?? '其他知识点', plain: info.get(kp)?.plain ?? '', total: s.total, wrong: s.wrong, courses: hits.get(kp) ?? [] }))
    .sort((a, b) => b.wrong - a.wrong || b.total - a.total || a.kp.localeCompare(b.kp))
}
