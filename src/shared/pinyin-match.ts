/**
 * 拼音搜索（命令面板用，不加依赖）。
 * pinyinMatch(text, query)：3 原文包含 / 2 全拼或混打命中 / 1 首字母命中 / 0 没命中。
 * 可以从 text 里任意一个字开始匹配；英文数字原样参与；全拼可以只打前面一部分；
 * 混打 = 有的字打全拼、有的字只打首字母（xuey = xue + y）。
 */
import { PINYIN_TABLE } from './pinyin-table.ts'

/** 手工补的姓名读音（表里只有系统默认读音）；一个字可以有多个读音，命中任何一个就算 */
const EXTRA: Record<string, string[]> = {
  曾: ['zeng'], 单: ['shan'], 解: ['xie'], 仇: ['qiu'], 区: ['ou'], 查: ['zha'], 朴: ['piao'], 乐: ['le', 'yue']
}

let readings: Map<string, string[]> | null = null
function getReadings(): Map<string, string[]> {
  if (readings) return readings
  const m = new Map<string, string[]>()
  const add = (ch: string, py: string) => {
    const list = m.get(ch) ?? []
    // 表里 ü 写成 v（lv），也让 lu 能搜到
    for (const p of py.includes('v') ? [py, py.replace(/v/g, 'u')] : [py]) if (!list.includes(p)) list.push(p)
    m.set(ch, list)
  }
  for (const [py, chars] of Object.entries(PINYIN_TABLE)) for (const ch of chars) add(ch, py)
  for (const [ch, pys] of Object.entries(EXTRA)) for (const py of pys) add(ch, py)
  readings = m
  return m
}

/** 一个字的拆解：汉字是它的读音们，其他字符是它自己（小写） */
type Unit = string[] | string

const unitCache = new Map<string, Unit[]>()
function units(text: string): Unit[] {
  let u = unitCache.get(text)
  if (u) return u
  const rd = getReadings()
  u = [...text.toLowerCase()].map(ch => rd.get(ch) ?? ch)
  if (unitCache.size > 5000) unitCache.clear()
  unitCache.set(text, u)
  return u
}

/** 从第 i 个字起吃 q 的第 p 位以后。0 吃不完 / 1 只用了首字母 / 2 用了全拼（或最后一个字打了一部分） */
function walk(us: Unit[], i: number, q: string, p: number): 0 | 1 | 2 {
  if (p >= q.length) return 1
  if (i >= us.length) return 0
  const u = us[i]
  if (typeof u === 'string') return u === q[p] ? walk(us, i + 1, q, p + 1) : 0
  let best: 0 | 1 | 2 = 0
  const rest = q.length - p
  for (const r of u) {
    if (rest >= 2 && rest <= r.length && r.startsWith(q.slice(p))) return 2          // 最后一个字只打了前几个字母
    if (q.startsWith(r, p) && walk(us, i + 1, q, p + r.length) > 0) return 2         // 这个字打全拼
    if (q[p] === r[0]) {                                                             // 这个字只打首字母
      const s = walk(us, i + 1, q, p + 1)
      if (s > best) best = s
    }
  }
  return best
}

export function pinyinMatch(text: string, query: string): 0 | 1 | 2 | 3 {
  const q = query.trim().toLowerCase()
  if (!q) return 3
  if (text.toLowerCase().includes(q)) return 3
  if (!/^[a-z0-9]+$/.test(q)) return 0
  const us = units(text)
  let best: 0 | 1 | 2 = 0
  for (let i = 0; i < us.length && best < 2; i++) {
    const s = walk(us, i, q, 0)
    if (s > best) best = s
  }
  return best
}
