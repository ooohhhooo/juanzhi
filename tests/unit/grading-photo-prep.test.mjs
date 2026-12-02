// 批改卷照片预处理：全部用程序画的合成图和合成的文字行测，不用任何真实照片（真实照片里有孩子的名字，不能进仓库）。
import assert from 'node:assert/strict'
const P = await import('../../src/main/grading/photo-prep.ts')

// BGRA 画布
const canvas = (w, h, [r, g, b]) => { const data = new Uint8Array(w * h * 4); for (let i = 0; i < w * h; i++) { data[i * 4] = b; data[i * 4 + 1] = g; data[i * 4 + 2] = r; data[i * 4 + 3] = 255 } return { w, h, data } }
const px = (img, x, y) => { const i = (y * img.w + x) * 4; return { r: img.data[i + 2], g: img.data[i + 1], b: img.data[i], a: img.data[i + 3] } }
const set = (img, x, y, [r, g, b]) => { const i = (y * img.w + x) * 4; img.data[i] = b; img.data[i + 1] = g; img.data[i + 2] = r }
const fill = (img, x0, y0, x1, y1, c) => { for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) set(img, x, y, c) }
const L = (text, x, y, w, h = 0.02) => ({ text, x, y, w, h })

// ───── 旋转：像素和框一起转，且转回去是原样 ─────
{
  const img = canvas(6, 4, [255, 255, 255]); set(img, 1, 0, [255, 0, 0])   // 左上角附近一个红点
  for (const t of [1, 2, 3]) {
    const r = P.rotateBgra(img, t)
    assert.equal(r.w, t === 2 ? 6 : 4); assert.equal(r.h, t === 2 ? 4 : 6)
    // 红点在新图里的位置 = 框旋转后的位置
    const box = P.rotateBox({ x: 1 / 6, y: 0, w: 1 / 6, h: 1 / 4 }, t)
    const cx = Math.floor((box.x + box.w / 2) * r.w), cy = Math.floor((box.y + box.h / 2) * r.h)
    assert.deepEqual(px(r, cx, cy).r, 255); assert.equal(px(r, cx, cy).g, 0, `转 ${t} 次后红点位置和框对得上`)
  }
  const back = P.rotateBgra(P.rotateBgra(img, 1), 3)
  assert.deepEqual(Array.from(back.data), Array.from(img.data), '转 1 次再转 3 次回到原样')
  assert.deepEqual(Array.from(P.rotateBgra(P.rotateBgra(img, 2), 2).data), Array.from(img.data))
  assert.equal(P.rotateBgra(img, 0).data !== img.data, true, '转 0 次也是新数组，不改原图')
}

// ───── 转正：题号顺序 + 文字框形状 ─────
{
  const lines = Array.from({ length: 10 }, (_, i) => L(`${i + 1}. Choose the best answer`, 0.1, 0.05 + i * 0.08, 0.7))
  const up = P.decideRotation(lines, 1000, 1400)
  assert.equal(up.turns, 0); assert.equal(up.confidence, 'high')
  // 照片被转了 90 / 180 / 270 度拍：把正的框转过去，要能判回来
  for (const t of [1, 2, 3]) {
    const r = P.decideRotation(lines.map(l => P.rotateBox(l, t)), t === 2 ? 1000 : 1400, t === 2 ? 1400 : 1000)
    assert.equal((r.turns + t) % 4, 0, `转了 ${t} 次的照片要再转 ${(4 - t) % 4} 次，得到 ${r.turns}`)
  }
  // 线索太少：横的当正的，置信度低
  const few = P.decideRotation([L('Hello world and more', 0.1, 0.1, 0.5)], 1000, 1400)
  assert.equal(few.turns, 0); assert.equal(few.confidence, 'low')
  // 题号认法
  assert.equal(P.lineNumber('三、单项选择'), 2); assert.equal(P.lineNumber('Ⅲ. Read'), 2); assert.equal(P.lineNumber('(C)12. Hi'), 112); assert.equal(P.lineNumber('Hello'), null)
}

// ───── 拆页 ─────
{
  const two = []
  for (let i = 0; i < 10; i++) { two.push(L(`${i + 1}. Left page question text`, 0.04, 0.05 + i * 0.08, 0.4)); two.push(L(`${i + 11}. Right page question`, 0.55, 0.05 + i * 0.08, 0.4)) }
  const s = P.findSpreadSplit(two, 2000, 1400)
  assert.ok(s !== null && s > 0.45 && s < 0.55, `两页之间的空白处 ${s}`)
  assert.equal(P.findSpreadSplit(two, 1000, 1400), null, '竖幅照片不拆')
  const one = Array.from({ length: 12 }, (_, i) => L(`${i + 1}. A long line crossing the middle of page`, 0.05, 0.05 + i * 0.07, 0.9))
  assert.equal(P.findSpreadSplit(one, 2000, 1400), null, '文字横跨中间 → 单页')
  assert.equal(P.findSpreadSplit(two.slice(0, 4), 2000, 1400), null, '文字太少不拆')
}

// ───── 显出红笔：去阴影偏色，把淡红笔染成鲜红 ─────
{
  // 偏黄、左暗右亮的纸；一笔很淡的红（红 − 绿蓝只有 22）、一笔蓝（学生的字）、一笔黑（印刷）
  const img = canvas(160, 100, [220, 205, 170])
  fill(img, 0, 0, 80, 100, [180, 168, 140])              // 阴影
  fill(img, 100, 30, 130, 34, [212, 178, 148])            // 淡红笔（在亮处）：红色只比绿蓝高 20 多
  fill(img, 10, 60, 40, 64, [172, 140, 116])              // 淡红笔（在阴影里：整体更暗，红的程度一样）
  fill(img, 100, 70, 130, 74, [70, 90, 190])              // 蓝笔
  fill(img, 100, 10, 130, 14, [40, 40, 40])               // 黑字
  const { img: out, stats } = P.enhanceMarks(img)
  assert.ok(px(out, 5, 5).r > 240 && px(out, 5, 5).g > 240 && px(out, 5, 5).b > 240, '阴影里的纸变白')
  assert.ok(px(out, 150, 90).r > 240 && Math.abs(px(out, 150, 90).r - px(out, 150, 90).b) < 8, '偏黄的纸变白')
  const red = px(out, 115, 32)
  assert.ok(red.r > 190 && red.g < 80 && red.b < 80, `淡红笔被染成鲜红：${JSON.stringify(red)}`)
  const red2 = px(out, 25, 62)
  assert.ok(red2.r > 190 && red2.g < 100 && red2.b < 100, `阴影里的红笔也染红：${JSON.stringify(red2)}`)
  const blue = px(out, 115, 72)
  assert.ok(blue.b > blue.r + 20, `蓝笔保留蓝色：${JSON.stringify(blue)}`)
  const black = px(out, 115, 12)
  assert.ok(black.r < 60 && black.g < 60, `黑字保持黑：${JSON.stringify(black)}`)
  assert.ok(stats.redPct > 0.5 && stats.bluePct > 0.5, JSON.stringify(stats))
  assert.equal(img.data[(32 * 160 + 115) * 4 + 2], 212, "不改原图")
  // 没有红笔的图：不会凭空出现红
  const clean = P.enhanceMarks(canvas(80, 60, [230, 225, 215]))
  assert.equal(clean.stats.redPct, 0)
  // 橙色（木桌）不算红笔
  const wood = P.enhanceMarks((() => { const c = canvas(80, 60, [230, 225, 215]); fill(c, 20, 20, 60, 40, [225, 170, 110]); return c })())
  assert.equal(wood.stats.redPct, 0)
}

// ───── 找红笔记号 ─────
{
  const enhanced = canvas(200, 200, [255, 255, 255])
  fill(enhanced, 20, 20, 40, 24, [225, 20, 20]); fill(enhanced, 20, 28, 40, 32, [225, 20, 20])   // 同一个记号的两笔，挨得很近
  fill(enhanced, 150, 150, 170, 154, [225, 20, 20]); fill(enhanced, 150, 154, 154, 170, [225, 20, 20])
  set(enhanced, 100, 100, [225, 20, 20])   // 单个噪点
  const marks = P.findRedMarks(enhanced)
  assert.equal(marks.length, 2, JSON.stringify(marks))
  assert.ok(marks[0].y < marks[1].y, '从上到下排')
  const ctx = P.markContext(marks[1], 1)
  assert.ok(ctx.x <= marks[1].x && ctx.x + ctx.w >= marks[1].x + marks[1].w)
}

// ───── 遮个人信息 ─────
{
  // 横排标签：姓名 / 班级 / 学校 往右涂
  const lines = [L('姓名', 0.1, 0.05, 0.06), L('班级', 0.4, 0.05, 0.06), L('学校', 0.1, 0.09, 0.06), L('1. What is your name? 请写出班级和学校名称的句子', 0.1, 0.3, 0.8)]
  const r = P.privacyRects(lines, 1000, 1400)
  assert.equal(r.length, 3, '题目里碰巧有「班级」的长句不遮')
  assert.ok(r[0].w >= 0.28 && r[0].x === 0.1)
  // 竖排标签（装订线里竖着印）：沿竖直方向往下涂
  const v = P.privacyRects([{ text: '姓名', x: 0.03, y: 0.1, w: 0.02, h: 0.06 }], 1000, 1400)
  assert.equal(v.length, 1); assert.ok(v[0].h >= 0.22)
  // 装订线：同一竖列上有 ≥ 2 个「装订线」单字 → 左边整条涂掉
  const bind = P.bindingStripRects([L('装', 0.06, 0.2, 0.02), L('订', 0.06, 0.4, 0.02), L('线', 0.06, 0.6, 0.02), L('A', 0.5, 0.5, 0.02)])
  assert.equal(bind.length, 1); assert.equal(bind[0].x, 0); assert.ok(bind[0].w > 0.06 && bind[0].w < 0.35); assert.equal(bind[0].h, 1)
  assert.equal(P.bindingStripRects([L('装', 0.06, 0.2, 0.02)]).length, 0, '只有一个字不算装订线')
  // 页边：正文以外的左右页边
  const body = Array.from({ length: 10 }, (_, i) => L(`${i + 1}. A body line with enough length`, 0.2 + (i % 2) * 0.001, 0.05 + i * 0.08, 0.6))
  const m = P.outerMarginRects(body)
  assert.equal(m.length, 2); assert.ok(m[0].w > 0.17 && m[0].w < 0.2); assert.ok(m[1].x > 0.8)
  assert.deepEqual(P.outerMarginRects(body.slice(0, 3)), [], '文字太少不遮页边')
  // 涂灰
  const img = canvas(100, 100, [255, 255, 255])
  const painted = P.paintRects(img, [{ x: 0.1, y: 0.1, w: 0.2, h: 0.2 }], 200)
  assert.equal(px(painted, 15, 15).r, 200); assert.equal(px(painted, 50, 50).r, 255); assert.equal(px(img, 15, 15).r, 255, '不改原图')
}

// ───── 裁剪、区域内文字、照片大小 ─────
{
  const img = canvas(100, 50, [255, 255, 255]); fill(img, 50, 25, 100, 50, [0, 0, 255])
  const c = P.cropBgra(img, { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
  assert.equal(c.w, 50); assert.equal(c.h, 25); assert.equal(px(c, 0, 0).b, 255); assert.equal(px(c, 49, 24).r, 0)
  const inner = P.linesInRect([L('在里面', 0.6, 0.6, 0.1), L('在外面', 0.1, 0.1, 0.1)], { x: 0.5, y: 0.5, w: 0.5, h: 0.5 })
  assert.equal(inner.length, 1); assert.ok(Math.abs(inner[0].x - 0.2) < 1e-9)
  assert.equal(P.photoQuality(743, 465).level, 'small'); assert.equal(P.photoQuality(900, 1200).level, 'ok'); assert.equal(P.photoQuality(1000, 699).level, 'small')
}
console.log('grading-photo-prep.test ✓')
