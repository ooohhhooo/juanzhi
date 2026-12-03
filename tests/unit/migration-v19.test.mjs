// 迁移 v19（1.7.2）：去掉「老板版」报告。v18 的库里有老板版报告，升级后连同它的分段和变形题一起删掉，其他报告不受影响。
import assert from 'node:assert/strict'
import { migrations, newDb } from './helpers/db.mjs'

const ms = migrations()
assert.equal(ms.length, 19)
const { db } = newDb(':memory:', 18)
assert.equal(db.prepare('PRAGMA user_version').get().user_version, 18)

const addReport = (id, reader) => db.prepare("INSERT INTO reports (id, kind, markdown, title, reader) VALUES (?, 'report', ?, ?, ?)").run(id, `# ${id}`, id, reader)
addReport('b1', 'boss'); addReport('b2', 'boss'); addReport('p1', 'parent'); addReport('t1', 'teacher'); addReport('f1', 'full')
for (const id of ['b1', 'p1']) {
  db.prepare("INSERT INTO report_parts (report_id, part, markdown) VALUES (?, 'course_hint', 'x')").run(id)
  db.prepare('INSERT INTO report_variants (id, report_id, seq) VALUES (?, ?, 1)').run(`v-${id}`, id)
}

db.exec('BEGIN'); ms[18](db); db.exec('PRAGMA user_version = 19'); db.exec('COMMIT')
assert.equal(db.prepare('PRAGMA user_version').get().user_version, 19)
assert.deepEqual(db.prepare('SELECT id FROM reports ORDER BY id').all().map(r => r.id), ['f1', 'p1', 't1'], '老板版报告被删，其他读者的报告都在')
assert.deepEqual(db.prepare('SELECT report_id FROM report_parts').all().map(r => r.report_id), ['p1'], '老板版的分段被删')
assert.deepEqual(db.prepare('SELECT report_id FROM report_variants').all().map(r => r.report_id), ['p1'], '老板版的变形题被删')
db.exec('BEGIN'); ms[18](db); db.exec('COMMIT')   // 重复执行无害
assert.equal(db.prepare('SELECT COUNT(*) c FROM reports').get().c, 3)
console.log('migration-v19 ok')
