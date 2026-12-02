// 知识点状态（已改正 / 还要加强 / 一直掌握）和学情总览的计算（纯函数）。
import assert from 'node:assert/strict'
import { computeKpStates, computeOverview } from '../../src/main/grading/kp-state.ts'

const info = new Map([['A', { name: '名词复数', plain: '两个以上的东西要变样' }], ['B', { name: '读细节', plain: '' }]])
const R = (paperId, examDate, kp, verdict) => ({ paperId, examDate, kp, verdict })

// 以前错、最近一次全对 → fixed
{
  const s = computeKpStates([R('p1', '2026-09-01', 'A', 'wrong'), R('p2', '2026-11-01', 'A', 'right'), R('p2', '2026-11-01', 'A', 'right')], info)
  assert.equal(s.length, 1)
  assert.equal(s[0].state, 'fixed')
  assert.equal(s[0].kpName, '名词复数')
  assert.deepEqual(s[0].history.map(h => [h.paperId, h.right, h.wrong]), [['p1', 0, 1], ['p2', 2, 0]])
}
// 最近一次还有错 → weak（即使以前对过）；传入顺序乱也按考试日期排
{
  const s = computeKpStates([R('p2', '2026-11-01', 'A', 'wrong'), R('p1', '2026-09-01', 'A', 'right')], info)
  assert.equal(s[0].state, 'weak')
  assert.deepEqual(s[0].history.map(h => h.paperId), ['p1', 'p2'])
}
// 半对算错；从没错过 → ok
{
  const s = computeKpStates([R('p1', '2026-09-01', 'A', 'half'), R('p1', '2026-09-01', 'B', 'right'), R('p2', '2026-10-01', 'B', 'right')], info)
  assert.equal(s.find(x => x.kp === 'A').state, 'weak')
  assert.equal(s.find(x => x.kp === 'B').state, 'ok')
}
// unknown 不计：只有 unknown 的知识点不出现；最近一份只有 unknown 时，以上一份为准
{
  const s = computeKpStates([R('p1', '2026-09-01', 'A', 'wrong'), R('p2', '2026-11-01', 'A', 'unknown'), R('p2', '2026-11-01', 'B', 'unknown'), R('p3', '2026-11-01', '', 'wrong')], info)
  assert.deepEqual(s.map(x => x.kp), ['A'])
  assert.equal(s[0].state, 'weak')
  assert.equal(s[0].history.length, 1)
}
// 排序：weak 在前、fixed 次之、ok 最后；知识点没有登记名称时给通用名，不露代码
{
  const s = computeKpStates([R('p1', '2026-09-01', 'B', 'right'), R('p1', '2026-09-01', 'A', 'wrong'), R('p2', '2026-10-01', 'A', 'right'), R('p1', '2026-09-01', 'C', 'wrong')], info)
  assert.deepEqual(s.map(x => x.state), ['weak', 'fixed', 'ok'])
  assert.equal(s[0].kpName, '其他知识点')
  assert.equal(s[0].plain, '')
}
assert.deepEqual(computeKpStates([], info), [])

// ── 学情总览 ──
const O = (studentId, paperId, examDate, kp, verdict) => ({ studentId, paperId, examDate, kp, verdict })
const courseCalls = []
const courses = kps => { courseCalls.push(kps); return new Map([['A', [{ outlineId: 'o', outlineName: '体系', levelName: '基础级', lessonLabel: '第 1 课', lessonTitle: '' }]]]) }
{
  const rows = [
    // 本段（11-01 ~ 11-30，30 天）
    O('s1', 'p1', '2026-11-05', 'A', 'wrong'), O('s1', 'p1', '2026-11-05', 'A', 'right'), O('s1', 'p1', '2026-11-05', 'B', 'right'),
    O('s2', 'p2', '2026-11-20', 'A', 'wrong'), O('s2', 'p2', '2026-11-20', 'B', 'wrong'), O('s2', 'p2', '2026-11-20', 'B', 'unknown'),
    O('s3', 'p3', '2026-11-30', 'A', 'right'),
    // 前一段（10-02 ~ 10-31）
    O('s1', 'p0', '2026-10-10', 'A', 'wrong'), O('s1', 'p0', '2026-10-10', 'A', 'right'), O('s1', 'p0', '2026-10-10', 'A', 'right'), O('s1', 'p0', '2026-10-10', 'A', 'right'),
    // 更早，不算
    O('s1', 'px', '2026-08-10', 'B', 'wrong')
  ]
  const ov = computeOverview(rows, info, { from: '2026-11-01', to: '2026-11-30' }, courses)
  assert.equal(ov.studentCount, 3)
  assert.equal(ov.paperCount, 3)
  assert.equal(ov.from, '2026-11-01')
  assert.equal(ov.to, '2026-11-30')
  const a = ov.kps.find(k => k.kp === 'A')
  assert.equal(a.students, 3)
  assert.equal(a.wrongStudents, 2)
  assert.ok(Math.abs(a.wrongRate - 2 / 4) < 1e-9)
  assert.ok(Math.abs(a.prevWrongRate - 1 / 4) < 1e-9, '前一段：4 题错 1 题')
  assert.equal(a.courses.length, 1)
  const b = ov.kps.find(k => k.kp === 'B')
  assert.equal(b.students, 2)
  assert.equal(b.wrongStudents, 1)
  assert.ok(Math.abs(b.wrongRate - 1 / 2) < 1e-9, 'unknown 不计')
  assert.equal(b.prevWrongRate, null, '前一段没有 B 的数据')
  assert.deepEqual(b.courses, [])
  assert.deepEqual(ov.kps.map(k => k.kp), ['A', 'B'], '错过的学员数多的在前')
  assert.deepEqual(courseCalls[0], ['A', 'B'])
  assert.deepEqual(ov.byMonth.map(m => [m.month, m.papers]), [['2026-11', 3]])
  assert.ok(Math.abs(ov.byMonth[0].wrongRate - 3 / 6) < 1e-9)
}
// 跨月 + 取前 30 + 空数据
{
  const rows = []
  for (let i = 0; i < 40; i++) rows.push(O('s1', 'p1', '2026-10-31', `K${String(i).padStart(2, '0')}`, 'wrong'), O('s1', 'p2', '2026-11-01', `K${String(i).padStart(2, '0')}`, 'right'))
  const ov = computeOverview(rows, new Map(), { from: '2026-10-01', to: '2026-11-30' }, () => new Map())
  assert.equal(ov.kps.length, 30)
  assert.deepEqual(ov.byMonth.map(m => m.month), ['2026-10', '2026-11'])
  assert.equal(ov.byMonth[0].wrongRate, 1)
  assert.equal(ov.byMonth[1].wrongRate, 0)
  assert.equal(ov.kps[0].kpName, '其他知识点')
  const empty = computeOverview([], info, { from: '2026-11-01', to: '2026-11-30' }, () => new Map())
  assert.deepEqual([empty.studentCount, empty.paperCount, empty.kps.length, empty.byMonth.length], [0, 0, 0, 0])
}

console.log('grading-kp-state.test ✓')
