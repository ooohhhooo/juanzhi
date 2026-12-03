// 批改卷 1.7.2 界面纯函数：折算分数、答案对照（前后缀高亮）、用时文字。
import assert from 'node:assert/strict'
import { computeScore, scoreFromCounts, diffAnswer, secText, clock, kindOfItem } from '../../src/shared/grading-ui.ts'

const it = (verdict, source = 'both') => ({ verdict, source })

// 折算分：对 ÷ 已定对错的题；拿不准的不算；满分默认 100
{
  const r = computeScore([it('right'), it('right'), it('right'), it('wrong'), it('right', 'pending')], null)
  assert.equal(r.score, 75); assert.equal(r.full, 100); assert.deepEqual([r.right, r.wrong, r.unsure], [3, 1, 1])
  assert.equal(computeScore([it('right'), it('wrong')], 50).score, 25, '满分取卷面读到的')
  assert.equal(computeScore([it('right'), it('half')], 100).score, 75, '半对算半分、显示上算错')
  assert.equal(computeScore([it('unknown', 'pending')], null).score, null, '一道都没定：没有分数')
  // 点页边把一道对改成错：分数变低，差值是真实的
  const before = computeScore([it('right'), it('right'), it('right'), it('right')], null).score
  const after = computeScore([it('right'), it('right'), it('right'), it('wrong', 'human')], null).score
  assert.equal(after - before, -25)
}
assert.equal(scoreFromCounts({ right: 21, wrong: 3, half: 0 }, 100), 88)
assert.equal(scoreFromCounts({ right: 0, wrong: 0, half: 0 }, 100), null)
assert.equal(kindOfItem({ verdict: 'right', source: 'pending' }), 'unsure')
assert.equal(kindOfItem({ verdict: 'half', source: 'human' }), 'wrong')

// 答案对照：只高亮正确答案里和孩子不同的部分
assert.deepEqual(diffAnswer('go', 'goes'), { pre: 'go', diff: 'es', suf: '' })
assert.deepEqual(diffAnswer('A. go', 'B. goes'), { pre: 'B. go', diff: 'es', suf: '' }, '选项字母不参与比较')
assert.deepEqual(diffAnswer('watch', 'watches'), { pre: 'watch', diff: 'es', suf: '' })
assert.deepEqual(diffAnswer('', 'goes'), { pre: 'goes', diff: '', suf: '' }, '孩子没写：不高亮')
assert.deepEqual(diffAnswer('goes', 'goes'), { pre: 'goes', diff: '', suf: '' }, '一样：不高亮')
assert.deepEqual(diffAnswer('cat', 'dog'), { pre: '', diff: 'dog', suf: '' }, '完全不同：整个高亮')

assert.equal(secText(8), '8 秒'); assert.equal(secText(94), '1 分 34 秒')
assert.equal(clock(102_000), '1:42'); assert.equal(clock(5_000), '0:05')
console.log('grading-ui OK')
