// 知识点 → 机构课程（course-hit）和卷子课程对标（buildCourseMap）。内存库 + 虚构课程。
import assert from 'node:assert/strict'
import { newDb, useTree } from './helpers/db.mjs'
import { mkItem } from './helpers/grading.mjs'
import { courseHitsFor, buildCourseMap, courseLine } from '../../src/main/grading/course-hit.ts'
import { createOutline } from '../../src/main/course/store.ts'

const { db } = newDb()
useTree(db, [['GR', null, '语法', 1], ['GR.PLU', 'GR', '名词复数', 2], ['GR.PAST', 'GR', '一般过去时', 2], ['GR.COMP', 'GR', '比较级', 2], ['RD', null, '阅读', 1], ['RD.DET', 'RD', '细节理解', 2]])
db.prepare("UPDATE kps SET plain = ? WHERE code = 'GR.PLU'").run('两个以上的东西，名字后面要变样')

// 没导入课程：空 Map；课程对标仍然返回每个知识点（courses 为空）
assert.equal(courseHitsFor(db, ['GR.PLU'], 'english').size, 0)
assert.equal(courseHitsFor(db, [], 'english').size, 0)
{
  const items = [mkItem({ id: 1, kpMain: 'GR.PLU', verdict: 'wrong' }), mkItem({ id: 2, kpMain: 'GR.PLU', kpSecondary: ['RD.DET'], verdict: 'right' }), mkItem({ id: 3, kpMain: 'GR.PAST', verdict: 'unknown' }), mkItem({ id: 4, kpMain: '', verdict: 'wrong' })]
  const rows = buildCourseMap(db, items, 'english')
  assert.deepEqual(rows.map(r => [r.kp, r.total, r.wrong, r.courses.length]), [['GR.PLU', 2, 1, 0], ['RD.DET', 1, 0, 0]], 'unknown 和没标知识点的不算')
  assert.equal(rows[0].kpName, '名词复数')
  assert.equal(rows[0].plain, '两个以上的东西，名字后面要变样')
}

const lesson = (seq, title) => ({ seq, noLabel: String(seq), title, theme: '', textbookRef: '', points: [{ kind: 'word', label: '词汇', text: 'w' }], raw: {} })
const mkOutline = (name, levels, extra = {}) => createOutline(db, { name, scene: 'org', termNote: '', sourceName: '', sourceHash: '', mapping: null, warnings: [], aiModel: '', status: 'active', levels, ...extra })
const o1 = mkOutline('示例体系 A', [{ name: '基础级', lessons: [lesson(1, 'Hello'), lesson(2, 'Plural'), lesson(3, 'Plural 2'), lesson(4, 'Plural 3'), lesson(5, 'Past')] }, { name: '进阶级', lessons: [lesson(1, 'Compare')] }])
const o2 = mkOutline('示例体系 B', [{ name: '入门级', lessons: [lesson(1, 'Plurals')] }])
const lid = Object.fromEntries(db.prepare('SELECT id, title, outline_id FROM course_lessons').all().map(r => [`${r.outline_id}:${r.title}`, r.id]))
const map = (oid, kp, title, state) => db.prepare("INSERT INTO course_kp_map (outline_id, kp_code, lesson_id, confidence, state) VALUES (?, ?, ?, 'medium', ?)").run(oid, kp, lid[`${oid}:${title}`], state)

// 全是建议的：最多 3 课，按 大纲 → 级别 → 课序
map(o1, 'GR.PLU', 'Plural 3', 'suggested'); map(o1, 'GR.PLU', 'Plural', 'suggested'); map(o1, 'GR.PLU', 'Plural 2', 'suggested'); map(o2, 'GR.PLU', 'Plurals', 'suggested')
// 有已确认的：只用已确认的；被否决的不算
map(o1, 'GR.PAST', 'Past', 'confirmed'); map(o2, 'GR.PAST', 'Plurals', 'suggested'); map(o1, 'GR.COMP', 'Compare', 'rejected')
{
  const m = courseHitsFor(db, ['GR.PLU', 'GR.PAST', 'GR.COMP', 'RD.DET'], 'english')
  const plu = m.get('GR.PLU')
  assert.equal(plu.length, 3)
  assert.deepEqual(plu.map(c => c.lessonTitle), ['Plural', 'Plural 2', 'Plural 3'], '4 条建议只取前 3，按课序')
  assert.deepEqual(m.get('GR.PAST').map(c => c.outlineName), ['示例体系 A'], '有已确认的就只用已确认的')
  assert.equal(m.get('GR.PAST')[0].lessonLabel, '第 1 课'.replace('1', '5'))
  assert.equal(m.get('GR.PAST')[0].levelName, '基础级')
  assert.equal(m.has('GR.COMP'), false, '被否决的不算')
  assert.equal(m.has('RD.DET'), false)
  assert.equal(courseLine(plu[0]), '示例体系 A · 基础级 · 第 2 课 Plural')
}
// 大纲停用后不算；别的学科不算；学校教材不算
{
  db.prepare('UPDATE course_outlines SET active = 0 WHERE id = ?').run(o1)
  const m = courseHitsFor(db, ['GR.PLU'], 'english')
  assert.deepEqual(m.get('GR.PLU').map(c => c.outlineName), ['示例体系 B'])
  assert.equal(courseHitsFor(db, ['GR.PLU'], 'math').size, 0)
  db.prepare("UPDATE course_outlines SET kind = 'textbook' WHERE id = ?").run(o2)
  assert.equal(courseHitsFor(db, ['GR.PLU'], 'english').size, 0)
  db.prepare("UPDATE course_outlines SET kind = 'course' WHERE id = ?").run(o2)
  db.prepare('UPDATE course_outlines SET active = 1 WHERE id = ?').run(o1)
}
// 课程对标：错的排前面，带课程
{
  const items = [mkItem({ id: 1, kpMain: 'RD.DET', verdict: 'right' }), mkItem({ id: 2, kpMain: 'GR.PLU', verdict: 'wrong' }), mkItem({ id: 3, kpMain: 'GR.PLU', verdict: 'half' })]
  const rows = buildCourseMap(db, items, 'english')
  assert.equal(rows[0].kp, 'GR.PLU')
  assert.equal(rows[0].wrong, 2)
  assert.equal(rows[0].courses.length, 3)
  assert.deepEqual(rows[1].courses, [])
}
// 老库没有课程表：不报错
{
  const old = { prepare() { throw new Error('no such table') } }
  assert.equal(courseHitsFor(old, ['GR.PLU'], 'english').size, 0)
}

console.log('grading-course-hit.test ✓')
