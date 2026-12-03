/** 快捷键帮助：按 ? 弹出当前页的 4–6 个快捷键（键帽用 <kbd>） */
import React from 'react'
import { Modal } from 'antd'

export interface Shortcut { keys: string[]; text: string }

const IS_MAC = typeof navigator !== 'undefined' && /Mac/i.test(navigator.platform || navigator.userAgent)
export const MOD = IS_MAC ? '⌘' : 'Ctrl'

const GLOBAL: Shortcut[] = [
  { keys: [MOD, 'K'], text: '搜索页面、学员和试卷' },
  { keys: [MOD, 'Shift', 'P'], text: '进入 / 退出投屏模式' },
  { keys: ['?'], text: '显示这个快捷键列表' }
]

/** 当前页的快捷键（最多 6 个，全局的补在后面凑数） */
export function shortcutsFor(pathname: string): { title: string; items: Shortcut[] } {
  let title = '通用'
  let own: Shortcut[] = []
  if (pathname.startsWith('/review/')) {
    title = '审核页'
    own = [
      { keys: ['J'], text: '下一题' },
      { keys: ['K'], text: '上一题' },
      { keys: ['Enter'], text: '确认并下一题' },
      { keys: [MOD, 'Enter'], text: '在输入框里也能确认' }
    ]
  } else if (pathname === '/overview' || pathname === '/students/overview') {
    title = '总览'
    own = [
      { keys: [MOD, 'Shift', 'P'], text: '投屏：逐条讲知识点' },
      { keys: ['←', '→'], text: '投屏中：上一条 / 下一条' },
      { keys: ['空格'], text: '投屏中：展开 / 收起原题' },
      { keys: ['Esc'], text: '退出投屏' }
    ]
  } else if (pathname.startsWith('/students/') && pathname.includes('/papers/')) {
    title = '批改结果'
    own = [
      { keys: ['←'], text: '确认流程里：这题对' },
      { keys: ['→'], text: '确认流程里：这题错' },
      { keys: ['空格'], text: '确认流程里：先跳过' }
    ]
  } else if (pathname === '/') {
    title = '试卷库'
    own = [{ keys: ['Enter'], text: '在导入区按下：选择文件' }]
  }
  const items = [...own, ...GLOBAL.filter(g => !own.some(o => o.text === g.text))].slice(0, 6)
  return { title, items }
}

export default function ShortcutHelp({ open, onClose, pathname }: { open: boolean; onClose: () => void; pathname: string }) {
  const { title, items } = shortcutsFor(pathname)
  return (
    <Modal open={open} onCancel={onClose} footer={null} title={`${title}的快捷键`} width={440} destroyOnHidden data-testid="shortcut-help">
      <ul className="ewb-keylist">
        {items.map(s => (
          <li key={s.text}>
            <span className="ewb-keylist__keys">{s.keys.map((k, i) => <kbd key={i}>{k}</kbd>)}</span>
            <span>{s.text}</span>
          </li>
        ))}
      </ul>
    </Modal>
  )
}
