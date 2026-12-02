/** 学员代号和统计（纯函数，不依赖 electron，单测直接加载） */
import type { GradePaper, GradeItem } from '../../shared/grading'

/** 下一个学员代号：学员A001、A002……；已有的代号（含老师改过的）一个都不重复 */
export function nextStudentCode(existing: Iterable<string>): string {
  const used = new Set<string>(existing)
  let max = 0
  for (const c of used) {
    const m = /^学员A(\d+)$/.exec(c)
    if (m) max = Math.max(max, Number(m[1]))
  }
  let n = max + 1
  for (;;) {
    const code = `学员A${String(n).padStart(3, '0')}`
    if (!used.has(code)) return code
    n++
  }
}

/** 一份卷子的对错统计 */
export function countItems(items: Array<Pick<GradeItem, 'verdict' | 'source'>>): GradePaper['counts'] {
  const c = { total: items.length, right: 0, wrong: 0, half: 0, unknown: 0, pending: 0 }
  for (const i of items) {
    c[i.verdict]++
    if (i.source === 'pending') c.pending++
  }
  return c
}

/** 把话术 / 总结里的学员代号换成真名（显示、复制、导出到本机时才换；发给 AI 的内容永远用代号）。没有真名就原样 */
export function nameForDisplay(text: string, code: string, name: string): string {
  const n = name.trim()
  if (!n || !code) return text
  return text.split(code).join(n)
}
