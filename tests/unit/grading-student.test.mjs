// 批改卷：学员代号生成、统计、真名替换、迁移 v18 的表结构、数据包不带学员。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { newDb } from './helpers/db.mjs'
const { nextStudentCode, countItems, nameForDisplay } = await import('../../src/main/grading/student-code.ts')

// ───── 代号 ─────
assert.equal(nextStudentCode([]), '学员A001')
assert.equal(nextStudentCode(['学员A001', '学员A002']), '学员A003')
assert.equal(nextStudentCode(['学员A001', '学员A007', '张三']), '学员A008', '取最大号 + 1，改过的名字不影响')
assert.equal(nextStudentCode(['学员A999']), '学员A1000')
assert.equal(nextStudentCode(new Set(['学员A002'])), '学员A003')
{
  const used = []
  for (let i = 0; i < 25; i++) used.push(nextStudentCode(used))
  assert.equal(new Set(used).size, 25, '连续生成不重复')
}

// ───── 统计 ─────
assert.deepEqual(countItems([]), { total: 0, right: 0, wrong: 0, half: 0, unknown: 0, pending: 0 })
assert.deepEqual(countItems([
  { verdict: 'right', source: 'both' }, { verdict: 'wrong', source: 'mark' }, { verdict: 'half', source: 'human' },
  { verdict: 'unknown', source: 'pending' }, { verdict: 'wrong', source: 'pending' }
]), { total: 5, right: 1, wrong: 2, half: 1, unknown: 1, pending: 2 })

// ───── 真名替换（只用于显示） ─────
assert.equal(nameForDisplay('学员A001 这次考得不错，学员A001 加油', '学员A001', '小明'), '小明 这次考得不错，小明 加油')
assert.equal(nameForDisplay('学员A001 加油', '学员A001', ''), '学员A001 加油')
assert.equal(nameForDisplay('学员A001 加油', '学员A001', '  '), '学员A001 加油')

// ───── 迁移 v18：三张表、索引、级联、代号唯一 ─────
{
  const { db } = newDb()
  const cols = t => db.prepare(`PRAGMA table_info(${t})`).all().map(r => r.name)
  assert.deepEqual(cols('students'), ['id', 'code', 'name', 'grade', 'school', 'note', 'created_at'])
  assert.ok(cols('grade_papers').includes('name_hint') && cols('grade_papers').includes('analysis_json') && cols('grade_papers').includes('photo_small'))
  assert.ok(['box_json', 'kp_secondary_json', 'double_read', 'review_reason'].every(c => cols('grade_items').includes(c)))
  const idx = db.prepare("SELECT name FROM sqlite_master WHERE type = 'index'").all().map(r => r.name)
  assert.ok(idx.includes('idx_grade_items_paper') && idx.includes('idx_grade_papers_student'))
  db.prepare("INSERT INTO students (id, code) VALUES ('s1', '学员A001')").run()
  assert.throws(() => db.prepare("INSERT INTO students (id, code) VALUES ('s2', '学员A001')").run(), '代号唯一')
  db.prepare("INSERT INTO grade_papers (id, student_id, exam_date) VALUES ('p1', 's1', '2026-12-01')").run()
  db.prepare("INSERT INTO grade_items (paper_id, photo, page, seq, teacher_mark, verdict, source) VALUES ('p1', 0, 0, 0, 'right', 'right', 'both')").run()
  db.prepare("DELETE FROM students WHERE id = 's1'").run()
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grade_papers').get().n, 0, '删学员连带删卷子')
  assert.equal(db.prepare('SELECT COUNT(*) AS n FROM grade_items').get().n, 0, '删卷子连带删题')
}

// ───── 数据包不带学员、卷子和题（真名只在本机） ─────
{
  const src = fs.readFileSync('src/main/pack/exporter.ts', 'utf8')
  for (const t of ['students', 'grade_papers', 'grade_items']) assert.ok(src.includes(`'${t}'`), `${t} 要在导出数据包时清空`)
}

// ───── 提示词登记 ─────
{
  const r = await import('../../src/main/ai/prompt-rules.ts')
  assert.ok(r.isPromptKey('p8_grade_strip.system') && r.isPromptKey('p8_grade_strip.user'))
  assert.ok(r.PROMPT_IDS_ALL.includes('p8_grade_strip'))
  assert.ok(r.promptProblem('p8_grade_strip.system', '没有那个关键字样'), 'system 里必须有 JSON 字样')
  assert.equal(r.promptProblem('p8_grade_strip.system', '只输出 JSON'), null)
  const sys = fs.readFileSync('src/main/ai/prompts/p8_grade_strip.system.txt', 'utf8')
  assert.ok(/"y"/.test(sys) && /连线题/.test(sys) && /不要输出任何人名/.test(sys), '提示词要有 y、图片题、不输出人名')
  assert.ok(sys.includes('判断题里学生自己在括号里写的'), '原有规则没有被删')
}
console.log('grading-student.test ✓')
