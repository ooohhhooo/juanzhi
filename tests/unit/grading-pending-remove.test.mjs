// 主进程延迟删除（可撤销）+ 粘贴截图临时目录清理
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { createPendingRemovals } from '../../src/main/grading/pending-remove.ts'
import { makePasteDir, discardPasted, sweepPasteDirs } from '../../src/main/grading/paste-temp.ts'

function harness(active = new Set()) {
  const timers = []
  const log = { removed: [], cancelled: [], requeued: [] }
  const p = createPendingRemovals({
    remove: id => log.removed.push(id),
    cancel: id => { log.cancelled.push(id); return active.has(id) },
    requeue: id => log.requeued.push(id),
    setTimer: (fn, ms) => { const t = { fn, ms, off: false }; timers.push(t); return t },
    clearTimer: t => { t.off = true }
  })
  const fire = () => timers.filter(t => !t.off).forEach(t => { t.off = true; t.fn() })
  return { p, log, fire, timers }
}

{ // 时间到了才删
  const { p, log, fire, timers } = harness()
  p.schedule('a')
  assert.equal(timers[0].ms, 8000)
  assert.equal(p.isPending('a'), true)
  assert.deepEqual(log.removed, [])
  fire()
  assert.deepEqual(log.removed, ['a'])
  assert.equal(p.isPending('a'), false)
}
{ // 撤销：不删；没在批的不重新排队
  const { p, log, fire } = harness()
  p.schedule('a')
  assert.equal(p.undo('a'), true)
  fire()
  assert.deepEqual(log.removed, [])
  assert.deepEqual(log.requeued, [])
  assert.equal(p.undo('a'), false)
}
{ // 正在批的：删时取消，撤销时重新排队
  const { p, log } = harness(new Set(['b']))
  p.schedule('b')
  assert.deepEqual(log.cancelled, ['b'])
  p.undo('b')
  assert.deepEqual(log.requeued, ['b'])
}
{ // 重复删：不重复取消，倒计时重起；退出前一次性删完
  const { p, log, timers } = harness(new Set(['b']))
  p.schedule('b'); p.schedule('b'); p.schedule('c')
  assert.deepEqual(log.cancelled, ['b', 'c'])
  assert.equal(timers.filter(t => !t.off).length, 2)
  assert.equal(p.flushAll(), 2)
  assert.deepEqual(log.removed.sort(), ['b', 'c'])
  assert.equal(p.size(), 0)
  assert.equal(timers.filter(t => !t.off).length, 0)
}
{ // 删除失败不抛出
  const errs = []
  let later
  const p = createPendingRemovals({ remove: () => { throw new Error('x') }, cancel: () => false, requeue: () => {}, onError: e => errs.push(e), setTimer: fn => { later = fn; return 0 }, clearTimer: () => {} })
  p.schedule('z')
  later()
  assert.equal(errs.length, 1)
  assert.equal(p.isPending('z'), false)
}

// 粘贴临时目录
{
  const d = makePasteDir()
  const f = path.join(d, 'a.png'); fs.writeFileSync(f, 'x')
  const other = fs.mkdtempSync(path.join(os.tmpdir(), 'ewb-other-'))
  const g = path.join(other, 'b.png'); fs.writeFileSync(g, 'x')
  assert.equal(discardPasted([g, '/etc/hosts', 'relative.png', 5]), 0)   // 不是自己建的一律不删
  assert.equal(fs.existsSync(g), true)
  assert.equal(discardPasted([f]), 1)
  assert.equal(fs.existsSync(d), false)
  fs.rmSync(other, { recursive: true, force: true })
}
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'ewb-sweep-'))
  const old = path.join(tmp, 'ewb-paste-old'), fresh = path.join(tmp, 'ewb-paste-new'), keep = path.join(tmp, 'other-old')
  for (const d of [old, fresh, keep]) fs.mkdirSync(d)
  const past = new Date(Date.now() - 2 * 3_600_000)
  fs.utimesSync(old, past, past); fs.utimesSync(keep, past, past)
  assert.equal(sweepPasteDirs({ tmp }), 1)
  assert.equal(fs.existsSync(old), false)
  assert.equal(fs.existsSync(fresh), true)
  assert.equal(fs.existsSync(keep), true)
  fs.rmSync(tmp, { recursive: true, force: true })
}
console.log('grading-pending-remove.test ✓')
