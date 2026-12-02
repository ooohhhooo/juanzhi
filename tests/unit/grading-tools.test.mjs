// 助手的学员工具：student_list、student_report。只读、只返回代号、不返回真名；角色名单里只有辅导老师和教研有。
import assert from 'node:assert/strict'
import { newDb, useTree } from './helpers/db.mjs'
import { GRADING_DDL } from './helpers/grading.mjs'
import { studentList, studentReport } from '../../src/main/agent/tools/grading.ts'
import { ROLES } from '../../src/main/agent/roles.ts'
import { roleToolNames } from '../../src/main/agent/role-tools.ts'

const { db } = newDb()
const ctx = { db, sessionId: 'none' }
const run = async (t, args) => t.run(t.schema.parse(args), ctx)

// 角色：只有辅导老师和教研
for (const r of ROLES) {
  const names = roleToolNames(r)
  const has = names.includes('student_list') && names.includes('student_report')
  assert.equal(has, r.id === 'tutor' || r.id === 'research', `${r.id}`)
}
assert.equal(studentList.level, 'read')
assert.equal(studentReport.level, 'read')

// 还没有 v18 的表（老库）：不报错。测试库默认跑全部迁移，已经有这三张表，先删掉模拟老库
db.exec('DROP TABLE IF EXISTS grade_items; DROP TABLE IF EXISTS grade_papers; DROP TABLE IF EXISTS students;')
assert.ok((await run(studentList, {})).text.includes('还没有学员数据'))
assert.ok((await run(studentReport, { code: '学员A001' })).text.includes('还没有学员数据'))

db.exec(GRADING_DDL)
useTree(db, [['GR', null, '语法', 1], ['GR.PLU', 'GR', '名词复数', 2], ['GR.PRES3', 'GR', '三单', 2]])
db.prepare("UPDATE kps SET plain = '两个以上的东西，名字后面要变样' WHERE code = 'GR.PLU'").run()
db.prepare("INSERT INTO students (id, code, name, grade) VALUES ('s1', '学员A001', '王小明', 4), ('s2', '学员A002', '李小红', 5), ('s3', '学员A003', '', 3)").run()
const P = (id, sid, date, title, score, subject = 'english') => db.prepare("INSERT INTO grade_papers (id, student_id, subject, title, exam_date, score_written, status) VALUES (?, ?, ?, ?, ?, ?, 'done')").run(id, sid, subject, title, date, score)
P('p1', 's1', '2026-09-10', '开学测', '70'); P('p2', 's1', '2026-11-20', '期中', '86'); P('p3', 's2', '2026-10-01', '月考', '90'); P('m1', 's3', '2026-10-01', '数学', '60', 'math')
let seq = 0
const I = (pid, no, kp, verdict, mine = 'x', right = 'y') => db.prepare("INSERT INTO grade_items (paper_id, photo, page, seq, sec, no, stem, teacher_mark, student_answer, ai_answer, verdict, source, kp_main) VALUES (?, 0, 0, ?, '一', ?, ?, 'wrong', ?, ?, ?, 'both', ?)").run(pid, ++seq, no, `题干${no} She ____ to school`, mine, right, verdict, kp)
I('p1', '1', 'GR.PLU', 'wrong', 'tomatos', 'tomatoes'); I('p1', '2', 'GR.PRES3', 'right')
I('p2', '1', 'GR.PLU', 'right'); I('p2', '2', 'GR.PRES3', 'wrong', 'go', 'goes'); I('p2', '3', 'GR.PRES3', 'unknown')
I('p3', '1', 'GR.PLU', 'wrong')

{
  const r = await run(studentList, {})
  assert.ok(r.text.includes('学员A001') && r.text.includes('2 份卷子') && r.text.includes('最近考试 2026-11-20') && r.text.includes('4 年级'))
  assert.ok(r.text.includes('学员A002'))
  assert.ok(!r.text.includes('学员A003'), '只有数学卷的学员，在英语会话里不列出')
  assert.ok(!/王小明|李小红/.test(r.text), '不返回真名')
  assert.equal(r.count, 2)
}
{
  const r = await run(studentReport, { code: '学员A001' })
  assert.ok(!/王小明/.test(r.text), '不返回真名')
  assert.ok(r.text.includes('【还要加强】') && r.text.includes('【已经改正】'))
  assert.ok(/还要加强】\n- 三单/.test(r.text) && /已经改正】\n- 名词复数（两个以上的东西，名字后面要变样）/.test(r.text))
  assert.ok(r.text.includes('孩子写：go') && r.text.includes('正确：goes'))
  assert.ok(r.text.includes('孩子写：tomatos') && r.text.includes('正确：tomatoes'))
  assert.ok(!r.text.includes('GR.PLU'), '不出现知识点代码')
  assert.ok(r.text.indexOf('2026-11-20的批改卷') < r.text.indexOf('2026-09-10的批改卷'), '最近的卷子在前')
  const one = await run(studentReport, { code: '学员A001', papers: 1 })
  assert.ok(!one.text.includes('tomatos'), '只看最近 1 份')
  assert.ok(!r.text.includes('期中') && !r.text.includes('开学测'), '不输出考试名称，只有日期')
  assert.ok((await run(studentReport, { code: '学员A009' })).text.includes('没有代号是'))
  assert.ok((await run(studentReport, { code: '学员A003' })).text.includes('还没有分析过的卷子'))
}

// 真名 / 卷头名字抹成代号、不输出考试名称、只取 review / done 的卷子
{
  db.prepare("INSERT INTO students (id, code, name, grade) VALUES ('s4', '学员A004', '张三丰', 4)").run()
  db.prepare("INSERT INTO grade_papers (id, student_id, subject, title, exam_date, status, name_hint) VALUES ('q1', 's4', 'english', '张三丰期中卷', '2026-11-01', 'review', '赵云龙')").run()
  db.prepare("INSERT INTO grade_papers (id, student_id, subject, title, exam_date, status) VALUES ('q2', 's4', 'english', '失败的卷', '2026-11-05', 'failed')").run()
  db.prepare("INSERT INTO grade_papers (id, student_id, subject, title, exam_date, status) VALUES ('q3', 's4', 'english', '处理中的卷', '2026-11-06', 'reading')").run()
  const J = (pid, no, stem, mine, ai, verdict) => db.prepare("INSERT INTO grade_items (paper_id, photo, page, seq, sec, no, stem, teacher_mark, student_answer, ai_answer, verdict, source, kp_main) VALUES (?, 0, 0, ?, '一', ?, ?, 'wrong', ?, ?, ?, 'both', 'GR.PLU')").run(pid, ++seq, no, stem, mine, ai, verdict)
  J('q1', '1', '张三丰 likes tomatoes', '赵云龙', 'tomatoes', 'wrong')
  J('q1', '2', '听力判断', '√', '听力', 'wrong')
  J('q2', '1', '失败卷里的错题', 'zz', 'yy', 'wrong')
  J('q3', '1', '处理中卷里的错题', 'zz', 'yy', 'wrong')
  const r = await run(studentReport, { code: '学员A004' })
  assert.ok(!/张三丰|赵云龙/.test(r.text), '真名和卷头名字都换成代号：' + r.text)
  assert.ok(r.text.includes('学员A004 likes tomatoes'))
  assert.ok(!r.text.includes('期中卷') && !r.text.includes('2026-11-05') && !r.text.includes('失败卷里') && !r.text.includes('处理中卷里'), '失败 / 处理中的卷子不输出')
  assert.ok(r.text.includes('孩子写：√') && r.text.includes('正确：×'), '听力判断题判错，推出正确答案是反面')
}

console.log('grading-tools.test ✓')
