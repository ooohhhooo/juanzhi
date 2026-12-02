// 助手里的批改卷学员：老师打的真名发给 AI 前换成代号；AI 回答里的代号显示时换回真名。
import assert from 'node:assert/strict'
const N = await import('../../src/main/agent/names.ts')

// 没注册学员：原样
assert.equal(N.maskStudents('王小明最近怎么样'), '王小明最近怎么样')
assert.equal(N.restoreStudents('学员A001 还要加强'), '学员A001 还要加强')

N.initStudentNames(() => [
  { code: '学员A001', name: '王小明' }, { code: '学员A002', name: '小明' }, { code: '学员A0010', name: '李雷' },
  { code: '学员A003', name: '' }, { code: '学员A004', name: '甲' }   // 没名字、单字名不参与替换
])
assert.equal(N.maskStudents('王小明和小明这次谁错得多？'), '学员A001和学员A002这次谁错得多？', '长名字先换')
assert.equal(N.restoreStudents('学员A001 错 3 题，学员A0010 全对，学员A003 没卷子'), '王小明 错 3 题，李雷 全对，学员A003 没卷子', '长代号先换')
assert.equal(N.maskStudents('甲同学'), '甲同学')
// 会话还原（没有数据集时也会换学员代号）
assert.equal(N.restoreNames('no-such-session', '学员A002 已经改正'), '小明 已经改正')
assert.deepEqual(N.restoreDeep('no-such-session', { a: ['学员A001'], b: 1 }), { a: ['王小明'], b: 1 })
// 读库出错：当没有学员
N.initStudentNames(() => { throw new Error('no table') })
assert.equal(N.maskStudents('王小明'), '王小明')
console.log('grading-agent-names ok')
