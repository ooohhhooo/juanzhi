// 批改卷：横条结果合并去重、大题号归一、模型回复整理、切条计划、卷头名字。
import assert from 'node:assert/strict'
const { mergeItems, normSec, normNo, absY } = await import('../../src/main/grading/merge.ts')
const S = await import('../../src/main/grading/strips.ts')

// ───── 大题号写法 ─────
for (const v of ['三', '3', 'III', 'Ⅲ', '三、', '第三大题', 'III.', 'iii']) assert.equal(normSec(v), '3', v)
assert.equal(normSec('十'), '10'); assert.equal(normSec('十二'), '12'); assert.equal(normSec('Ⅳ'), '4'); assert.equal(normSec('IV'), '4'); assert.equal(normSec('Ⅹ'), '10')
assert.equal(normSec(''), ''); assert.equal(normSec('听力部分'), '听力部分')
assert.equal(normNo('(4)'), '4'); assert.equal(normNo('４.'), '4'); assert.equal(normNo(' 12 '), '12')

// ───── 合并 ─────
const mk = (o = {}) => ({ photo: 0, page: 0, col: 0, colX: [0, 1], stripY: [0, 0.22], sec: '三', no: '4', teacher: 'right', teacherEvidence: '', student: 'C', aiAnswer: 'C', aiSure: true, stem: 'abc', y: 0.8, note: '', ...o })
{
  // 同一题被相邻两条都读到（条 1 的 y=0.8 → 页面 0.176；条 2 从 0.16 开始，y=0.07 → 0.175）
  const a = mk()
  const b = mk({ stripY: [0.16, 0.38], y: 0.07, sec: 'III', no: '4.', stem: 'abcdef' })
  const m = mergeItems([a, b])
  assert.equal(m.length, 1); assert.equal(m[0].doubleRead, true); assert.equal(m[0].conflict, false)
  assert.equal(m[0].stem, 'abcdef'); assert.ok(Math.abs(m[0].absY - 0.1755) < 0.01)
}
{
  // 不一致：老师批改不同 → 取更悲观（错），标 conflict
  const a = mk({ teacher: 'right' }), b = mk({ stripY: [0.16, 0.38], y: 0.07, teacher: 'wrong' })
  const m = mergeItems([a, b])
  assert.equal(m.length, 1); assert.equal(m[0].conflict, true); assert.equal(m[0].teacher, 'wrong'); assert.equal(m[0].doubleRead, false)
}
{
  // 学生答案不一样也算不一致
  const m = mergeItems([mk({ student: 'C' }), mk({ stripY: [0.16, 0.38], y: 0.07, student: 'B' })])
  assert.equal(m[0].conflict, true)
  // 学生答案一边读得出一边读不出：不算矛盾（红笔一样），用读得出的补上
  const m2 = mergeItems([mk({ teacher: 'none', student: '?' }), mk({ stripY: [0.16, 0.38], y: 0.07, teacher: 'none', student: 'B' })])
  assert.equal(m2[0].conflict, false); assert.equal(m2[0].doubleRead, true); assert.equal(m2[0].student, 'B')
  // 判断题 √ 和 T 一致
  const m3 = mergeItems([mk({ student: '√', aiAnswer: 'T' }), mk({ stripY: [0.16, 0.38], y: 0.07, student: 'T', aiAnswer: '√' })])
  assert.equal(m3[0].doubleRead, true)
}
{
  // 不同大题的同号题不能合并；同一大题不同栏也不合并
  const m = mergeItems([mk({ sec: '二', no: '1' }), mk({ sec: '三', no: '1', y: 0.9 }), mk({ sec: '三', no: '1', col: 1, colX: [0.5, 1] })])
  assert.equal(m.length, 3)
  // 同大题同号但相隔很远（位置差 > 0.12）：不合并
  const far = mergeItems([mk({ no: '2', y: 0.1 }), mk({ no: '2', stripY: [0.5, 0.72], y: 0.1 })])
  assert.equal(far.length, 2)
}
{
  // 大题号为空：用同栏位置在前面最近的有大题号的题推断
  const a = mk({ sec: '五', no: '3', y: 0.2 })
  const b = mk({ sec: '', no: '4', y: 0.5 })
  const m = mergeItems([a, b])
  assert.equal(m[1].sec, '5')
  // b 读了两次（位置相近）
  const b2 = mk({ sec: '', no: '4', stripY: [0.08, 0.30], y: 0.14 })   // 0.08+0.14*0.22 = 0.1108，b 是 0.11
  const m2 = mergeItems([a, b, b2])
  assert.equal(m2.length, 2); assert.equal(m2[1].doubleRead, true); assert.equal(m2[1].sec, '5')
}
{
  // 排序：照片 → 页 → 栏 → 位置
  const m = mergeItems([mk({ page: 1, no: '1' }), mk({ col: 1, no: '9', colX: [0.5, 1] }), mk({ no: '2', y: 0.9 }), mk({ no: '1', y: 0.1 })])
  assert.deepEqual(m.map(i => `${i.page}/${i.col}/${i.no}`), ['0/0/1', '0/0/2', '0/1/9', '1/0/1'])
  assert.equal(absY({ y: null, stripY: [0, 1] }), null)
}

// ───── 模型回复整理 ─────
{
  const strips = [{ photo: 1, page: 0, col: 0, colX: [0, 0.5], stripY: [0, 0.22], label: '' }, { photo: 1, page: 0, col: 0, colX: [0, 0.5], stripY: [0.16, 0.38], label: '听力' }]
  const items = S.parseStripReply({ items: [
    { img: 1, sec: '一', no: '1', teacher: 'RIGHT', student: 'A', ai_answer: 'A', ai_sure: true, stem: 'x', y: 0.3 },
    { img: 2, no: 5, teacher: '勾', student: 3, y: 2 },
    { img: 9, no: '1' }, { no: '2' }, null
  ] }, strips)
  assert.equal(items.length, 2)
  assert.equal(items[0].teacher, 'right'); assert.equal(items[0].photo, 1); assert.equal(items[0].y, 0.3); assert.equal(items[0].aiSure, true)
  assert.equal(items[1].teacher, 'unclear'); assert.equal(items[1].no, '5'); assert.equal(items[1].student, '3'); assert.equal(items[1].y, null); assert.equal(items[1].secText, '听力')
  assert.deepEqual(S.parseStripReply({ nope: 1 }, strips), [])
  assert.deepEqual(S.boxOf({ colX: [0, 0.5], absY: 0.5 }), [0, 0.465, 0.5, 0.565]); assert.equal(S.boxOf({ colX: [0, 1], absY: null }), null)
  assert.equal(S.boxOf({ colX: [0, 1], absY: 0.01 })[1], 0)
  assert.equal(S.isListeningItem({ aiAnswer: '听力' }), true); assert.equal(S.isListeningItem({ aiAnswer: 'A', secText: '「一、听力 (Listening)」' }), true); assert.equal(S.isListeningItem({ aiAnswer: 'A', secText: '三、单选' }), false)
}

// ───── 小图第二套横条：只核对、不新增 ─────
{
  const a = mk({ no: '1', y: 0.5 })                                        // 第一套：第 1 题，页面 0.11
  const v1 = mk({ stripY: [0.08, 0.30], y: 0.14, no: '1', verifyOnly: true })   // 第二套读到同一题，一致 → 读了两次
  const v2 = mk({ stripY: [0.08, 0.30], y: 0.3, no: '11', verifyOnly: true })   // 把「(A)1.」读成 11：第一套没有 → 丢掉
  const v3 = mk({ stripY: [0.08, 0.30], y: 0.14, no: '1', sec: '', verifyOnly: true }) // 大题号读不出也能对上
  const m = mergeItems([v2, v1, a, v3])
  assert.equal(m.length, 1, '核对用的读法不新增题'); assert.equal(m[0].doubleRead, true); assert.equal(m[0].conflict, false)
  const c = mergeItems([mk({ no: '1', y: 0.5 }), mk({ stripY: [0.08, 0.30], y: 0.14, no: '1', teacher: 'wrong', verifyOnly: true })])
  assert.equal(c.length, 1); assert.equal(c[0].conflict, true, '两次红笔不一致 → 冲突'); assert.equal(c[0].teacher, 'wrong')
  assert.equal(mergeItems([mk({ no: '7', verifyOnly: true })]).length, 0, '只有核对读法时没有题')
  // 一次学生答案看不清、一次读出来：不算矛盾，用读出来的补上；AI 答案同理
  const f = mergeItems([mk({ no: '2', y: 0.5, student: '?', aiAnswer: '?' }), mk({ stripY: [0.08, 0.30], y: 0.14, no: '2', student: 'B', aiAnswer: 'B', verifyOnly: true })])
  assert.equal(f.length, 1); assert.equal(f[0].conflict, false); assert.equal(f[0].doubleRead, true); assert.equal(f[0].student, 'B'); assert.equal(f[0].aiAnswer, 'B')
  // 两次都读出来但不一样：矛盾
  const g = mergeItems([mk({ no: '2', y: 0.5, student: 'A' }), mk({ stripY: [0.08, 0.30], y: 0.14, no: '2', student: 'B', verifyOnly: true })])
  assert.equal(g[0].conflict, true)
}

// ───── 切条计划 ─────
{
  const line = (text, x, y, w = 0.4, h = 0.02) => ({ text, x, y, w, h })
  // 单栏：条高 22%、步长 16%：0, .16, .32, .48, .64, .80（.80+.22>1 → 到 1 结束）
  const one = Array.from({ length: 12 }, (_, i) => line(`${i + 1}. What is this thing`, 0.1, 0.05 + i * 0.07, 0.8)).concat([line('三、单项选择', 0.1, 0.30, 0.3)])
  const p = S.planStrips(one, 1000, 1400)
  assert.equal(p.length, 6); assert.deepEqual(p[0].colX, [0, 1]); assert.equal(p[5].stripY[1], 1)
  assert.ok(p[2].label.includes('三、单项选择'), '覆盖到标题的条带上大题文字'); assert.equal(p[0].label, '')
  // 两栏：中间有一条空白缝
  const two = []
  for (let i = 0; i < 12; i++) { two.push(line(`${i + 1}. Left question text`, 0.05, 0.05 + i * 0.07, 0.38)); two.push(line(`${i + 13}. Right question text`, 0.55, 0.05 + i * 0.07, 0.38)) }
  const q = S.planStrips(two, 1000, 1400)
  assert.equal(q.length, 12); assert.equal(q[0].col, 0); assert.equal(q[6].col, 1); assert.ok(q[0].colX[1] > 0.45 && q[0].colX[1] < 0.55)
  // 小图第二套：错开半格（0.08 起），最后一条到底，和第一套的条位置都不同
  const h = S.planStrips(one, 1000, 1400, S.STRIP_STEP / 2, true)
  assert.ok(h.every(x => x.verifyOnly === true) && p.every(x => !x.verifyOnly), '第二套标成只核对')
  assert.ok(Math.abs(h[0].stripY[0] - 0.08) < 1e-9); assert.equal(h[h.length - 1].stripY[1], 1)
  assert.ok(h.every(x => p.every(y => Math.abs(x.stripY[0] - y.stripY[0]) > 0.01)), '两套横条起点不重合')
}
// 遮挡区里的文字行不发给 AI
{
  const lines = [{ text: '张三', x: 0.1, y: 0.1, w: 0.1, h: 0.02 }, { text: '1. Hello', x: 0.5, y: 0.5, w: 0.2, h: 0.02 }]
  assert.deepEqual(S.dropMasked(lines, [{ x: 0, y: 0, w: 0.3, h: 0.2 }]).map(l => l.text), ['1. Hello'])
}

// ───── 卷头名字（只在本机建议学员用） ─────
{
  const L = (text, x, y, w, h = 0.02) => ({ text, x, y, w, h })
  assert.equal(S.nameHintFrom([L('姓名：张小明 班级：三年级二班', 0.1, 0.05, 0.6)]), '张小明')
  assert.equal(S.nameHintFrom([L('姓名', 0.1, 0.05, 0.06), L('李华', 0.2, 0.052, 0.08), L('班级', 0.4, 0.05, 0.06)]), '李华')
  assert.equal(S.nameHintFrom([L('姓名', 0.1, 0.05, 0.06), L('班级', 0.4, 0.05, 0.06)]), '')
  assert.equal(S.nameHintFrom([L('1. What is your name? 请写出姓名并回答问题的完整句子', 0.1, 0.3, 0.8)]), '')
  assert.equal(S.nameHintFrom([L('姓名 Tom', 0.1, 0.05, 0.2)]), 'Tom')
}
console.log('grading-merge.test ✓')
