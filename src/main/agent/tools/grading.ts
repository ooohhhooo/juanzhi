/**
 * 批改卷分析的助手工具（只读）：student_list、student_report。
 * 直接读 1.7 的 students / grade_papers / grade_items 表（迁移 v18）。只给学员代号，不返回真名（真名是本机的隐私，也不会进模型的上下文）。
 * 给「辅导老师」（tutor）和「教研」（research）两个角色，见 roles.ts：辅导老师日常就是跟进学员和家长沟通；教研要看真实学员的错题分布来改课件。运营和主讲老师不需要看个别学员。
 */
import { z } from 'zod'
import type { ToolDef } from '../types.ts'
import { sessionSubject } from '../store.ts'
import { computeKpStates } from '../../grading/kp-state.ts'
import { scrub } from '../../grading/analyze-core.ts'
import { itemTitle, rightAnswerOf } from '../../../shared/grading.ts'
import type { Verdict } from '../../../shared/grading.ts'

const oneLine = (s: unknown, n: number): string => {
  const t = String(s ?? '').replace(/\s+/g, ' ').trim()
  return t.length > n ? t.slice(0, n) + '…' : t
}
const NO_TABLE = '还没有学员数据（没有上传过批改过的卷子）。'
const STATE_LABEL = { weak: '还要加强', fixed: '已经改正', ok: '一直掌握' } as const

export const studentList: ToolDef = {
  name: 'student_list', label: '看有哪些学员', planSafe: true,
  level: 'read',
  description: '列出已经上传过批改卷的学员：学员代号、年级、卷子数、最近考试日期。只有代号，没有真名；要按代号查某个学员的详细情况用 student_report。',
  schema: z.object({ limit: z.number().int().min(1).max(100).default(50).describe('最多列几个，默认 50') }),
  run: (a, ctx) => {
    let rows: any[]
    try {
      rows = ctx.db.prepare(`SELECT s.code AS code, s.grade AS grade, COUNT(p.id) AS papers, MAX(p.exam_date) AS last_date
        FROM students s LEFT JOIN grade_papers p ON p.student_id = s.id AND p.subject = ?
        GROUP BY s.id HAVING COUNT(p.id) > 0 ORDER BY last_date DESC, s.code`).all(sessionSubject(ctx.db, ctx.sessionId)) as any[]
    } catch { return { text: NO_TABLE, count: 0 } }
    if (!rows.length) return { text: NO_TABLE, count: 0 }
    const lines = rows.slice(0, a.limit ?? 50).map((r, i) => `${i + 1}. ${r.code}｜${r.grade ? `${r.grade} 年级` : '年级未填'}｜${r.papers} 份卷子｜最近考试 ${r.last_date}`)
    return { text: `共 ${rows.length} 个学员${rows.length > lines.length ? `，只列前 ${lines.length} 个` : ''}\n${lines.join('\n')}`, count: lines.length }
  }
}

export const studentReport: ToolDef = {
  name: 'student_report', label: '看某个学员的情况', planSafe: true,
  level: 'read',
  description: '按学员代号查一个学员的情况：每个知识点的状态（还要加强 / 已经改正 / 一直掌握），以及最近几份卷子的错题（题干、孩子的答案、正确答案、知识点白话）。代号来自 student_list。',
  schema: z.object({
    code: z.string().min(1).max(40).describe('学员代号，如 学员A001'),
    papers: z.number().int().min(1).max(5).default(3).describe('看最近几份卷子的错题，默认 3')
  }),
  run: (a, ctx) => {
    const db = ctx.db
    const subject = sessionSubject(db, ctx.sessionId)
    let stu: any
    try { stu = db.prepare('SELECT id, code, name, grade FROM students WHERE code = ?').get(a.code) } catch { return { text: NO_TABLE, count: 0 } }
    if (!stu) return { text: `没有代号是「${a.code}」的学员。先用 student_list 看有哪些学员。`, count: 0 }
    const papers = db.prepare("SELECT id, exam_date, score_written, status, name_hint FROM grade_papers WHERE student_id = ? AND subject = ? AND status IN ('review', 'done') ORDER BY exam_date DESC, created_at DESC").all(stu.id, subject) as any[]
    if (!papers.length) return { text: `${stu.code} 还没有分析过的卷子。`, count: 0 }
    // 真名和卷头读到的名字都不能出现在给模型的内容里：统一换成代号
    const names = [String(stu.name ?? ''), ...papers.map(p => String(p.name_hint ?? ''))].map(x => x.trim()).filter(x => x.length >= 2)
    const clean = (t: unknown, n: number): string => scrub(oneLine(t, n), stu.code, names)
    const kpName = new Map<string, { name: string; plain: string }>()
    for (const r of db.prepare('SELECT code, name, plain FROM kps').all() as any[]) kpName.set(r.code, { name: String(r.name ?? ''), plain: String(r.plain ?? '') })
    const items = db.prepare(`SELECT i.paper_id AS paperId, p.exam_date AS examDate, i.kp_main AS kp, i.verdict AS verdict, i.sec AS sec, i.no AS no, i.stem AS stem, i.student_answer AS mine, i.ai_answer AS aiAnswer
      FROM grade_items i JOIN grade_papers p ON p.id = i.paper_id WHERE p.student_id = ? AND p.subject = ? AND p.status IN ('review', 'done') ORDER BY p.exam_date, i.id`).all(stu.id, subject) as any[]
    const states = computeKpStates(items.map(i => ({ paperId: i.paperId, examDate: i.examDate, kp: i.kp, verdict: i.verdict as Verdict })), kpName)
    const out: string[] = [`学员 ${stu.code}${stu.grade ? `（${stu.grade} 年级）` : ''}，共 ${papers.length} 份卷子，最近一份是 ${papers[0].exam_date}。`]
    for (const key of ['weak', 'fixed', 'ok'] as const) {
      const list = states.filter(s => s.state === key)
      if (!list.length) continue
      out.push(`\n【${STATE_LABEL[key]}】`)
      for (const s of list.slice(0, 15)) out.push(`- ${s.kpName}${s.plain ? `（${oneLine(s.plain, 40)}）` : ''}｜${s.history.map(h => `${h.examDate} 对 ${h.right} 错 ${h.wrong}`).join('；')}`)
    }
    for (const p of papers.slice(0, a.papers ?? 3)) {
      const wrong = items.filter(i => i.paperId === p.id && (i.verdict === 'wrong' || i.verdict === 'half'))
      out.push(`\n【${p.exam_date}的批改卷${p.score_written ? ` 卷面分数 ${clean(p.score_written, 10)}` : ''}】错题 ${wrong.length} 道${p.status === 'review' ? '（还有题老师没确认）' : ''}`)
      for (const i of wrong.slice(0, 20)) {
        const right = clean(rightAnswerOf({ verdict: i.verdict, studentAnswer: String(i.mine ?? ''), aiAnswer: String(i.aiAnswer ?? '') }), 40) || '（未知）'
        out.push(`- ${itemTitle(clean(i.sec, 10), clean(i.no, 10)) || '第 ? 题'}｜${clean(i.stem, 40)}｜孩子写：${clean(i.mine, 30) || '（看不清）'}｜正确：${right}｜${clean(kpName.get(i.kp)?.plain || kpName.get(i.kp)?.name, 40) || '知识点未标'}`)
      }
    }
    return { text: out.join('\n'), count: states.length }
  }
}

export const GRADING_TOOL_DEFS: ToolDef[] = [studentList, studentReport]
