// 批改卷分析（analyze.ts）：假模型，不联网。校验输出、知识点代码过滤、真名不外发、重试、分批、没有错题、refreshTexts。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseExplain, encodeExplain, itemTitle, cnNumber } from '../../src/shared/grading.ts'
import { explainPartsOf, ExplainOutSchema } from '../../src/main/grading/analyze-core.ts'
import { mkItem, COURSE } from './helpers/grading.mjs'
import { analyzePaper, refreshTexts, EXPLAIN_BATCH } from '../../src/main/grading/analyze.ts'
import { chunkBySection, cleanPractice, cleanTags, clipText, stripCodes, KpOutSchema } from '../../src/main/grading/analyze-core.ts'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
const promptFile = (id, part) => fs.readFileSync(path.join(root, 'src/main/ai/prompts', `${id}.${part}.txt`), 'utf8').replace(/\s+$/, '')

const KPS = new Set(['GR.PLU', 'GR.PRES3', 'RD.DET'])
const KP_INFO = new Map([['GR.PLU', { name: '名词复数', plain: '两个以上的东西，名字后面要变样' }], ['GR.PRES3', { name: '他她它做的事', plain: '他 / 她后面的动词要加 s' }], ['RD.DET', { name: '读细节', plain: '' }]])

/** 假依赖：script 是 { kind: [返回内容, ...] }（每调用一次取下一个；函数则现算）；记录所有发出的消息 */
function fakeDeps(script, { courses = true } = {}) {
  const calls = []
  return {
    calls,
    async call(kind, messages, o) {
      calls.push({ kind, messages, paperId: o.paperId })
      const q = script[kind]
      const r = typeof q === 'function' ? q(messages, calls.filter(c => c.kind === kind).length) : q.shift()
      if (r instanceof Error) throw r
      return typeof r === 'string' ? r : JSON.stringify(r)
    },
    prompt: (id, part) => promptFile(id, part),
    taxonomy: () => ({ kps: KPS, qtypes: new Set(['CHOICE', 'BLANK', 'OTHER']), treeText: 'GR.PLU | 语法/名词复数 | 3 | | 两个以上…\nGR.PRES3 | 语法/三单 | 4 | | …', qtypeText: 'CHOICE | 选择题 |\nBLANK | 填空题 |' }),
    kpInfo: codes => new Map(codes.filter(c => KP_INFO.has(c)).map(c => [c, KP_INFO.get(c)])),
    courseHits: codes => new Map(courses ? codes.filter(c => c === 'GR.PLU').map(c => [c, [COURSE]]) : [])
  }
}
const ctx = (extra = {}) => ({ signal: new AbortController().signal, onProgress: () => {}, ...extra })
const base = () => ({
  paperId: 'p1', subject: 'english', grade: 4, studentCode: '学员A001',
  items: [
    mkItem({ id: 1, sec: '一', no: '1', stem: 'She ____ to school every day.', studentAnswer: 'go', aiAnswer: 'goes', verdict: 'wrong' }),
    mkItem({ id: 2, sec: '一', no: '2', stem: 'I have two ____.', studentAnswer: 'tomatos', aiAnswer: 'tomatoes', verdict: 'wrong' }),
    mkItem({ id: 3, sec: '二', no: '1', stem: 'Look at the cat.', studentAnswer: 'B', aiAnswer: 'B', verdict: 'right', teacherMark: 'right' }),
    mkItem({ id: 4, sec: '二', no: '2', stem: 'Is it a dog?', studentAnswer: '?', aiAnswer: '听力', verdict: 'unknown', isListening: true, teacherMark: 'unclear' })
  ]
})
const kpAnswer = { items: [
  { id: 1, kp: 'GR.PRES3', kp2: ['XX.NOT_IN_TREE'], qtype: 'BLANK' },
  { id: 2, kp: 'XX.BAD', kp2: ['GR.PLU', 'GR.PLU'], qtype: 'NOPE' },
  { id: 3, kp: 'RD.DET', kp2: [], qtype: 'CHOICE' },
  { id: 4, kp: 'RD.DET', qtype: 'CHOICE' },
  { id: 99, kp: 'GR.PLU' }
] }
const explainAnswer = {
  explain: [{ id: 1, wrongAt: '孩子写了 go，应该是 goes。例：He plays ball.', kp: '她、他做的事，动词后面要加 s', method: '先找谁在做事，再看动词要不要变样', trick: '他她它，动词加 s' }, { id: 4, text: '这题不是错题，不该有讲解' }],
  practice: [
    { kp: 'GR.PRES3', questions: [
      { q: 'He ____ football every day.', options: ['play', 'plays', 'playing'], answer: 'B', why: '他后面的动词加 s。' },
      { q: 'She ____ to school every day.', options: ['go', 'goes'], answer: 'goes', why: '照抄了原题，应该被丢掉' },
      { q: 'My mom ____ tea.', options: ['drink', 'drinks'], answer: 'drinked', why: '答案不在选项里，应该被丢掉' }
    ] },
    { kp: 'GR.PLU', questions: [{ q: 'Two ____ are here.', options: [], answer: 'boxes', why: 'box 加 es。' }] },
    { kp: 'RD.DET', questions: [{ q: '这个知识点不是薄弱点，应该被丢掉', options: [], answer: 'x', why: '' }] }
  ],
  parentMessage: '学员A001这次基础不错，做对了不少。主要有两处要加强：GR.PRES3 的小问题和复数。我们的机构课程里有对应的内容，可以专门练一练。',
  summary: '主要错在他她做的事要加 s 和复数。'
}

// ── 完整流程 ──
{
  const deps = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-explain': [explainAnswer] })
  const progress = []
  const out = await analyzePaper(base(), ctx({ onProgress: m => progress.push(m) }), deps)
  assert.deepEqual(deps.calls.map(c => c.kind), ['grade-kp', 'grade-explain'])
  assert.ok(progress.length >= 2)
  assert.equal(deps.calls[0].paperId, 'p1')
  // 每道输入的题都有输出（没有多出 id 99），代码不在树里的丢掉
  assert.deepEqual(out.items.map(i => i.id), [1, 2, 3, 4])
  const it = Object.fromEntries(out.items.map(i => [i.id, i]))
  assert.deepEqual([it[1].kpMain, it[1].kpSecondary, it[1].qtype], ['GR.PRES3', [], 'BLANK'])
  assert.deepEqual([it[2].kpMain, it[2].kpSecondary, it[2].qtype], ['GR.PLU', [], ''], '主知识点不在树里 → 次知识点顶上；题型不在表里 → 空')
  assert.deepEqual([it[3].kpMain, it[3].qtype], ['RD.DET', 'CHOICE'])
  // 讲解只给错题；漏了的用保底句；不给对题 / 待定题
  assert.deepEqual(parseExplain(it[1].explain), { wrongAt: '孩子写了 go，应该是 goes。例：He plays ball.', kp: '她、他做的事，动词后面要加 s', method: '先找谁在做事，再看动词要不要变样', trick: '他她它，动词加 s' }, '新格式：四段都存下来')
  assert.ok(parseExplain(it[2].explain).wrongAt.includes('tomatoes'), 'AI 漏了第 2 题的讲解，用程序保底句')
  assert.deepEqual([parseExplain(it[2].explain).kp, parseExplain(it[2].explain).trick], ['', ''], '保底只有「错在哪儿」')
  assert.equal(it[3].explain, '')
  assert.equal(it[4].explain, '')
  // weakKps：待定题不算错题；带白话和课程
  assert.deepEqual(out.weakKps.map(w => [w.kp, w.wrongItems]), [['GR.PLU', [2]], ['GR.PRES3', [1]]].sort((a, b) => a[0].localeCompare(b[0])))
  assert.equal(out.weakKps.find(w => w.kp === 'GR.PLU').courses[0].lessonLabel, '第 3 课')
  assert.equal(out.weakKps.find(w => w.kp === 'GR.PRES3').plain, '他 / 她后面的动词要加 s')
  // 举一反三：字母答案换成选项原文；照抄原题、答案不在选项里的、非薄弱知识点的都丢掉
  assert.deepEqual(out.practice.map(p => p.kp).sort(), ['GR.PLU', 'GR.PRES3'])
  const p3 = out.practice.find(p => p.kp === 'GR.PRES3')
  assert.equal(p3.questions.length, 1)
  assert.equal(p3.questions[0].answer, 'plays')
  // 话术里不能留知识点代码
  assert.ok(!/GR\.PRES3/.test(out.parentMessage), out.parentMessage)
  assert.ok(out.parentMessage.length <= 200 && out.summary.length <= 50)
  // 发给 AI 的消息：模板占位符都填完了；待定题不在「错题」表里；代号在、没有真名
  for (const c of deps.calls) for (const m of c.messages) assert.ok(!/\{\{[A-Z_]+\}\}/.test(m.content), `${c.kind} 里有没填的占位符：${m.content.match(/\{\{[A-Z_]+\}\}/)}`)
  const ex = deps.calls[1].messages
  assert.ok(ex[1].content.includes('学员A001'))
  const wrongTable = /【错题】[\s\S]*?\n列：[^\n]*\n([\s\S]*?)\n\n【要出练习/.exec(ex[1].content)[1]
  assert.ok(!wrongTable.includes('Is it a dog'), '待定题不当错题')
  assert.ok(!wrongTable.includes('Look at the cat'), '对题不当错题')
  assert.ok(/课程|示例体系 A · 基础级 · 第 3 课/.test(ex[1].content), '对应课程写进了提示')
  assert.ok(deps.calls[0].messages[1].content.includes('GR.PLU | 语法/名词复数'), '知识点树发给了 AI')
  assert.ok(deps.calls[0].messages[1].content.includes('待定'), '待定题照样发去标知识点')
}

// ── 真名绝不出现在发给 AI 的消息里（即使卷面文字里混进了名字，也被抹掉）──
{
  const inp = { ...base(), name: '王小明', student: { name: '王小明' } }
  inp.items[0] = { ...inp.items[0], stem: '王小明 likes apples.', studentAnswer: '王小明' }
  const deps = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-explain': [explainAnswer] })
  await analyzePaper(inp, ctx({ names: ['王小明'] }), deps)
  const all = JSON.stringify(deps.calls.map(c => c.messages))
  assert.ok(!all.includes('王小明'), '真名泄露到了消息里')
  assert.ok(all.includes('学员A001'))
}

// ── 失败重试一次：第一次不是 JSON / 缺字段，带错误信息重来；两次都不行就报错 ──
{
  const deps = fakeDeps({ 'grade-kp': ['不是 JSON', kpAnswer], 'grade-explain': [{ explain: [], practice: [], parentMessage: '', summary: '' }, explainAnswer] })
  const out = await analyzePaper(base(), ctx(), deps)
  assert.deepEqual(deps.calls.map(c => c.kind), ['grade-kp', 'grade-kp', 'grade-explain', 'grade-explain'])
  assert.ok(deps.calls[1].messages.at(-1).content.includes('不符合要求'))
  assert.ok(deps.calls[3].messages.at(-1).content.includes('parentMessage'), '话术为空要求重写')
  assert.ok(out.parentMessage)
  const bad = fakeDeps({ 'grade-kp': ['x', 'y'] })
  await assert.rejects(() => analyzePaper(base(), ctx(), bad), /格式不对/)
  assert.equal(bad.calls.length, 2)
}

// ── 没有错题：不调 explain，调一次很短的 text；text 失败就用程序模板，不让整份卷子失败 ──
{
  const inp = base()
  inp.items = inp.items.filter(i => i.verdict === 'right')
  const deps = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-text': [{ parentMessage: '学员A001这次全对，真棒，继续保持。', summary: '全对。' }] })
  const out = await analyzePaper(inp, ctx(), deps)
  assert.deepEqual(deps.calls.map(c => c.kind), ['grade-kp', 'grade-text'])
  assert.deepEqual([out.weakKps, out.practice], [[], []])
  assert.equal(out.parentMessage, '学员A001这次全对，真棒，继续保持。')
  assert.equal(out.items[0].explain, '')
  const fail = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-text': [new Error('断网'), new Error('断网')] })
  const out2 = await analyzePaper(inp, ctx(), fail)
  assert.ok(out2.parentMessage.includes('学员A001') && out2.parentMessage.includes('不错'))
  // 全是待定题：什么都不调（除了标知识点），话术为空
  const unk = fakeDeps({ 'grade-kp': [kpAnswer] })
  const out3 = await analyzePaper({ ...base(), items: [base().items[3]] }, ctx(), unk)
  assert.deepEqual(unk.calls.map(c => c.kind), ['grade-kp'])
  assert.equal(out3.parentMessage, '')
  assert.ok(out3.summary.includes('看一眼'))
}

// ── 没有导入课程：weakKps.courses 是空数组 ──
{
  const deps = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-explain': [explainAnswer] }, { courses: false })
  const out = await analyzePaper(base(), ctx(), deps)
  assert.ok(out.weakKps.every(w => w.courses.length === 0))
  assert.ok(deps.calls[1].messages[1].content.includes('（无）'))
}

// ── 错题多：讲解分批，只有第一批写话术和练习 ──
{
  const n = EXPLAIN_BATCH + 5
  const items = Array.from({ length: n }, (_, i) => mkItem({ id: i + 1, sec: '一', no: String(i + 1), verdict: 'wrong' }))
  const deps = fakeDeps({
    'grade-kp': (msgs) => ({ items: items.map(i => ({ id: i.id, kp: 'GR.PLU', kp2: [], qtype: 'BLANK' })) }),
    'grade-explain': (msgs, k) => ({ explain: [...msgs[1].content.matchAll(/^(\d+) \| 一/gm)].map(m => ({ id: Number(m[1]), text: `讲解${m[1]}` })), practice: k === 1 ? [{ kp: 'GR.PLU', questions: [{ q: 'q?', options: [], answer: 'a', why: '' }] }] : [], parentMessage: k === 1 ? '话术' : '', summary: k === 1 ? '总结' : '' })
  })
  const out = await analyzePaper({ ...base(), items }, ctx(), deps)
  assert.equal(deps.calls.filter(c => c.kind === 'grade-explain').length, 2)
  assert.ok(deps.calls[2].messages[0].content.includes('第 2 批'))
  assert.deepEqual(out.items.map(i => parseExplain(i.explain).wrongAt), items.map(i => `讲解${i.id}`))
  assert.equal(out.parentMessage, '话术')
  assert.equal(out.weakKps[0].wrongItems.length, n)
}

// ── 取消 ──
{
  const ac = new AbortController()
  const deps = fakeDeps({ 'grade-kp': [kpAnswer] })
  ac.abort()
  await assert.rejects(() => analyzePaper(base(), { signal: ac.signal, onProgress() {} }, deps), /取消/)
  assert.equal(deps.calls.length, 0)
}

// ── refreshTexts：老师改了对错后，只重算 weakKps，一次文字调用；知识点沿用上次的结果 ──
{
  const deps0 = fakeDeps({ 'grade-kp': [kpAnswer], 'grade-explain': [explainAnswer] })
  const prev = await analyzePaper(base(), ctx(), deps0)
  // 老师把第 3 题（对）改成错，第 2 题（错）改成对
  const inp = base()
  inp.items = inp.items.map(i => (i.id === 3 ? { ...i, verdict: 'wrong', source: 'human' } : i.id === 2 ? { ...i, verdict: 'right', source: 'human' } : i))
  const newExplain = { explain: [{ id: 3, text: '这题考读细节，要回到原文找依据。' }], practice: [{ kp: 'RD.DET', questions: [{ q: 'Read and choose: Tom has a ____.', options: ['dog', 'cat'], answer: 'dog', why: '原文说 dog。' }] }], parentMessage: '', summary: '' }
  const deps = fakeDeps({ 'grade-explain': [newExplain], 'grade-text': [{ parentMessage: '学员A001这次有一处要加强，我们课程可以帮忙。', summary: '错 2 题。' }] })
  const r = await refreshTexts(inp, prev, { signal: new AbortController().signal }, deps)
  // 第 3 题是新变成错的、没有讲解：补一次讲解（只发这一道题）和它知识点的练习；然后重写话术
  assert.deepEqual(deps.calls.map(c => c.kind), ['grade-explain', 'grade-text'])
  const wrongTable = deps.calls[0].messages[1].content
  assert.ok(wrongTable.includes('Look at the cat.') && !wrongTable.includes('She ____ to school'), '只发新变成错的题')
  assert.deepEqual(r.explains.map(e => [e.id, parseExplain(e.explain).wrongAt]), [[3, '这题考读细节，要回到原文找依据。']], '模型只给 text（旧格式）：当作「错在哪儿」')
  assert.ok(r.practice.some(p => p.kp === 'RD.DET' && p.questions.length === 1), '新错的知识点补上练习')
  assert.ok(r.practice.some(p => p.kp === 'GR.PRES3'), '已有的练习保留')
  assert.deepEqual(r.weakKps.map(w => [w.kp, w.wrongItems]).sort(), [['GR.PRES3', [1]], ['RD.DET', [3]]])
  assert.equal(r.parentMessage, '学员A001这次有一处要加强，我们课程可以帮忙。')
  assert.equal(r.summary, '错 2 题。')
  assert.ok(!JSON.stringify(deps.calls[0].messages).includes('王小明'))
  // 补讲解调不通：用保底句，整体不失败
  const depsBad = fakeDeps({ 'grade-explain': [new Error('网络断了'), new Error('网络断了')], 'grade-text': [{ parentMessage: '学员A001这次有一处要加强。', summary: '错 2 题。' }] })
  const rb = await refreshTexts(inp, prev, { signal: new AbortController().signal }, depsBad)
  assert.equal(rb.explains.length, 1); assert.ok(parseExplain(rb.explains[0].explain).wrongAt.includes('孩子写的是「B」'))
  // 没有新变成错的题：不调讲解
  const inp2 = base(); inp2.items = inp2.items.map(i => (i.id === 2 ? { ...i, verdict: 'right', source: 'human' } : i))
  const depsNo = fakeDeps({ 'grade-text': [{ parentMessage: '学员A001这次有一处要加强。', summary: '错 1 题。' }] })
  const rn = await refreshTexts(inp2, prev, { signal: new AbortController().signal }, depsNo)
  assert.deepEqual(depsNo.calls.map(c => c.kind), ['grade-text']); assert.deepEqual(rn.explains, [])
  // 全部改成待定：不调模型
  const none = fakeDeps({})
  const r2 = await refreshTexts({ ...inp, items: inp.items.map(i => ({ ...i, verdict: 'unknown' })) }, prev, { signal: new AbortController().signal }, none)
  assert.equal(none.calls.length, 0)
  assert.deepEqual(r2.weakKps, [])
}

// ── 纯函数 ──
{
  assert.deepEqual(chunkBySection([1, 2, 3, 4, 5].map(i => mkItem({ id: i, sec: i < 3 ? 'A' : 'B' })), 2).map(c => c.map(i => i.id)), [[1, 2], [3, 4], [5]], '大题不拆（超过上限才拆）')
  assert.equal(chunkBySection(Array.from({ length: 5 }, (_, i) => mkItem({ id: i, sec: 'A' })), 2).length, 3)
  assert.equal(clipText('一二三四五六七八九十。', 20), '一二三四五六七八九十。')
  assert.ok(clipText('甲'.repeat(130), 120).length <= 120)
  assert.equal(stripCodes('考 GR.PLU 和 XX.YY 的题', new Map([['GR.PLU', { name: '名词复数', plain: '' }]])), '考 名词复数 和 的题')
  const tags = cleanTags(KpOutSchema.parse({ items: [{ id: 1, kp: 'A', kp2: ['B', 'C', 'D'] }, { id: 1, kp: 'Z' }] }), new Set([1]), new Set(['A', 'B', 'C', 'D']), new Set())
  assert.deepEqual(tags.get(1), { kpMain: 'A', kpSecondary: ['B', 'C'], qtype: '' }, '次知识点最多 2 个；同一道题只取第一条')
  assert.deepEqual(cleanPractice([{ kp: 'A', questions: [1, 2, 3, 4].map(i => ({ q: `q${i}`, options: [], answer: 'x', why: '' })) }], new Set(['A']), []).map(p => p.questions.length), [3])
}

// ── 错题讲解四段：解析、旧数据兼容、模型偶尔只给一段 text ──
{
  assert.deepEqual(parseExplain('旧版本存的一整段话。'), { wrongAt: '旧版本存的一整段话。', kp: '', method: '', trick: '' }, '1.7.0 存的字符串：当作「错在哪儿」，不丢内容')
  assert.deepEqual(parseExplain(''), { wrongAt: '', kp: '', method: '', trick: '' })
  assert.deepEqual(parseExplain(null), { wrongAt: '', kp: '', method: '', trick: '' })
  assert.equal(parseExplain('{这不是 JSON 的一段话').wrongAt, '{这不是 JSON 的一段话')
  const p = { wrongAt: 'a', kp: 'b', method: 'c', trick: '' }
  assert.deepEqual(parseExplain(encodeExplain(p)), p)
  const out = ExplainOutSchema.parse({ explain: [{ id: '1', text: '只有一段' }, { id: 2, wrongAt: 'x', kp: 'y', method: 'z', trick: null }, { id: 3 }] })
  assert.deepEqual(explainPartsOf(out.explain[0]), { wrongAt: '只有一段', kp: '', method: '', trick: '' })
  assert.deepEqual(explainPartsOf(out.explain[1]), { wrongAt: 'x', kp: 'y', method: 'z', trick: '' }, 'trick 为 null 当空')
  assert.equal(explainPartsOf(out.explain[2]), null, '什么都没有的不算')
}

// ── 题目标题：第五大题 · 第 5 题 ──
{
  assert.equal(itemTitle('5', '5'), '第五大题 · 第 5 题')
  assert.equal(itemTitle('五', '12(1)'), '第五大题 · 第 12(1) 题')
  assert.equal(itemTitle('III', '3'), '第三大题 · 第 3 题')
  assert.equal(itemTitle('Ⅳ', '1'), '第四大题 · 第 1 题')
  assert.equal(itemTitle('一、选择题', '2'), '第一大题 · 第 2 题')
  assert.equal(itemTitle('第二大题', '2'), '第二大题 · 第 2 题')
  assert.equal(itemTitle('12', '1'), '第十二大题 · 第 1 题')
  assert.equal(itemTitle('', '5'), '第 5 题')
  assert.equal(itemTitle('3', ''), '第三大题')
  assert.equal(itemTitle('', ''), '')
  assert.equal(itemTitle('听力部分', '2'), '听力部分 · 第 2 题', '认不出的大题号原样放前面')
  assert.deepEqual([1, 10, 11, 20, 21, 99].map(cnNumber), ['一', '十', '十一', '二十', '二十一', '九十九'])
}

// 孩子答案看不清时，模型写成「没写」要被改成「看不清」；真正没写的题不改
{
  const inp = { paperId: 'p9', subject: 'english', grade: 4, studentCode: '学员A001', items: [
    mkItem({ id: 1, sec: '三', no: '6', stem: '想知道新朋友在哪个班级', studentAnswer: '?', aiAnswer: 'C', verdict: 'wrong', teacherMark: 'wrong' }),
    mkItem({ id: 2, sec: '二', no: '1', stem: 'Look at the cat.', studentAnswer: 'B', aiAnswer: 'B', verdict: 'right', teacherMark: 'right' })
  ] }
  const ans = { explain: [{ id: 1, wrongAt: '孩子没写答案，正确答案是 C。', kp: '用 what 问', method: '先看问什么', trick: '' }], practice: [], parentMessage: '孩子大部分题都对，但问班级的题没写，可以针对这几个地方专门练一练。', summary: '问班级的题孩子没有作答。' }
  const deps = fakeDeps({ 'grade-kp': [{ items: [{ id: 1, kp: 'GR.PLU', qtype: 'CHOICE' }, { id: 2, kp: 'RD.DET', qtype: 'CHOICE' }] }], 'grade-explain': [ans] })
  const out = await analyzePaper(inp, ctx(), deps)
  const e = parseExplain(out.items.find(i => i.id === 1).explain)
  assert.ok(!/没写|没有作答/.test(e.wrongAt) && e.wrongAt.includes('看不清'), e.wrongAt)
  assert.ok(!/没写|没有作答/.test(out.summary + out.parentMessage), out.summary + out.parentMessage)
  // 有一道真正空着的错题：话术和总结不动（可能说的就是那道）
  const inp2 = { ...inp, items: [...inp.items, mkItem({ id: 3, sec: '三', no: '7', stem: 'x', studentAnswer: '', aiAnswer: 'A', verdict: 'wrong', teacherMark: 'wrong' })] }
  const deps2 = fakeDeps({ 'grade-kp': [{ items: [{ id: 1, kp: 'GR.PLU', qtype: 'CHOICE' }, { id: 2, kp: 'RD.DET', qtype: 'CHOICE' }, { id: 3, kp: 'GR.PLU', qtype: 'CHOICE' }] }], 'grade-explain': [{ ...ans, explain: [...ans.explain, { id: 3, wrongAt: '孩子没写答案。', kp: 'k', method: 'm', trick: '' }] }] })
  const out2 = await analyzePaper(inp2, ctx(), deps2)
  assert.ok(out2.summary.includes('没有作答'), out2.summary)
  assert.ok(parseExplain(out2.items.find(i => i.id === 3).explain).wrongAt.includes('没写'))
}

console.log('grading-analyze.test ✓')
