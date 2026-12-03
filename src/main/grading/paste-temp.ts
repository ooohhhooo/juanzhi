/**
 * 粘贴进来的截图的临时目录：<系统临时目录>/ewb-paste-xxxx/。卷头可能有学生姓名，用完要删。
 * 只删自己建过的目录（记在内存里），不接受任意路径；启动时再清掉上次遗留的、超过 1 小时的。
 */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

export const PASTE_PREFIX = 'ewb-paste-'
const created = new Set<string>()

export function makePasteDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), PASTE_PREFIX))
  created.add(path.resolve(dir))
  return dir
}

/** 删掉这些文件所在的粘贴临时目录；不是自己建的目录一律忽略。返回删掉了几个目录 */
export function discardPasted(paths: unknown): number {
  if (!Array.isArray(paths)) return 0
  let n = 0
  for (const p of paths) {
    if (typeof p !== 'string' || !path.isAbsolute(p)) continue
    const dir = path.resolve(path.dirname(p))
    if (!created.has(dir) || !path.basename(dir).startsWith(PASTE_PREFIX)) continue
    created.delete(dir)
    try { fs.rmSync(dir, { recursive: true, force: true }); n++ } catch { /* 删不掉下次启动再清 */ }
  }
  return n
}

/** 启动时清掉临时目录里超过 maxAgeMs 的 ewb-paste-*（上次没来得及删的） */
export function sweepPasteDirs(opts: { tmp?: string; maxAgeMs?: number; now?: number } = {}): number {
  const tmp = opts.tmp ?? os.tmpdir()
  const maxAge = opts.maxAgeMs ?? 3_600_000
  const now = opts.now ?? Date.now()
  let n = 0
  try {
    for (const name of fs.readdirSync(tmp)) {
      if (!name.startsWith(PASTE_PREFIX)) continue
      const full = path.join(tmp, name)
      try {
        const st = fs.statSync(full)
        if (!st.isDirectory() || now - st.mtimeMs < maxAge) continue
        fs.rmSync(full, { recursive: true, force: true }); n++
      } catch { /* 跳过 */ }
    }
  } catch { /* 临时目录读不了就算了 */ }
  return n
}
