/**
 * 「删除可撤销」的主进程部分：删的时候只记下编号、起一个倒计时，时间到了才真删；撤销就清掉倒计时；应用退出前把没到时间的立刻删掉。
 * 纯逻辑（计时器和各动作都由外面传进来），单测直接加载。
 * 待删期间：这份卷子如果正在批，先停掉；撤销时重新排队；批完提醒要跳过待删的卷子（isPending）。
 */
export interface PendingRemoveDeps {
  /** 真正删除 */
  remove: (id: string) => void
  /** 取消批改；返回这份卷子刚才是不是在排队 / 处理中 */
  cancel: (id: string) => boolean
  /** 撤销后重新排队（只对被我们取消过的卷子调用） */
  requeue: (id: string) => void
  delayMs?: number
  setTimer?: (fn: () => void, ms: number) => unknown
  clearTimer?: (t: unknown) => void
  onError?: (e: unknown) => void
}

export interface PendingRemovals {
  schedule: (id: string) => void
  undo: (id: string) => boolean
  flushAll: () => number
  isPending: (id: string) => boolean
  size: () => number
}

export function createPendingRemovals(deps: PendingRemoveDeps): PendingRemovals {
  const delay = deps.delayMs ?? 8000
  const setT = deps.setTimer ?? ((fn: () => void, ms: number) => { const t = setTimeout(fn, ms); (t as { unref?: () => void }).unref?.(); return t })
  const clearT = deps.clearTimer ?? ((t: unknown) => clearTimeout(t as ReturnType<typeof setTimeout>))
  const items = new Map<string, { timer: unknown; wasActive: boolean }>()

  const commit = (id: string): void => {
    if (!items.delete(id)) return
    try { deps.remove(id) } catch (e) { deps.onError?.(e) }
  }

  return {
    schedule(id) {
      const old = items.get(id)
      if (old) { clearT(old.timer); items.set(id, { timer: setT(() => commit(id), delay), wasActive: old.wasActive }); return }
      const wasActive = deps.cancel(id)
      items.set(id, { timer: setT(() => commit(id), delay), wasActive })
    },
    undo(id) {
      const it = items.get(id)
      if (!it) return false
      clearT(it.timer)
      items.delete(id)
      if (it.wasActive) { try { deps.requeue(id) } catch (e) { deps.onError?.(e) } }
      return true
    },
    flushAll() {
      const ids = [...items.keys()]
      for (const id of ids) { clearT(items.get(id)!.timer); commit(id) }
      return ids.length
    },
    isPending: id => items.has(id),
    size: () => items.size
  }
}
