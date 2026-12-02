// 批改卷 1.7 修复批：框不重叠、卷面分数、正确答案推断、讲解输入、小题号不合并、日期、并发数、兜底遮挡、批量失败原因。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { mkItem } from './helpers/grading.mjs'
import { inferRightAnswer, oppositeAnswer, rightAnswerOf, isValidYmd } from '../../src/shared/grading.ts'
import { layoutBoxes, parseStripMeta, readConcurrency, STRIPS_PER_CALL, summarizeErrors, topFallbackMask, FALLBACK_TOP } from '../../src/main/grading/strips.ts'
import { mergeItems, normNo } from '../../src/main/grading/merge.ts'
import { correctAnswerOf, studentAnswerText, wrongLines, fallbackExplain } from '../../src/main/grading/analyze-core.ts'

// R1：每次 3 条；并发数最少 4、最多 8
assert.equal(STRIPS_PER_CALL, 3)
assert.deepEqual([1, 4, 6, 20, NaN].map(readConcurrency), [4, 4, 6, 8, 4])

// R5：框不重叠
{
  const it = (absY, o = {}) => ({ photo: 0, page: 0, col: 0, colX: [0, 1], absY, ...o })
  const b = layoutBoxes([it(0.30), it(0.10), it(0.14), it(null), it(0.50)])
  assert.equal(b[3], null, '读不出位置的题没有框')
  const [b30, b10, b14, , b50] = b
  assert.ok(b10[3] <= 0.14 && b10[3] > 0.10, '下边界不越过下一题')
  assert.ok(b14[1] >= b10[3] - 1e-9, '上边界不压进上一题的框：' + JSON.stringify([b10, b14]))
  assert.ok(Math.abs(b14[3] - (0.14 + 0.08)) < 1e-9, '距离大时下边界 = y + 0.08')
  assert.ok(Math.abs(b30[1] - 0.28) < 1e-9, '上边界 = y - 0.02')
  assert.ok(Math.abs(b50[3] - 0.58) < 1e-9 && b50[0] === 0 && b50[2] === 1)
  // 任意相邻两框（同页同栏）不重叠
  const ys = [0.05, 0.07, 0.09, 0.2, 0.21, 0.5, 0.95, 0.99]
  const bs = layoutBoxes(ys.map(y => it(y)))
  for (let i = 1; i < bs.length; i++) assert.ok(bs[i][1] >= bs[i - 1][3] - 1e-9, `框 ${i} 压到了上一个：` + JSON.stringify([bs[i - 1], bs[i]]))
  for (const x of bs) assert.ok(x[3] <= 1 && x[1] >= 0 && x[3] > x[1])
  // 不同栏、不同页互不影响
  const c = layoutBoxes([it(0.10), it(0.11, { col: 1, colX: [0.5, 1] }), it(0.11, { page: 1 })])
  assert.ok(Math.abs(c[1][1] - 0.09) < 1e-9 && Math.abs(c[2][1] - 0.09) < 1e-9)
}

// R4：卷面分数
assert.deepEqual(parseStripMeta({ score_written: '92', full_score: 100 }), { score: '92', full: 100 })
assert.deepEqual(parseStripMeta({ score_written: 'A+', full_score: '120' }), { score: 'A+', full: 120 })
assert.deepEqual(parseStripMeta({ score_written: null, full_score: null }), { score: null, full: null })
assert.deepEqual(parseStripMeta({ score_written: 'null', full_score: -3 }), { score: null, full: null })
assert.deepEqual(parseStripMeta({ score_written: 88.5 }), { score: '88.5', full: null })
assert.deepEqual(parseStripMeta(null), { score: null, full: null })

// R2：正确答案推断
assert.equal(oppositeAnswer('√'), '×'); assert.equal(oppositeAnswer('✗'), '✓'); assert.equal(oppositeAnswer('T'), 'F'); assert.equal(oppositeAnswer('f'), 't')
assert.equal(oppositeAnswer('对'), '错'); assert.equal(oppositeAnswer('错误'), '正确'); assert.equal(oppositeAnswer('B'), null)
{
  const L = o => mkItem({ aiAnswer: '听力', isListening: true, ...o })
  assert.equal(inferRightAnswer(L({ studentAnswer: '√', verdict: 'wrong' })), '×', '判断题判错 = 反面')
  assert.equal(inferRightAnswer(L({ studentAnswer: '✗', verdict: 'wrong' })), '✓')
  assert.equal(inferRightAnswer(L({ studentAnswer: 'T', verdict: 'wrong', aiAnswer: '?' })), 'F')
  assert.equal(inferRightAnswer(L({ studentAnswer: 'T', verdict: 'right' })), 'T', '判对 = 学生答案')
  assert.equal(inferRightAnswer(L({ studentAnswer: 'B', verdict: 'right' })), 'B', '选择题判对 = 学生答案')
  assert.equal(inferRightAnswer(L({ studentAnswer: 'B', verdict: 'wrong' })), undefined, '选择题判错推不出')
  assert.equal(inferRightAnswer(L({ studentAnswer: '?', verdict: 'right' })), undefined, '看不清不推')
  assert.equal(inferRightAnswer(L({ studentAnswer: '', verdict: 'wrong' })), undefined)
  assert.equal(inferRightAnswer(L({ studentAnswer: '√', verdict: 'unknown' })), undefined)
  assert.equal(inferRightAnswer(mkItem({ studentAnswer: '√', aiAnswer: 'T', verdict: 'wrong' })), undefined, '有参考答案时不推，用参考答案')
  assert.equal(rightAnswerOf(mkItem({ studentAnswer: 'go', aiAnswer: 'goes', verdict: 'wrong' })), 'goes')
  assert.equal(rightAnswerOf(L({ studentAnswer: '×', verdict: 'wrong' })), '√')
  assert.equal(rightAnswerOf(L({ studentAnswer: 'B', verdict: 'wrong' })), '')
}

// R3：给讲解的数据
{
  const it = mkItem({ id: 7, studentAnswer: '✗', aiAnswer: '听力', isListening: true, verdict: 'wrong', rightAnswer: '√', stem: 'The boy has a dog.' })
  assert.equal(correctAnswerOf(it), '√')
  assert.ok(studentAnswerText(it).includes('学生写的“错”'))
  assert.ok(studentAnswerText({ ...it, studentAnswer: '√' }).includes('学生写的“对”'))
  assert.equal(studentAnswerText({ ...it, studentAnswer: '' }), '（没写）')
  assert.equal(studentAnswerText({ ...it, studentAnswer: '?' }), '（看不清）')
  assert.equal(studentAnswerText({ ...it, studentAnswer: 'B' }), 'B')
  const line = wrongLines([it], new Map(), '学员A001', [])
  assert.ok(line.includes('✗（学生写的“错”）') && line.includes('| √ |') && line.includes('听力'), line)
  const unk = mkItem({ studentAnswer: 'B', aiAnswer: '听力', isListening: true, verdict: 'wrong' })
  assert.ok(wrongLines([unk], new Map(), '学员A001', []).includes('（未知）'))
  const fb = fallbackExplain(it)
  assert.ok(!/没写出来|还没确认/.test(fb) && fb.includes('判断为“错”') && fb.includes('正确答案是「√」'), fb)
  const fb2 = fallbackExplain(unk)
  assert.ok(!/没写出来|还没确认|答案/.test(fb2) && fb2.includes('听'), fb2)
  const sys = fs.readFileSync('src/main/ai/prompts/p8_grade_explain.system.txt', 'utf8')
  assert.ok(sys.includes('不要写“答案还没确认”') && sys.includes('判断为错'))
}

// 小题号：括号里的子题号保留；同一横条里的相邻题不合并
assert.equal(normNo('12(1)'), '12(1)'); assert.equal(normNo('12（2）'), '12(2)'); assert.equal(normNo('(4)'), '4'); assert.equal(normNo('4.'), '4'); assert.equal(normNo('３'), '3')
{
  const mk = (o = {}) => ({ photo: 0, page: 0, col: 0, colX: [0, 1], stripY: [0, 0.22], sec: '三', no: '4', teacher: 'right', teacherEvidence: '', student: 'C', aiAnswer: 'C', aiSure: true, stem: 'abc', y: 0.8, note: '', ...o })
  assert.equal(mergeItems([mk({ no: '12(1)', y: 0.5 }), mk({ no: '12(2)', y: 0.6 })]).length, 2, '12(1) 和 12(2) 是两道题')
  assert.equal(mergeItems([mk({ no: '', y: 0.3 }), mk({ no: '', y: 0.4 }), mk({ no: '', y: 0.5 })]).length, 3, '同一条里没有题号的连续小题不合并')
  assert.equal(mergeItems([mk({ no: '4', y: 0.3 }), mk({ no: '4', y: 0.35 })]).length, 2, '同一条里同号的两个读法不合并')
  const cross = mergeItems([mk({ no: '12(1)' }), mk({ no: '12(1)', stripY: [0.16, 0.38], y: 0.07 })])
  assert.equal(cross.length, 1)
  assert.equal(cross[0].doubleRead, true, '不同横条读到同一题照样合并')
}

// 日期真实性
for (const d of ['2026-12-02', '2024-02-29', '2026-01-31']) assert.ok(isValidYmd(d), d)
for (const d of ['2026-13-45', '2026-02-30', '2023-02-29', '2026-00-10', '2026-12-00', '2026-1-1', '', 'abc']) assert.ok(!isValidYmd(d), d)

// 兜底遮挡、批量失败原因
assert.deepEqual(topFallbackMask(null), [{ x: 0, y: 0, w: 1, h: FALLBACK_TOP }])
assert.ok(topFallbackMask(0.5)[0].w < 0.52 && topFallbackMask(0.5)[0].h === 0.12)
assert.equal(summarizeErrors(['a', 'b']), 'a；b')
const many = summarizeErrors(['1', '2', '3', '4', '5', '6', '7'])
assert.ok(many.startsWith('1；2；3；4；5；') && many.includes('还有 2 份') && !many.includes('6；'))

console.log('grading-fixes.test ✓')
