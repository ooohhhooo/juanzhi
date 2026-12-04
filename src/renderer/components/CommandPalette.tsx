/**
 * 命令面板（⌘K / Ctrl+K）：搜页面和功能、学员名字、试卷名，回车直达。
 * 用 AntD 的 Modal + Input 自己做，不加依赖。上下键切换选中项不加动画。
 * 拼音搜索：全拼 / 首字母 / 混打，见 shared/pinyin-match（表由 scripts/gen-pinyin-table.swift 生成，不加依赖）。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react'
import { Input, Modal } from 'antd'
import type { InputRef } from 'antd'
import { useQuery } from '@tanstack/react-query'
import {
  Sparkles, ChartColumn, ChartNoAxesColumn, Library, ListChecks, Users, FileSearch, GraduationCap, Table2, Database, Settings, CircleHelp,
  Upload, Presentation, Palette, Keyboard, ScanLine, FileText, UserRound, type LucideIcon
} from 'lucide-react'
import { Icon } from '../design'
import { useSubject } from '../subject/SubjectContext'
import { grading } from '../pages/grading/gradingApi'
import { studentName } from '../pages/grading/gradingText'
import { pinyinMatch } from '../../shared/pinyin-match'

export interface PaletteActions {
  go: (to: string) => void
  importPapers: () => void
  present: () => void
  cycleTheme: () => void
  showHelp: () => void
}

interface Cmd { key: string; group: '页面' | '功能' | '学员' | '试卷'; label: string; hint?: string; words?: string; icon: LucideIcon; run: () => void }

/**
 * 查询按空格拆成几个词，每个词都要命中。词先对名称做原文 / 拼音匹配（3 原文 > 2 全拼 > 1 首字母），
 * 再看关键词（words，英文、别名）是否包含（按 3 算）。返回各词里最差的那个分，0 = 没命中。
 */
export function commandScore(query: string, label: string, words = ''): number {
  const ws = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  if (!ws.length) return 3
  const extra = words.toLowerCase()
  let worst = 3
  for (const w of ws) {
    const s = Math.max(pinyinMatch(label, w), extra.includes(w) ? 3 : 0)
    if (s === 0) return 0
    worst = Math.min(worst, s)
  }
  return worst
}

const PAGES: Array<{ to: string; label: string; icon: LucideIcon; words: string }> = [
  { to: '/assistant', label: '助手', icon: Sparkles, words: 'assistant ai 对话' },
  { to: '/overview', label: '总览（试卷分析）', icon: ChartColumn, words: 'overview 分析 知识点' },
  { to: '/dashboard', label: '看板', icon: ChartNoAxesColumn, words: 'dashboard 分布 同比 重难点 课程覆盖' },
  { to: '/', label: '试卷库', icon: Library, words: 'papers 全部试卷' },
  { to: '/queue', label: '处理中', icon: ListChecks, words: 'queue 队列' },
  { to: '/review', label: '待审核', icon: ListChecks, words: 'review 审核' },
  { to: '/students', label: '学员', icon: Users, words: 'students 批改卷' },
  { to: '/students/overview', label: '学情总览', icon: Users, words: 'overview 学情 批改' },
  { to: '/report', label: 'AI 报告', icon: FileSearch, words: 'report 报告 家长版 老师版' },
  { to: '/courses', label: '课程大纲', icon: GraduationCap, words: 'courses 课程 机构课程' },
  { to: '/courses/research', label: '教研对照表', icon: Table2, words: 'research 教研 对照' },
  { to: '/datasets', label: '数据', icon: Database, words: 'datasets 表格' },
  { to: '/settings', label: '设置', icon: Settings, words: 'settings 外观 动效 启动页' },
  { to: '/help', label: '使用说明', icon: CircleHelp, words: 'help 帮助' }
]

export default function CommandPalette({ open, onClose, actions }: { open: boolean; onClose: () => void; actions: PaletteActions }) {
  const { subject } = useSubject()
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const inputRef = useRef<InputRef>(null)
  const listRef = useRef<HTMLDivElement>(null)

  const { data: students = [] } = useQuery({ queryKey: ['grading', 'students', subject], queryFn: () => grading.students(subject), enabled: open, staleTime: 30_000 })
  const { data: papers = [] } = useQuery({ queryKey: ['papers', 'list', 'all'], queryFn: () => window.api.papers.list({ allSubjects: true }), enabled: open, staleTime: 30_000 })

  useEffect(() => { if (open) { setQ(''); setSel(0); setTimeout(() => inputRef.current?.focus(), 0) } }, [open])

  const all = useMemo<Cmd[]>(() => {
    const done = (fn: () => void) => () => { onClose(); fn() }
    const cmds: Cmd[] = [
      ...PAGES.map(p => ({ key: `page:${p.to}`, group: '页面' as const, label: p.label, words: p.words, icon: p.icon, run: done(() => actions.go(p.to)) })),
      { key: 'act:import', group: '功能', label: '导入试卷', hint: '选择文件', words: 'import 上传 pdf word 照片', icon: Upload, run: done(actions.importPapers) },
      { key: 'act:grade-upload', group: '功能', label: '上传批改卷', hint: '打开上传窗口', words: 'upload 批改 孩子 照片', icon: ScanLine, run: done(() => actions.go('/students?upload=1')) },
      { key: 'act:report', group: '功能', label: '生成报告', hint: '去 AI 报告', words: 'report 家长版 老师版', icon: FileText, run: done(() => actions.go('/report')) },
      { key: 'act:present', group: '功能', label: '投屏模式', hint: '⌘⇧P', words: 'present 开会 讲学情 大字', icon: Presentation, run: done(actions.present) },
      { key: 'act:theme', group: '功能', label: '切换外观（浅色 / 深色 / 跟随系统）', words: 'theme dark light 夜间', icon: Palette, run: done(actions.cycleTheme) },
      { key: 'act:help', group: '功能', label: '快捷键', hint: '?', words: 'keyboard shortcut 帮助', icon: Keyboard, run: done(actions.showHelp) },
      ...students.map(s => ({ key: `stu:${s.id}`, group: '学员' as const, label: studentName(s), hint: s.grade ? `${s.grade}年级` : undefined, words: `${s.code} ${s.school ?? ''}`, icon: UserRound, run: done(() => actions.go(`/students/${s.id}`)) })),
      ...papers.slice(0, 400).map(p => ({ key: `paper:${p.id}`, group: '试卷' as const, label: p.title, hint: p.grade ? `${p.grade}年级` : undefined, icon: FileText, run: done(() => actions.go(p.status === 'reviewing' || p.status === 'done' ? `/review/${p.id}` : `/paper/${p.id}`)) }))
    ]
    return cmds
  }, [students, papers, actions, onClose])

  const shown = useMemo(() => {
    // 命中分高的排前面（原文 > 全拼 > 首字母），同分保持原顺序（页面、功能、学员、试卷）
    const hit = all.map((c, i) => ({ c, i, s: commandScore(q, c.label, c.words) })).filter(x => x.s > 0)
      .sort((a, b) => b.s - a.s || a.i - b.i).map(x => x.c)
    // 没输入时只列页面和功能；有输入时最多 30 条
    return q.trim() ? hit.slice(0, 30) : hit.filter(c => c.group === '页面' || c.group === '功能')
  }, [all, q])

  useEffect(() => { setSel(s => Math.min(s, Math.max(0, shown.length - 1))) }, [shown.length])
  useEffect(() => { listRef.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: 'nearest' }) }, [sel, shown])

  const onKey = (e: React.KeyboardEvent) => {
    if (e.nativeEvent.isComposing || e.keyCode === 229) return   // 拼音输入法选字时的回车和方向键不当命令
    if (e.key === 'ArrowDown') { e.preventDefault(); setSel(s => Math.min(shown.length - 1, s + 1)) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setSel(s => Math.max(0, s - 1)) }
    else if (e.key === 'Enter') { e.preventDefault(); shown[sel]?.run() }
  }

  let lastGroup = ''
  return (
    <Modal open={open} onCancel={onClose} footer={null} closable={false} centered={false} width={600} destroyOnHidden className="ewb-palette" style={{ top: 96 }} data-testid="command-palette" title={null}>
      <div className="ewb-palette__box" onKeyDown={onKey}>
        <Input ref={inputRef} size="large" variant="borderless" className="ewb-palette__input" value={q} onChange={e => { setQ(e.target.value); setSel(0) }} placeholder="搜页面、功能、学员、试卷…" aria-label="搜索" data-testid="palette-input" />
        <div className="ewb-palette__list" role="listbox" ref={listRef} data-testid="palette-list">
          {shown.length === 0 && <p className="ewb-palette__empty">没有找到「{q}」。试试页面名、学员名或试卷名。</p>}
          {shown.map((c, i) => {
            const head = c.group !== lastGroup ? <div className="ewb-palette__group">{c.group}</div> : null
            lastGroup = c.group
            return (
              <React.Fragment key={c.key}>
                {head}
                <div role="option" aria-selected={i === sel} className="ewb-palette__item" data-testid="palette-item" onMouseMove={() => { if (i !== sel) setSel(i) }} onClick={c.run}>
                  <Icon as={c.icon} size={18} />
                  <span className="ewb-palette__label">{c.label}</span>
                  {c.hint && <span className="ewb-palette__hint">{c.hint}</span>}
                </div>
              </React.Fragment>
            )
          })}
        </div>
        <div className="ewb-palette__foot"><span><kbd>↑</kbd><kbd>↓</kbd> 选择</span><span><kbd>Enter</kbd> 打开</span><span><kbd>Esc</kbd> 关闭</span></div>
      </div>
    </Modal>
  )
}
