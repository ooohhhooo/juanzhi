// 批改卷：定对错的规则（设计稿第三节第 4 步），每条分支一个用例；答案归一化。
import assert from 'node:assert/strict'
const { decideVerdict, normAnswer, sameAnswer, isUnreadable, RULES } = await import('../../src/main/grading/verdict.ts')

const base = { teacherMark: 'none', studentAnswer: 'C', aiAnswer: 'C', aiSure: true, isListening: false, photoSmall: false }
const d = o => decideVerdict({ ...base, ...o })

// ───── 归一化 ─────
assert.equal(normAnswer(' ( C ) '), 'c')
assert.equal(normAnswer('Ｃ．'), 'c')
assert.equal(normAnswer("Don't."), 'dont')
for (const t of ['√', '✓', '✔', 'T', 't', 'true', '对', '（对）']) assert.equal(normAnswer(t), '√', t)
for (const f of ['×', '✗', '✘', 'F', 'f', 'false', '错']) assert.equal(normAnswer(f), '×', f)
assert.ok(sameAnswer('√', 'T') && sameAnswer('✗', '错') && !sameAnswer('√', '×'))
assert.ok(sameAnswer('(B)', 'b') && sameAnswer('A, B', 'ab') && !sameAnswer('A', 'B'))
assert.ok(!sameAnswer('', ''), '两个空不算一致')
assert.ok(isUnreadable('?') && isUnreadable('？') && isUnreadable('看不清') && !isUnreadable('') && !isUnreadable('C'))

// ───── 笔试题：两个依据都在 ─────
assert.deepEqual(d({ teacherMark: 'right' }), { verdict: 'right', source: 'both', reviewReason: null })
assert.deepEqual(d({ teacherMark: 'none' }), { verdict: 'right', source: 'both', reviewReason: null }, '一致且没记号 → 对')
assert.deepEqual(d({ teacherMark: 'wrong', studentAnswer: 'B' }), { verdict: 'wrong', source: 'both', reviewReason: null })
// 判断题 √ / T 同一个
assert.equal(d({ studentAnswer: '√', aiAnswer: 'T', teacherMark: 'right' }).verdict, 'right')
assert.equal(d({ studentAnswer: '✗', aiAnswer: 'F', teacherMark: 'none' }).verdict, 'right')
// 冲突：一致但老师判错；不一致但老师判对 / 没记号 / 看不清
for (const c of [{ teacherMark: 'wrong' }, { teacherMark: 'unclear' }, { teacherMark: 'right', studentAnswer: 'B' }, { teacherMark: 'none', studentAnswer: 'B' }, { teacherMark: 'unclear', studentAnswer: 'B' }]) {
  assert.deepEqual(d(c), { verdict: 'unknown', source: 'pending', reviewReason: 'conflict' }, JSON.stringify(c))
}
// 学生答案读不出
// 学生答案看不清：红笔清楚就照红笔定（只凭红笔）；红笔不清楚才请人看；小图要两次一致
assert.deepEqual(d({ studentAnswer: '?', teacherMark: 'wrong' }), { verdict: 'wrong', source: 'mark', reviewReason: null })
assert.deepEqual(d({ studentAnswer: '?', teacherMark: 'right' }), { verdict: 'right', source: 'mark', reviewReason: null })
assert.equal(d({ studentAnswer: '?', teacherMark: 'none' }).reviewReason, 'answer_unclear')
assert.equal(d({ studentAnswer: '?', teacherMark: 'right', photoSmall: true }).reviewReason, 'answer_unclear')
assert.equal(d({ studentAnswer: '?', teacherMark: 'right', photoSmall: true, doubleRead: true }).source, 'mark')
// 学生没写：和 AI 答案不一致，老师判错 → 错
assert.equal(d({ studentAnswer: '', teacherMark: 'wrong' }).verdict, 'wrong')

// ───── 听力题 / AI 做不了：只看红笔 ─────
assert.deepEqual(d({ isListening: true, aiAnswer: '听力', teacherMark: 'right' }), { verdict: 'right', source: 'mark', reviewReason: null })
assert.deepEqual(d({ isListening: true, aiAnswer: '听力', teacherMark: 'wrong' }), { verdict: 'wrong', source: 'mark', reviewReason: null })
assert.deepEqual(d({ aiAnswer: '?', teacherMark: 'wrong', studentAnswer: '?' }), { verdict: 'wrong', source: 'mark', reviewReason: null }, 'AI 做不了时学生答案读不出也不要紧')
assert.deepEqual(d({ aiAnswer: '听力', teacherMark: 'none' }), { verdict: 'unknown', source: 'pending', reviewReason: 'mark_unclear' })
assert.deepEqual(d({ aiAnswer: '听力', teacherMark: 'unclear' }), { verdict: 'unknown', source: 'pending', reviewReason: 'mark_unclear' })
assert.equal(d({ isListening: true, aiAnswer: 'C', teacherMark: 'right' }).source, 'mark', '听力题即使 AI 给了答案也只看红笔')

// ───── 照片太小：只靠红笔的转请人看，both 保留 ─────
assert.deepEqual(d({ aiAnswer: '听力', teacherMark: 'right', photoSmall: true }), { verdict: 'unknown', source: 'pending', reviewReason: 'photo_small' })
assert.equal(d({ teacherMark: 'right', photoSmall: true }).source, 'both')
// 小图但被两条横条读到且两次一致：只凭红笔也能自动定；两次不一致按冲突请人看
assert.deepEqual(d({ aiAnswer: '听力', teacherMark: 'right', photoSmall: true, doubleRead: true }), { verdict: 'right', source: 'mark', reviewReason: null })
assert.deepEqual(d({ aiAnswer: '听力', teacherMark: 'wrong', photoSmall: true, doubleRead: true }), { verdict: 'wrong', source: 'mark', reviewReason: null })
assert.equal(d({ aiAnswer: '听力', teacherMark: 'right', photoSmall: true, doubleRead: true, mergeConflict: true }).reviewReason, 'reads_differ')
assert.equal(d({ aiAnswer: '听力', teacherMark: 'unclear', photoSmall: true, doubleRead: true }).reviewReason, 'mark_unclear')
assert.equal(d({ aiAnswer: '听力', teacherMark: 'none', photoSmall: true }).reviewReason, 'mark_unclear', '本来就要看的保留原因')

// ───── 合并时两次读不一致 ─────
assert.deepEqual(d({ mergeConflict: true, teacherMark: 'wrong' }), { verdict: 'unknown', source: 'pending', reviewReason: 'reads_differ' }, '两次读法不一样：不定、不给建议')
assert.deepEqual(d({ mergeConflict: true, teacherMark: 'right' }), { verdict: 'unknown', source: 'pending', reviewReason: 'reads_differ' })

// ───── 可调规则 ─────
{
  RULES.unsureAiFallsBackToMark = true
  assert.equal(d({ aiSure: false, teacherMark: 'right' }).source, 'mark')
  RULES.unsureAiFallsBackToMark = false
  assert.equal(d({ aiSure: false, teacherMark: 'right' }).source, 'both')
  RULES.photoSmallMarkToPending = false
  assert.equal(d({ aiAnswer: '听力', teacherMark: 'right', photoSmall: true }).source, 'mark')
  RULES.photoSmallMarkToPending = true
}
console.log('grading-verdict.test ✓')
