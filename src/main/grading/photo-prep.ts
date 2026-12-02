/**
 * 家长拍的批改卷：发给 AI 之前在本机把照片整理好（不花钱、不联网）。纯函数，不依赖 electron，单测直接加载。
 *
 * 真实照片的问题（2026-12 用户反馈的 5 张）：微信压缩到 900–1900 像素、两页摊开拍成一张、横着拍、偏紫偏黄、有阴影；
 * 老师的红笔细，压缩后颜色只剩一点点（红减绿蓝只有 15–25），模型看整张缩小后的图时几乎看不出红勾红叉。
 * 这里做四件事：
 *  1. 转正：系统文字识别不管照片朝哪都能读出字，但文字框的形状（横 / 竖）和题号的上下顺序能看出方向；
 *  2. 拆页：横幅照片里是左右两页时，从两页之间的空白处切开，每页单独放大发给模型；
 *  3. 显出批改：按局部纸张底色做白平衡（去阴影、去偏色），把偏红的笔迹染成醒目的红色；
 *  4. 遮住个人信息：「姓名 / 班级 / 学校 / 学号 / 考号」这些栏后面手写的内容涂掉，孩子的名字不发给 AI。
 * 图像统一用 BGRA（Electron nativeImage.toBitmap 的格式）。坐标统一是 0–1 的归一化坐标。
 */

export interface Bgra { w: number; h: number; data: Uint8Array }
export interface Box { x: number; y: number; w: number; h: number }
export interface TextLine extends Box { text: string; conf?: number }

/** 顺时针转几个 90 度 */
export type Turns = 0 | 1 | 2 | 3

// ───────────────────────── 旋转 ─────────────────────────

export function rotateBgra(img: Bgra, turns: Turns): Bgra {
  if (turns === 0) return { w: img.w, h: img.h, data: new Uint8Array(img.data) }
  const { w, h, data } = img
  const W = turns === 2 ? w : h, H = turns === 2 ? h : w
  const out = new Uint8Array(W * H * 4)
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let X: number, Y: number
      if (turns === 1) { X = h - 1 - y; Y = x }
      else if (turns === 2) { X = w - 1 - x; Y = h - 1 - y }
      else { X = y; Y = w - 1 - x }
      const s = (y * w + x) * 4, d = (Y * W + X) * 4
      out[d] = data[s]; out[d + 1] = data[s + 1]; out[d + 2] = data[s + 2]; out[d + 3] = data[s + 3]
    }
  }
  return { w: W, h: H, data: out }
}

/** 原图里的一个框，顺时针转 turns 次后在新图里的位置（归一化坐标） */
export function rotateBox<B extends Box>(b: B, turns: Turns): B {
  if (turns === 0) return { ...b }
  if (turns === 1) return { ...b, x: 1 - (b.y + b.h), y: b.x, w: b.h, h: b.w }
  if (turns === 2) return { ...b, x: 1 - (b.x + b.w), y: 1 - (b.y + b.h) }
  return { ...b, x: b.y, y: 1 - (b.x + b.w), w: b.h, h: b.w }
}

const CN_NUM = '一二三四五六七八九十'
const ROMAN = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X']

/** 行首的大题号（一、/ Ⅲ. / III.）或小题号（1. / (C)2. / （ ）3.），认不出返回 null。大题号 0–9，小题号 100+ */
export function lineNumber(text: string): number | null {
  const t = text.trim().replace(/Ⅰ/g, 'I').replace(/Ⅱ/g, 'II').replace(/Ⅲ/g, 'III').replace(/Ⅳ/g, 'IV').replace(/Ⅴ/g, 'V').replace(/Ⅵ/g, 'VI')
  let m = /^([一二三四五六七八九十])[、.，,]/.exec(t)
  if (m) return CN_NUM.indexOf(m[1])
  m = /^(I{1,3}|IV|VI{0,3}|IX|X)[.．、]/.exec(t)
  if (m) return ROMAN.indexOf(m[1])
  m = /^(?:[(（][^)）]{0,3}[)）])?\s*(\d{1,2})\s*[.．、]/.exec(t)
  if (m) return 100 + Number(m[1])
  return null
}

export interface RotationVerdict {
  turns: Turns
  /** high：题号顺序明确；low：线索太少，按文字框形状猜的 */
  confidence: 'high' | 'low'
  /** 题号顺序：同一栏里序号变大时位置往下的次数 / 往上的次数 */
  good: number
  bad: number
}

/** 同一栏里相邻序号的先后：序号大的在下面算 good */
function orderScore(lines: TextLine[]): { good: number; bad: number } {
  const items = lines.map(l => ({ n: lineNumber(l.text), x: l.x, y: l.y })).filter((i): i is { n: number; x: number; y: number } => i.n !== null)
  let good = 0, bad = 0
  for (const a of items) {
    for (const b of items) {
      if (a.n >= b.n || (a.n >= 100) !== (b.n >= 100) || b.n - a.n > 2) continue
      if (Math.abs(a.x - b.x) > 0.08) continue
      if (b.y > a.y) good++
      else if (b.y < a.y) bad++
    }
  }
  return { good, bad }
}

/**
 * 判断照片要顺时针转几次才是正的。lines 是原图的识别结果（系统识别对横着、倒着的字也能读，框是原图坐标）。
 * imgW / imgH 是原图像素尺寸：框的横竖要按像素比，不能按归一化坐标比。
 */
export function decideRotation(lines: TextLine[], imgW: number, imgH: number): RotationVerdict {
  const long = lines.filter(l => l.text.trim().length >= 6)
  let hor = 0, ver = 0
  for (const l of long) {
    const pw = l.w * imgW, ph = l.h * imgH
    if (pw > ph * 1.5) hor++
    else if (ph > pw * 1.5) ver++
  }
  const cands: Turns[] = ver > hor ? [1, 3] : [0, 2]
  const scored = cands.map(t => ({ t, ...orderScore(lines.map(l => rotateBox(l, t))) }))
  scored.sort((a, b) => (b.good - b.bad) - (a.good - a.bad))
  const best = scored[0]
  const clear = best.good >= 3 && best.good >= best.bad * 2
  // 线索不够时：横的就当正的（大多数照片是正着拍的），竖的选 3（手机横拍时更常见的方向）
  if (!clear) {
    const fallback: Turns = ver > hor ? 3 : 0
    const fb = scored.find(s => s.t === fallback)!
    return { turns: fallback, confidence: 'low', good: fb.good, bad: fb.bad }
  }
  return { turns: best.t, confidence: 'high', good: best.good, bad: best.bad }
}

// ───────────────────────── 拆页 ─────────────────────────

/**
 * 横幅照片（宽 > 高 × 1.15）里如果是左右两页，返回切开的位置（0–1），否则 null。
 * 做法：在 35%–65% 之间找被文字行跨过最少的竖线；左右两边都要有足够多的文字行，才算两页。
 */
export function findSpreadSplit(lines: TextLine[], imgW: number, imgH: number): number | null {
  if (imgW < imgH * 1.15) return null
  const textLines = lines.filter(l => l.text.trim().length >= 2)
  if (textLines.length < 10) return null
  let best: { x: number; cross: number } | null = null
  for (let i = 0; i <= 60; i++) {
    const x = 0.35 + i * 0.005
    const cross = textLines.filter(l => l.x < x - 0.004 && l.x + l.w > x + 0.004).length
    const score = cross + Math.abs(x - 0.5) * 4
    if (!best || score < best.cross + Math.abs(best.x - 0.5) * 4) best = { x, cross }
  }
  if (!best) return null
  const left = textLines.filter(l => l.x + l.w <= best!.x).length
  const right = textLines.filter(l => l.x >= best!.x).length
  if (left < 5 || right < 5) return null
  if (best.cross > Math.max(2, textLines.length * 0.05)) return null
  return best.x
}

// ───────────────────────── 显出批改 ─────────────────────────

export interface EnhanceStats {
  /** 被认作红笔的像素占比（%） */
  redPct: number
  /** 蓝色笔迹（多半是学生写的）占比（%） */
  bluePct: number
}

const TILE = 32

/** 每块的纸张底色：取亮度排前 10% 的颜色（纸比字多，最亮的就是纸） */
function paperTiles(img: Bgra): { gw: number; gh: number; bg: Float32Array } {
  const { w, h, data } = img
  const gw = Math.ceil(w / TILE), gh = Math.ceil(h / TILE)
  const bg = new Float32Array(gw * gh * 3)
  const sums: number[] = []
  const cols: number[] = []
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      sums.length = 0; cols.length = 0
      for (let y = gy * TILE; y < Math.min(h, gy * TILE + TILE); y += 2) {
        for (let x = gx * TILE; x < Math.min(w, gx * TILE + TILE); x += 2) {
          const i = (y * w + x) * 4
          sums.push(data[i] + data[i + 1] + data[i + 2]); cols.push(i)
        }
      }
      const order = sums.map((s, k) => k).sort((a, b) => sums[b] - sums[a])
      const pick = cols[order[Math.min(order.length - 1, Math.floor(order.length * 0.1))]]
      const o = (gy * gw + gx) * 3
      bg[o] = data[pick]; bg[o + 1] = data[pick + 1]; bg[o + 2] = data[pick + 2]
    }
  }
  // 整块都是字或图（比如插图）时底色会偏暗：和周围 8 块比，取最亮的那块的颜色
  const out = new Float32Array(bg.length)
  for (let gy = 0; gy < gh; gy++) {
    for (let gx = 0; gx < gw; gx++) {
      let bi = (gy * gw + gx) * 3, bs = bg[bi] + bg[bi + 1] + bg[bi + 2]
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const X = gx + dx, Y = gy + dy
        if (X < 0 || Y < 0 || X >= gw || Y >= gh) continue
        const j = (Y * gw + X) * 3, s = bg[j] + bg[j + 1] + bg[j + 2]
        if (s > bs) { bs = s; bi = j }
      }
      const o = (gy * gw + gx) * 3
      out[o] = bg[bi]; out[o + 1] = bg[bi + 1]; out[o + 2] = bg[bi + 2]
    }
  }
  return { gw, gh, bg: out }
}

/**
 * 去阴影、去偏色、把红笔染红。返回新图（不改原图）。
 * 红笔：白平衡后「红 − max(绿, 蓝)」≥ 10 且色相偏红，按红的程度往鲜红色上推；
 * 其余像素做对比度拉伸（纸变白、字变黑），蓝色笔迹保留颜色（学生写的字和印刷字要分得开）。
 */
export function enhanceMarks(img: Bgra): { img: Bgra; stats: EnhanceStats } {
  const { w, h, data } = img
  const { gw, gh, bg } = paperTiles(img)
  const out = new Uint8Array(data.length)
  let nRed = 0, nBlue = 0
  for (let y = 0; y < h; y++) {
    // 底色按块双线性插值，避免块与块之间出现台阶
    const fy = Math.min(gh - 1, Math.max(0, (y - TILE / 2) / TILE))
    const y0 = Math.floor(fy), y1 = Math.min(gh - 1, y0 + 1), ty = fy - y0
    for (let x = 0; x < w; x++) {
      const fx = Math.min(gw - 1, Math.max(0, (x - TILE / 2) / TILE))
      const x0 = Math.floor(fx), x1 = Math.min(gw - 1, x0 + 1), tx = fx - x0
      const i = (y * w + x) * 4
      const ch = (c: number) => {
        const a = bg[(y0 * gw + x0) * 3 + c] * (1 - tx) + bg[(y0 * gw + x1) * 3 + c] * tx
        const b = bg[(y1 * gw + x0) * 3 + c] * (1 - tx) + bg[(y1 * gw + x1) * 3 + c] * tx
        return Math.max(60, a * (1 - ty) + b * ty)
      }
      // BGRA：data[i] 蓝、i+1 绿、i+2 红
      const B = Math.min(255, data[i] * 255 / ch(0))
      const G = Math.min(255, data[i + 1] * 255 / ch(1))
      const R = Math.min(255, data[i + 2] * 255 / ch(2))
      const redness = R - Math.max(G, B)
      const blueness = B - Math.max(R, G)
      // 橙色、木纹（桌面）不算：红笔的绿和蓝差不多，橙色的绿明显比蓝高
      if (redness >= 10 && R > 90 && (G - B) < redness * 0.6) {
        nRed++
        const a = Math.min(1, (redness - 6) / 22)
        out[i] = Math.round(B * (1 - a) + 20 * a)
        out[i + 1] = Math.round(G * (1 - a) + 20 * a)
        out[i + 2] = Math.round(R * (1 - a) + 225 * a)
      } else {
        // 对比度：亮度 ≥ 205 当纸（变白），其余线性压暗
        const L = (R * 77 + G * 150 + B * 29) >> 8
        const k = L >= 205 ? 255 / Math.max(1, L) : Math.max(0, (L - 40)) / Math.max(1, L) * 1.0
        if (blueness >= 12) {
          nBlue++
          out[i] = Math.min(255, Math.round(B * Math.min(1, k + 0.15)))
          out[i + 1] = Math.min(255, Math.round(G * k))
          out[i + 2] = Math.min(255, Math.round(R * k))
        } else {
          const v = Math.min(255, Math.round(L * k))
          out[i] = v; out[i + 1] = v; out[i + 2] = v
        }
      }
      out[i + 3] = 255
    }
  }
  const n = w * h
  return { img: { w, h, data: out }, stats: { redPct: +(nRed / n * 100).toFixed(2), bluePct: +(nBlue / n * 100).toFixed(2) } }
}

// ───────────────────────── 遮住个人信息 ─────────────────────────

const LABEL_RE = /(姓\s*名|班\s*级|学\s*校|学\s*号|考\s*号|座\s*号|准考证)/

/**
 * 卷头「姓名 / 班级 / 学校 / 学号 / 考号」栏后面的手写内容要涂掉。
 * lines：已经转正的图上的识别结果（装订线里竖着写的标签也在里面，框是竖的）。
 * 横排标签：从标签起往右涂到 min(标签右边 + 0.28, 1)，高度放大到 1.8 倍；竖排标签：沿竖直方向往下涂。
 * 返回要涂的框（归一化坐标）。宁可多涂一点：涂掉的只是卷头空白处，不影响题目。
 */
export function privacyRects(lines: TextLine[], imgW: number, imgH: number): Box[] {
  const out: Box[] = []
  for (const l of lines) {
    const m = LABEL_RE.exec(l.text)
    if (!m) continue
    // 题目里也会出现「班级」「学校」这类词（如 What class are you in? 的中文提示）：只认很短的行，或以标签开头的行
    const t = l.text.trim()
    if (t.length > 14 && m.index > 2) continue
    const vertical = l.h * imgH > l.w * imgW * 1.5
    if (vertical) {
      const pad = l.w * 0.4
      out.push({ x: Math.max(0, l.x - pad), y: Math.max(0, l.y), w: Math.min(1, l.w * 1.8), h: Math.min(1 - l.y, Math.max(l.h, 0.22)) })
    } else {
      const padY = l.h * 0.4
      out.push({ x: Math.max(0, l.x), y: Math.max(0, l.y - padY), w: Math.min(1 - l.x, Math.max(l.w, 0.28)), h: Math.min(1, l.h * 1.8) })
    }
  }
  return out
}

/** 装订线上竖着印的单字（装 / 订 / 线 / 密 / 封，或「线内不要答题」） */
const BIND_CHAR_RE = /^[装订线密封内不要答题]$/

/**
 * 装订线：卷子左（或右）边那条竖线，线外是姓名、班级、学校栏，学生手写的名字就在那里。
 * 标签字往往认不出来（手写压在上面），但线上竖着印的「装、订、线」单字认得出来：同一竖列上有 ≥ 2 个，且在页面外侧 35% 以内，
 * 就把页面边缘到这条线之间整条涂掉。返回要涂的框。
 */
export function bindingStripRects(lines: TextLine[]): Box[] {
  const singles = lines.filter(l => BIND_CHAR_RE.test(l.text.trim()))
  const out: Box[] = []
  for (const side of ['left', 'right'] as const) {
    const cands = singles.filter(l => side === 'left' ? l.x + l.w < 0.35 : l.x > 0.65)
    let best: TextLine[] = []
    for (const a of cands) {
      const col = cands.filter(b => Math.abs((b.x + b.w / 2) - (a.x + a.w / 2)) < 0.03)
      if (col.length > best.length) best = col
    }
    if (best.length < 2) continue
    const cx = best.reduce((s, l) => s + l.x + l.w / 2, 0) / best.length
    if (side === 'left') out.push({ x: 0, y: 0, w: Math.min(0.35, cx + 0.01), h: 1 })
    else out.push({ x: Math.max(0.65, cx - 0.01), y: 0, w: 1 - Math.max(0.65, cx - 0.01), h: 1 })
  }
  return out
}

/**
 * 兜底：装订线上的字也认不出来时（照片斜、手写压字），把正文以外的左右页边整条涂掉——小学卷子的姓名栏都在页边或卷头。
 * 正文的左边界取「较长的行」里最靠左的起点（离群的一行跳过，防止桌面上零星认出的字把边界拉偏），右边界同理。
 */
export function outerMarginRects(lines: TextLine[]): Box[] {
  const body = lines.filter(l => l.text.trim().length >= 6)
  if (body.length < 8) return []
  const lefts = body.map(l => l.x).sort((a, b) => a - b)
  const rights = body.map(l => l.x + l.w).sort((a, b) => b - a)
  // 最靠左的那行和第二靠左的差得不远（< 0.03）才算正文，否则当作桌面上零星认出的字跳过；右边同理
  const lb = lefts[1] - lefts[0] < 0.03 ? lefts[0] : lefts[1]
  const rb = rights[0] - rights[1] < 0.03 ? rights[0] : rights[1]
  const L = lb - 0.012, R = rb + 0.012
  const out: Box[] = []
  if (L > 0.04) out.push({ x: 0, y: 0, w: L, h: 1 })
  if (R < 0.96) out.push({ x: R, y: 0, w: 1 - R, h: 1 })
  return out
}

/** 把框涂成浅灰（看得出这里被遮了，不像空白） */
export function paintRects(img: Bgra, rects: Box[], gray = 225): Bgra {
  const out = new Uint8Array(img.data)
  for (const r of rects) {
    const x0 = Math.max(0, Math.floor(r.x * img.w)), x1 = Math.min(img.w, Math.ceil((r.x + r.w) * img.w))
    const y0 = Math.max(0, Math.floor(r.y * img.h)), y1 = Math.min(img.h, Math.ceil((r.y + r.h) * img.h))
    for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
      const i = (y * img.w + x) * 4
      out[i] = gray; out[i + 1] = gray; out[i + 2] = gray; out[i + 3] = 255
    }
  }
  return { w: img.w, h: img.h, data: out }
}

// ───────────────────────── 裁剪 ─────────────────────────

export function cropBgra(img: Bgra, r: Box): Bgra {
  const x0 = Math.max(0, Math.floor(r.x * img.w)), x1 = Math.min(img.w, Math.ceil((r.x + r.w) * img.w))
  const y0 = Math.max(0, Math.floor(r.y * img.h)), y1 = Math.min(img.h, Math.ceil((r.y + r.h) * img.h))
  const W = Math.max(1, x1 - x0), H = Math.max(1, y1 - y0)
  const out = new Uint8Array(W * H * 4)
  for (let y = 0; y < H; y++) out.set(img.data.subarray(((y0 + y) * img.w + x0) * 4, ((y0 + y) * img.w + x0 + W) * 4), y * W * 4)
  return { w: W, h: H, data: out }
}

/** 识别结果里落在某个区域里的行，换算成区域内的坐标 */
export function linesInRect(lines: TextLine[], r: Box): TextLine[] {
  return lines
    .filter(l => l.x + l.w / 2 >= r.x && l.x + l.w / 2 <= r.x + r.w && l.y + l.h / 2 >= r.y && l.y + l.h / 2 <= r.y + r.h)
    .map(l => ({ ...l, x: (l.x - r.x) / r.w, y: (l.y - r.y) / r.h, w: l.w / r.w, h: l.h / r.h }))
}

// ───────────────────────── 照片质量 ─────────────────────────

export interface PhotoQuality {
  /** 每页的短边像素（拆页后） */
  pageShortSide: number
  /** small：每页短边 < 700，模型很可能看不清小字和细红笔 */
  level: 'ok' | 'small'
}

export function photoQuality(pageW: number, pageH: number): PhotoQuality {
  const s = Math.min(pageW, pageH)
  return { pageShortSide: s, level: s < 700 ? 'small' : 'ok' }
}

// ───────────────────────── 找红笔记号 ─────────────────────────

export interface MarkBox extends Box {
  /** 这个记号里红色像素的个数 */
  px: number
}

/**
 * 在 enhanceMarks 处理过的图上找老师的红笔记号（已经被染成鲜红）。
 * 做法：按 4×4 像素的格子标出「有红」的格子，格子连成片就是一个记号（笔画之间断开 ≤ 2 格也算同一个），
 * 太小的（< 12 个红像素，多半是压缩噪点）丢掉；挨得很近的记号合并。返回归一化坐标的框，按从上到下、从左到右排。
 */
export function findRedMarks(img: Bgra, minPx = 12): MarkBox[] {
  const { w, h, data } = img
  const C = 4, gw = Math.ceil(w / C), gh = Math.ceil(h / C)
  const cnt = new Uint16Array(gw * gh)
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y * w + x) * 4
    if (data[i + 2] > 110 && data[i + 2] - Math.max(data[i + 1], data[i]) > 40) cnt[Math.floor(y / C) * gw + Math.floor(x / C)]++
  }
  const on = (gx: number, gy: number) => gx >= 0 && gy >= 0 && gx < gw && gy < gh && cnt[gy * gw + gx] > 0
  const label = new Int32Array(gw * gh).fill(-1)
  const boxes: Array<{ x0: number; y0: number; x1: number; y1: number; px: number }> = []
  const R = 2
  for (let gy = 0; gy < gh; gy++) for (let gx = 0; gx < gw; gx++) {
    if (!on(gx, gy) || label[gy * gw + gx] >= 0) continue
    const id = boxes.length
    const b = { x0: gx, y0: gy, x1: gx, y1: gy, px: 0 }
    const stack = [gy * gw + gx]
    label[gy * gw + gx] = id
    while (stack.length) {
      const k = stack.pop()!
      const cx = k % gw, cy = (k - cx) / gw
      b.px += cnt[k]
      if (cx < b.x0) b.x0 = cx; if (cx > b.x1) b.x1 = cx; if (cy < b.y0) b.y0 = cy; if (cy > b.y1) b.y1 = cy
      for (let dy = -R; dy <= R; dy++) for (let dx = -R; dx <= R; dx++) {
        const nx = cx + dx, ny = cy + dy
        if (on(nx, ny) && label[ny * gw + nx] < 0) { label[ny * gw + nx] = id; stack.push(ny * gw + nx) }
      }
    }
    boxes.push(b)
  }
  let marks = boxes.filter(b => b.px >= minPx).map(b => ({ x: b.x0 * C / w, y: b.y0 * C / h, w: (b.x1 - b.x0 + 1) * C / w, h: (b.y1 - b.y0 + 1) * C / h, px: b.px }))
  // 挨得很近（间隙 < 1.5% 页宽）的合并：一个叉的两笔、「-2」的减号和数字
  const near = (a: MarkBox, b: MarkBox) => {
    const gx = Math.max(0, Math.max(a.x, b.x) - Math.min(a.x + a.w, b.x + b.w))
    const gy = Math.max(0, Math.max(a.y, b.y) - Math.min(a.y + a.h, b.y + b.h))
    return gx < 0.015 && gy < 0.015 * (w / h)
  }
  let changed = true
  while (changed) {
    changed = false
    outer: for (let i = 0; i < marks.length; i++) for (let j = i + 1; j < marks.length; j++) {
      if (!near(marks[i], marks[j])) continue
      const a = marks[i], b = marks[j]
      const x = Math.min(a.x, b.x), y = Math.min(a.y, b.y)
      marks[i] = { x, y, w: Math.max(a.x + a.w, b.x + b.w) - x, h: Math.max(a.y + a.h, b.y + b.h) - y, px: a.px + b.px }
      marks.splice(j, 1)
      changed = true
      break outer
    }
  }
  marks = marks.filter(m => m.px >= minPx * 2)
  return marks.sort((a, b) => (Math.abs(a.y - b.y) < 0.02 ? a.x - b.x : a.y - b.y))
}

/** 记号连同周围的题号一起截下来的范围：往左多留（题号、括号一般在记号左边），上下各留一行 */
export function markContext(m: Box, aspect: number): Box {
  const lineH = 0.035
  const x0 = Math.max(0, m.x - 0.22), x1 = Math.min(1, m.x + m.w + 0.12)
  const y0 = Math.max(0, m.y - lineH * aspect * 0 - 0.03), y1 = Math.min(1, m.y + m.h + 0.03)
  return { x: x0, y: y0, w: x1 - x0, h: y1 - y0 }
}
