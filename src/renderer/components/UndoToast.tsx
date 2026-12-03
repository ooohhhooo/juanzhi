import React, { useCallback } from 'react'
import { App } from 'antd'
import { Undo2 } from 'lucide-react'
import './undo-toast.css'

/**
 * 可撤销的删除：先在界面上隐藏，弹出带「撤销」的提示条（默认 8 秒）；时间到了才真正执行 commit。
 * 隐藏靠 pendingIds()（useSyncExternalStore 订阅 subscribePending），列表页把这些编号过滤掉就行。
 * 应用退出（页面卸载）前，还没执行的删除会立刻做完，不会因为关得太快而留下「删了一半」。
 */

interface Pending { commit: () => Promise<unknown> | unknown; timer: ReturnType<typeof setTimeout>; done: () => void }

const pending = new Map<string, Pending>()
let snapshot: ReadonlySet<string> = new Set()
const listeners = new Set<() => void>()

function publish(): void {
  snapshot = new Set(pending.keys())
  listeners.forEach(l => l())
}

export const pendingIds = (): ReadonlySet<string> => snapshot
export function subscribePending(l: () => void): () => void {
  listeners.add(l)
  return () => { listeners.delete(l) }
}
export const isPendingUndo = (id: string): boolean => pending.has(id)

/** 立刻执行所有还没到时间的删除（应用退出前调用） */
export function flushPendingUndos(): void {
  for (const [id, p] of [...pending]) {
    clearTimeout(p.timer)
    pending.delete(id)
    p.done()
    try { void Promise.resolve(p.commit()).catch(() => undefined) } catch { /* 退出前尽力而为 */ }
  }
  publish()
}

if (typeof window !== 'undefined') {
  window.addEventListener('beforeunload', flushPendingUndos)
  window.addEventListener('pagehide', flushPendingUndos)
}

export function cancelPendingUndo(id: string): boolean {
  const p = pending.get(id)
  if (!p) return false
  clearTimeout(p.timer)
  pending.delete(id)
  publish()
  return true
}

export interface UndoOptions {
  /** 要删的东西的编号（同一个编号重复删会先把上一次做完） */
  id: string
  /** 提示条上的文字，如「已删除《期中测试》」 */
  text: string
  /** 时间到了真正要做的事（比如调 paperRemove） */
  commit: () => Promise<unknown> | unknown
  /** 点了撤销之后（隐藏已经自动取消），需要的话刷新一下界面 */
  onUndo?: () => void
  /** 真正执行成功 / 失败之后 */
  onCommitted?: () => void
  onError?: (e: unknown) => void
  ms?: number
}

/** 提示条的内容：文字 + 撤销按钮 + 一条 8 秒走完的细线 */
function UndoBar({ text, ms, onUndo }: { text: string; ms: number; onUndo: () => void }) {
  return (
    <span className="ewb-undo" data-testid="undo-toast">
      <span className="ewb-undo__text">{text}</span>
      <button type="button" className="ewb-undo__btn" onClick={onUndo} data-testid="undo-toast-btn"><Undo2 size={14} strokeWidth={2.2} aria-hidden />撤销</button>
      <i className="ewb-undo__bar" style={{ animationDuration: `${ms}ms` }} aria-hidden />
    </span>
  )
}

/** 拿到 run()：隐藏、弹提示条、倒计时后真正执行。提示条用 AntD 的 message，跨页面不会丢 */
export function useUndoToast(): (o: UndoOptions) => void {
  const { message } = App.useApp()
  return useCallback((o: UndoOptions) => {
    const ms = o.ms ?? 8000
    const key = `undo-${o.id}`
    if (pending.has(o.id)) {
      // 同一个东西又被删：先把上一次做完
      const old = pending.get(o.id)!
      clearTimeout(old.timer); pending.delete(o.id); old.done(); void Promise.resolve(old.commit()).catch(() => undefined)
    }
    const timer = setTimeout(() => {
      pending.delete(o.id)
      publish()
      message.destroy(key)
      Promise.resolve()
        .then(() => o.commit())
        .then(() => o.onCommitted?.())
        .catch(e => { o.onError?.(e); })
    }, ms)
    pending.set(o.id, { commit: o.commit, timer, done: () => message.destroy(key) })
    publish()
    const undo = () => { cancelPendingUndo(o.id); message.destroy(key); o.onUndo?.() }
    message.open({ key, duration: ms / 1000 + 1, icon: <span />, className: 'ewb-undo-msg', content: <UndoBar text={o.text} ms={ms} onUndo={undo} /> })
  }, [message])
}
