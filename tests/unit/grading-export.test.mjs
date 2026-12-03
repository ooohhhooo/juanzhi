// 批改卷导出：家长版 Word / 长图、续报报告 Word 都能生成文件，内容对，真名写进文件，话术不进文档。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import JSZip from 'jszip'
import mammoth from 'mammoth'
import { mkResult, mkItem, mkPaper, mkStudent, COURSE } from './helpers/grading.mjs'
import { parentMarkdown, exportParentDocx, exportParentPng, exportRenewalDocx, parentPngHtml, renewalMarkdown } from '../../src/main/grading/export.ts'

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'grading-export-'))
const text = async f => (await mammoth.extractRawText({ path: f })).value
const xmlOf = async f => (await JSZip.loadAsync(fs.readFileSync(f))).file('word/document.xml').async('string')

// ── 家长版 Word ──
{
  const f = path.join(dir, 'a', 'parent.docx')   // 目录不存在也要能写
  const r = mkResult()
  await exportParentDocx(r, f)
  const t = await text(f)
  assert.ok(t.includes('王小明') && t.includes('四年级期中') && t.includes('2026-11-20'), '标题：真名 + 考试名 + 日期')
  assert.ok(t.includes('名词复数错了两题'), '一句话总结')
  assert.ok(t.includes('孩子的答案：go') && t.includes('正确答案：goes'), '学生答案和正确答案')
  assert.ok(t.includes('She goes to school'), '讲解')
  assert.ok(t.includes('示例体系 A · 基础级 · 第 3 课 Plural'), '课程一句话')
  assert.ok(!t.includes('学员A001这次做得不错'), '话术不放进文档')
  assert.ok(!t.includes('GR.PLU'), '不出现知识点代码')
  // 举一反三：题目在前，答案和解析在分页符之后
  const xml = await xmlOf(f)
  assert.ok(xml.includes('<w:br w:type="page"/>') && !xml.includes('@@PAGE_BREAK@@'))
  const [before, after] = xml.split('<w:br w:type="page"/>')
  assert.ok(before.includes('Two ____ are here') || before.includes('Two ____ are on the table'))
  assert.ok(!before.includes('答案：boxes') && after.includes('答案：boxes') && after.includes('解析：'))
  // 没有真名时用代号；没有错题和练习也能生成
  const f2 = path.join(dir, 'parent2.docx')
  await exportParentDocx(mkResult({ student: mkStudent({ name: '' }), items: [mkItem({ id: 3, verdict: 'right', kpMain: 'RD.DET' })], weakKps: [], practice: [], summary: '', courseMap: [] }), f2)
  const t2 = await text(f2)
  assert.ok(t2.includes('学员A001') && t2.includes('没有错题'))
  assert.ok(!(await xmlOf(f2)).includes('w:type="page"'))
}

// ── 家长版长图：拼出的 HTML + 注入假渲染函数，不开 electron ──
{
  const r = mkResult()
  const html = parentPngHtml(r)
  assert.ok(html.includes('王小明') && html.includes('goes') && html.includes('名词复数') && html.includes('示例体系 A · 基础级 · 第 3 课 Plural'))
  assert.ok(!html.includes('学员A001这次做得不错'), '话术不进图')
  const evil = parentPngHtml(mkResult({ summary: '<script>alert(1)</script>' }))
  assert.ok(!evil.includes('<script>'), 'HTML 要转义')
  const many = parentPngHtml(mkResult({ items: Array.from({ length: 12 }, (_, i) => mkItem({ id: i + 1, no: String(i + 1) })) }))
  assert.ok(many.includes('还有 4 道错题'))
  const f = path.join(dir, 'b', 'parent.png')
  let got = ''
  await exportParentPng(r, f, async h => { got = h; return { png: Buffer.from([0x89, 0x50, 0x4e, 0x47]) } })
  assert.ok(got.includes('王小明'))
  assert.deepEqual([...fs.readFileSync(f)], [0x89, 0x50, 0x4e, 0x47])
}

// ── 续报报告 ──
{
  const r1 = mkResult({ paper: mkPaper({ id: 'p1', examDate: '2026-09-10', title: '开学测', scoreWritten: '70' }) })
  const r2 = mkResult({
    paper: mkPaper({ id: 'p2', examDate: '2026-11-20', title: '期中', scoreWritten: '86' }),
    items: [mkItem({ id: 1, verdict: 'right', kpMain: 'GR.PLU' }), mkItem({ id: 2, verdict: 'wrong', kpMain: 'GR.PRES3' })],
    weakKps: [{ kp: 'GR.PRES3', kpName: '他她它做的事', plain: '他 / 她后面的动词要加 s', wrongItems: [2], courses: [{ ...COURSE, lessonLabel: '第 5 课', lessonTitle: 'Past' }] }],
    courseMap: [{ kp: 'GR.PLU', kpName: '名词复数', plain: '', total: 1, wrong: 0, courses: [COURSE] }, { kp: 'GR.PRES3', kpName: '他她它做的事', plain: '', total: 1, wrong: 1, courses: [{ ...COURSE, lessonLabel: '第 5 课', lessonTitle: 'Past' }] }]
  })
  const states = [
    { kp: 'GR.PRES3', kpName: '他她它做的事', plain: '他 / 她后面的动词要加 s', history: [{ paperId: 'p1', examDate: '2026-09-10', right: 1, wrong: 0 }, { paperId: 'p2', examDate: '2026-11-20', right: 0, wrong: 1 }], state: 'weak' },
    { kp: 'GR.PLU', kpName: '名词复数', plain: '两个以上的东西，名字后面要变样', history: [{ paperId: 'p1', examDate: '2026-09-10', right: 0, wrong: 2 }, { paperId: 'p2', examDate: '2026-11-20', right: 1, wrong: 0 }], state: 'fixed' }
  ]
  const f = path.join(dir, 'renewal.docx')
  await exportRenewalDocx(mkStudent(), [r2, r1], states, f)   // 传入顺序乱也按日期排
  const t = await text(f)
  assert.ok(t.includes('王小明 · 续报报告'))
  assert.ok(t.includes('一共考了 2 次') && t.includes('2026-09-10到2026-11-20'))
  assert.ok(t.includes('分数变化：2026-09-10 70 → 2026-11-20 86'))
  assert.ok(t.includes('已经改正的知识点') && t.includes('名词复数：两个以上的东西，名字后面要变样'))
  assert.ok(t.includes('还要加强的知识点') && t.includes('对应课程：示例体系 A · 基础级 · 第 5 课 Past'))
  assert.ok(t.includes('孩子学校考的知识点在我们课程里的位置') && t.includes('示例体系 A · 基础级 · 第 3 课 Plural'))
  assert.ok(!t.includes('GR.PLU') && !t.includes('学员A001这次做得不错'))
  // 没有导入课程：提示
  const md = renewalMarkdown(mkStudent(), [mkResult({ courseMap: [{ kp: 'X', kpName: '某点', plain: '', total: 2, wrong: 1, courses: [] }] })], [])
  assert.ok(md.includes('导入机构课程后可以看到对应第几课'))
  assert.ok(md.includes('暂时没有以前错、后来对的知识点'))
  // 没有任何卷子也能生成
  const f3 = path.join(dir, 'renewal-empty.docx')
  await exportRenewalDocx(mkStudent({ name: '' }), [], [], f3)
  assert.ok((await text(f3)).includes('学员A001'))
}

fs.rmSync(dir, { recursive: true, force: true })
// ── 错题讲解四段（旧数据一整段话只写「错在哪儿」；口诀为空不写）──
{
  const four = JSON.stringify({ wrongAt: '孩子写 go，应是 goes', kp: '他她后面动词要变样', method: '先找谁做事再看动词', trick: '他她它动词加 s' })
  const r = mkResult({ items: [mkItem({ id: 1, sec: '5', no: '5', explain: four }), mkItem({ id: 2, sec: '', no: '6', explain: '旧版本的一整段话' }), mkItem({ id: 3, no: '7', explain: JSON.stringify({ wrongAt: 'a', kp: 'b', method: 'c', trick: '' }) })] })
  const md = parentMarkdown(r)
  assert.ok(md.includes('第五大题 · 第 5 题') && md.includes('错在哪儿：孩子写 go') && md.includes('知识点考察：他她后面') && md.includes('做题方法：先找谁') && md.includes('★ 口诀大招：他她它动词加 s'), md)
  assert.ok(md.includes('**第 6 题**') && md.includes('错在哪儿：旧版本的一整段话'), '旧数据照常显示，没有大题号只写第 6 题')
  assert.equal((md.match(/口诀大招/g) ?? []).length, 1, '口诀为空的不写')
  const html = parentPngHtml(r)
  assert.ok(html.includes('错在哪儿') && html.includes('★ 口诀大招') && (html.match(/口诀大招/g) ?? []).length === 1)
}

console.log('grading-export.test ✓')
