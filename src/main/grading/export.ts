/**
 * 批改卷的导出：家长版 Word / 长图、续报报告 Word。
 * 传进来的 GradeResult / Student 已经是真名版，文件里写真名。家长话术不放进文档（话术是微信里发的）。
 * Word 沿用报告导出的 buildDocx（markdown → docx）；长图沿用卡片出图的隐藏窗口（需要 electron，单测里注入假的渲染函数）。
 * 错题截图：先不放（截图要读处理后的页面图和位置，这一步放在 B 接界面时再加；文档里每题给了题号、学生答案和正确答案，老师对着卷子也能找到）。
 */
import fs from 'node:fs'
import path from 'node:path'
import JSZip from 'jszip'
import type { CourseHit, CourseMapRow, GradeItem, GradeResult, Student, StudentKpState } from '../../shared/grading.ts'
import { itemTitle, parseExplain } from '../../shared/grading.ts'
import { buildDocx } from '../report/docx.ts'
import { courseLine } from './course-hit.ts'

const PAGE_BREAK = '@@PAGE_BREAK@@'
const isWrong = (it: GradeItem): boolean => it.verdict === 'wrong' || it.verdict === 'half'
const oneLine = (s: string | null | undefined): string => String(s ?? '').replace(/\s+/g, ' ').trim()
const nameOf = (s: Student): string => s.name.trim() || s.code

/** 第几题：「第五大题 · 第 3 题」；大题号和小题号都读不出来时写「第 n 道」 */
export function itemLabel(it: GradeItem, idx: number): string {
  return itemTitle(oneLine(it.sec), oneLine(it.no)) || `第 ${idx + 1} 道`
}
/** 长图里的错题讲解：三行带小标题 + 口诀（为空不写） */
function explainHtml(it: GradeItem): string {
  const ex = parseExplain(it.explain)
  const row = (label: string, v: string): string => (v ? `<div style="color:#444;margin-top:4px"><b style="color:#1E2952">${label}</b>　${esc(oneLine(v))}</div>` : '')
  const trick = ex.trick ? `<div style="margin-top:6px;padding:6px 10px;border-radius:8px;background:#FFF4D6;color:#7A4B00;font-weight:700">★ 口诀大招　${esc(oneLine(ex.trick))}</div>` : ''
  return row('错在哪儿', ex.wrongAt) + row('知识点考察', ex.kp) + row('做题方法', ex.method) + trick
}
const answerOf = (it: GradeItem): string => {
  const a = oneLine(it.rightAnswer || it.aiAnswer)
  return !a || a === '?' || a === '？' || a === '听力' ? '（请老师对照卷子确认）' : a
}
const mineOf = (it: GradeItem): string => (oneLine(it.studentAnswer) && oneLine(it.studentAnswer) !== '?' ? oneLine(it.studentAnswer) : '（看不清）')
const coursesInline = (cs: CourseHit[]): string => cs.map(courseLine).join('；')
const scoreText = (r: GradeResult): string => (r.paper.scoreWritten ? `${r.paper.scoreWritten}${r.paper.fullScore ? ` / ${r.paper.fullScore}` : ''}` : '')

/** 把 Word 里的分页标记换成真正的分页符 */
async function withPageBreaks(buf: Buffer): Promise<Buffer> {
  const zip = await JSZip.loadAsync(buf)
  const f = zip.file('word/document.xml')
  if (!f) return buf
  const xml = await f.async('string')
  const re = new RegExp(`<w:r><w:rPr>(?:(?!</w:rPr>).)*</w:rPr><w:t xml:space="preserve">${PAGE_BREAK}</w:t></w:r>`, 'g')
  zip.file('word/document.xml', xml.replace(re, '<w:r><w:br w:type="page"/></w:r>'))
  return zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' })
}

async function writeDocx(file: string, title: string, markdown: string): Promise<void> {
  const buf = await withPageBreaks(await buildDocx({ title, markdown, footer: '由卷知生成，内容由 AI 辅助整理，请老师核对后使用' }))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, buf)
}

// ───────── 家长版 Word ─────────

export function parentMarkdown(r: GradeResult): string {
  const md: string[] = []
  const { paper } = r
  const wrong = r.items.filter(isWrong)
  const facts = [scoreText(r) ? `卷面分数：${scoreText(r)}` : '', `共 ${r.items.length} 题`, wrong.length ? `需要加强 ${wrong.length} 题` : '没有错题'].filter(Boolean)
  md.push(`## 一句话总结`, r.summary || (wrong.length ? `这份卷子有 ${wrong.length} 道题需要加强。` : '这份卷子完成得很好。'), facts.join('　'), '')
  if (wrong.length) {
    md.push('## 错题和讲解')
    r.items.forEach((it, idx) => {
      if (!isWrong(it)) return
      md.push(`**${itemLabel(it, idx)}**${it.verdict === 'half' ? '（只对了一部分）' : ''}`)
      if (oneLine(it.stem)) md.push(`题目：${oneLine(it.stem)}`)
      md.push(`孩子的答案：${mineOf(it)}`, `正确答案：${answerOf(it)}`)
      const ex = parseExplain(it.explain)
      if (ex.wrongAt) md.push(`错在哪儿：${oneLine(ex.wrongAt)}`)
      if (ex.kp) md.push(`知识点考察：${oneLine(ex.kp)}`)
      if (ex.method) md.push(`做题方法：${oneLine(ex.method)}`)
      if (ex.trick) md.push(`★ 口诀大招：${oneLine(ex.trick)}`)
      md.push('')
    })
  }
  if (r.weakKps.length) {
    md.push('## 还要加强的地方和对应课程')
    for (const w of r.weakKps) {
      md.push(`**${w.kpName}**（错了 ${w.wrongItems.length} 题）${w.plain ? `：${w.plain}` : ''}`)
      if (w.courses.length) for (const c of w.courses) md.push(`- 对应课程：${courseLine(c)}`)
      md.push('')
    }
  }
  const qs = r.practice.filter(p => p.questions.length)
  if (qs.length) {
    md.push('## 举一反三（先做题，答案在最后一页）')
    let n = 0
    for (const p of qs) {
      const w = r.weakKps.find(x => x.kp === p.kp)
      md.push(`**练习：${w?.kpName ?? '同类题'}**`)
      for (const q of p.questions) {
        n++
        md.push(`练习 ${n}：${oneLine(q.q)}`)
        if (q.options.length) md.push(q.options.map((o, i) => `${'ABCDEFGH'[i] ?? i + 1}. ${oneLine(o)}`).join('　　'))
      }
      md.push('')
    }
    md.push(PAGE_BREAK, '## 举一反三：答案和解析')
    n = 0
    for (const p of qs) for (const q of p.questions) {
      n++
      md.push(`练习 ${n}　答案：${oneLine(q.answer)}`)
      if (oneLine(q.why)) md.push(`解析：${oneLine(q.why)}`)
    }
  }
  void paper
  return md.join('\n')
}

export const parentTitle = (r: GradeResult): string => [nameOf(r.student), oneLine(r.paper.title) || '批改卷分析', r.paper.examDate].filter(Boolean).join(' · ')

export async function exportParentDocx(r: GradeResult, file: string): Promise<void> {
  await writeDocx(file, parentTitle(r), parentMarkdown(r))
}

// ───────── 家长版长图 ─────────

const esc = (s: string): string => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** 长图里最多列几道错题（再多就没法在微信里看了，其余见 Word） */
export const PNG_MAX_WRONG = 8

/** 长图的 HTML 片段（行内样式，宽度由出图窗口决定）；导出出来的图是一张，适合直接发微信给家长 */
export function parentPngHtml(r: GradeResult): string {
  const wrong = r.items.map((it, idx) => ({ it, idx })).filter(x => isWrong(x.it))
  const box = 'margin:0 0 14px;padding:14px 16px;border-radius:10px;background:#F6F8FC;'
  const h = (t: string) => `<div style="font-size:17px;font-weight:700;color:#1E2952;margin:18px 0 8px">${esc(t)}</div>`
  const out: string[] = []
  out.push(`<div style="font-family:inherit;color:#222;line-height:1.7;font-size:15px">`)
  out.push(`<div style="font-size:22px;font-weight:700;color:#1E2952">${esc(nameOf(r.student))} 的卷子分析</div>`)
  out.push(`<div style="color:#667;font-size:13px;margin-top:2px">${esc([oneLine(r.paper.title), r.paper.examDate, scoreText(r) ? `分数 ${scoreText(r)}` : ''].filter(Boolean).join('　'))}</div>`)
  out.push(`<div style="${box}margin-top:14px;background:#EEF3FF">${esc(r.summary || (wrong.length ? `这份卷子有 ${wrong.length} 道题需要加强。` : '这份卷子完成得很好。'))}</div>`)
  if (wrong.length) {
    out.push(h(`错题要点（${wrong.length} 题）`))
    for (const { it, idx } of wrong.slice(0, PNG_MAX_WRONG)) {
      out.push(`<div style="${box}"><div style="font-weight:700">${esc(itemLabel(it, idx))}</div>` +
        `<div>孩子写的：<span style="color:#C0392B">${esc(mineOf(it))}</span>　正确答案：<span style="color:#1E8449;font-weight:700">${esc(answerOf(it))}</span></div>` +
        explainHtml(it) + `</div>`)
    }
    if (wrong.length > PNG_MAX_WRONG) out.push(`<div style="color:#667;font-size:13px">还有 ${wrong.length - PNG_MAX_WRONG} 道错题，详见 Word 版。</div>`)
  }
  if (r.weakKps.length) {
    out.push(h('还要加强的地方'))
    for (const w of r.weakKps.slice(0, 6)) {
      out.push(`<div style="${box}"><div style="font-weight:700">${esc(w.kpName)}　<span style="font-weight:400;color:#667">错了 ${w.wrongItems.length} 题</span></div>` +
        (w.plain ? `<div style="color:#444">${esc(w.plain)}</div>` : '') +
        (w.courses.length ? `<div style="margin-top:4px;color:#1D39C4">对应课程：${esc(coursesInline(w.courses))}</div>` : '') + `</div>`)
    }
  }
  out.push(`<div style="color:#99a;font-size:12px;margin-top:12px">由卷知生成，内容由 AI 辅助整理，仅供参考</div></div>`)
  return out.join('')
}

export type RenderFn = (html: string) => Promise<{ png: Buffer }>

export async function exportParentPng(r: GradeResult, file: string, render?: RenderFn): Promise<void> {
  const fn: RenderFn = render ?? (await import('../report/card-image')).renderCardImage
  const { png } = await fn(parentPngHtml(r))
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, png)
}

// ───────── 续报报告 Word ─────────

const cellText = (s: string): string => oneLine(s).replace(/\|/g, '/')

export function renewalMarkdown(student: Student, results: GradeResult[], states: StudentKpState[]): string {
  const rs = [...results].sort((a, b) => a.paper.examDate.localeCompare(b.paper.examDate))
  const md: string[] = []
  const first = rs[0]?.paper.examDate
  const last = rs[rs.length - 1]?.paper.examDate
  md.push('## 这段时间的考试', rs.length ? `${nameOf(student)}在${first}到${last}之间一共考了 ${rs.length} 次。` : '这段时间还没有分析过的卷子。', '')
  if (rs.length) {
    md.push('| 日期 | 卷子 | 卷面分数 | 错题数 |', '|---|---|---|---|')
    for (const r of rs) md.push(`| ${r.paper.examDate} | ${cellText(r.paper.title) || '批改卷'} | ${cellText(scoreText(r)) || '—'} | ${r.items.filter(isWrong).length} |`)
    md.push('')
    const scores = rs.map(r => ({ d: r.paper.examDate, w: r.paper.scoreWritten })).filter(x => x.w)
    if (scores.length >= 2) md.push(`分数变化：${scores.map(x => `${x.d} ${x.w}`).join(' → ')}`, '')
    const wrongFirst = rs[0].items.filter(isWrong).length
    const wrongLast = rs[rs.length - 1].items.filter(isWrong).length
    if (rs.length >= 2) md.push(wrongLast < wrongFirst ? `错题数从 ${wrongFirst} 道减少到 ${wrongLast} 道，有进步。` : wrongLast > wrongFirst ? `错题数从 ${wrongFirst} 道增加到 ${wrongLast} 道，需要关注。` : `错题数保持在 ${wrongLast} 道左右。`, '')
  }
  const fixed = states.filter(s => s.state === 'fixed')
  const weak = states.filter(s => s.state === 'weak')
  // 知识点 → 课程：用各份卷子的课程对标和薄弱点汇总（后面的覆盖前面的）
  const courseOf = new Map<string, CourseHit[]>()
  for (const r of rs) {
    for (const m of r.courseMap ?? []) if (m.courses.length) courseOf.set(m.kp, m.courses)
    for (const w of r.weakKps) if (w.courses.length) courseOf.set(w.kp, w.courses)
  }
  md.push('## 已经改正的知识点', fixed.length ? '这些地方以前错过，最近一次考试已经全部做对了：' : '暂时没有以前错、后来对的知识点。')
  for (const s of fixed) md.push(`- ${s.kpName}${s.plain ? `：${s.plain}` : ''}`)
  md.push('', '## 还要加强的知识点', weak.length ? '这些地方最近一次考试还有错：' : '最近一次考试没有发现需要加强的地方。')
  for (const s of weak) {
    const wrongN = s.history.reduce((n, h) => n + h.wrong, 0)
    md.push(`**${s.kpName}**（累计错 ${wrongN} 题）${s.plain ? `：${s.plain}` : ''}`)
    for (const c of courseOf.get(s.kp) ?? []) md.push(`- 对应课程：${courseLine(c)}`)
  }
  // 学校考的知识点在我们课程里的位置
  const agg = new Map<string, CourseMapRow>()
  for (const r of rs) for (const m of r.courseMap ?? []) {
    const a = agg.get(m.kp)
    if (a) { a.total += m.total; a.wrong += m.wrong; if (m.courses.length) a.courses = m.courses } else agg.set(m.kp, { ...m })
  }
  md.push('', '## 孩子学校考的知识点在我们课程里的位置')
  if (!agg.size) md.push('这段时间的卷子还没有课程对标。')
  else if (![...agg.values()].some(m => m.courses.length)) md.push('导入机构课程后可以看到对应第几课。')
  else {
    md.push('| 知识点 | 考了几题 | 错几题 | 对应课程 |', '|---|---|---|---|')
    for (const m of [...agg.values()].sort((a, b) => b.wrong - a.wrong || b.total - a.total).slice(0, 30)) md.push(`| ${cellText(m.kpName)} | ${m.total} | ${m.wrong} | ${cellText(coursesInline(m.courses)) || '—'} |`)
  }
  return md.join('\n')
}

export async function exportRenewalDocx(student: Student, results: GradeResult[], states: StudentKpState[], file: string): Promise<void> {
  await writeDocx(file, `${nameOf(student)} · 续报报告`, renewalMarkdown(student, results, states))
}
