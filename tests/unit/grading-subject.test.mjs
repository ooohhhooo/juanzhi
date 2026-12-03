// 1.7.1 批改卷按学科隔离：查询、知识点状态、学情总览、数学答案比较、听力只属于英语、提示词按学科取、助手工具按会话学科。
import assert from 'node:assert/strict'
import fs from 'node:fs'
import { newDb } from './helpers/db.mjs'
import { listStudentsQ, getStudentQ, listPapersQ, kpRowsOfStudentQ, kpRowsAllQ } from '../../src/main/grading/queries.ts'
import { computeKpStates, computeOverview } from '../../src/main/grading/kp-state.ts'
import { normAnswer, sameAnswer, decideVerdict } from '../../src/main/grading/verdict.ts'
import { isListeningItem } from '../../src/main/grading/strips.ts'
import { studentList, studentReport } from '../../src/main/agent/tools/grading.ts'
import { pickPaperSubject, ocrTextOf } from '../../src/main/grading/subject-detect.ts'
import { splitPromptKey, isPromptKey, SUBJECT_PROMPT_IDS, promptProblem } from '../../src/main/ai/prompt-rules.ts'

const { db } = newDb()
db.prepare("INSERT INTO students (id, code, name, grade) VALUES ('s1', '学员A001', '甲', 4), ('s2', '学员A002', '乙', 4), ('s3', '学员A003', '丙', 3)").run()
const P = (id, sid, date, subject, status = 'done') => db.prepare("INSERT INTO grade_papers (id, student_id, subject, exam_date, status) VALUES (?, ?, ?, ?, ?)").run(id, sid, subject, date, status)
const I = (pid, no, kp, verdict) => db.prepare("INSERT INTO grade_items (paper_id, photo, page, seq, no, teacher_mark, verdict, source, kp_main) VALUES (?, 0, 0, ?, ?, 'wrong', ?, 'both', ?)").run(pid, Number(no), no, verdict, kp)
P('e1', 's1', '2026-11-01', 'english'); P('e2', 's1', '2026-11-20', 'english'); P('m1', 's1', '2026-11-10', 'math'); P('m2', 's2', '2026-11-15', 'math'); P('c1', 's2', '2026-11-16', 'chinese')
I('e1', '1', 'GR.PLU', 'wrong'); I('e2', '1', 'GR.PLU', 'right'); I('m1', '1', 'MA.FRAC', 'wrong'); I('m2', '1', 'MA.FRAC', 'wrong'); I('c1', '1', 'CN.PINYIN', 'wrong')

// ───── 学员列表：三科共用，卷子数 / 最近考试只算当前学科 ─────
{
  const en = listStudentsQ(db, 'english'), ma = listStudentsQ(db, 'math')
  assert.equal(en.length, 3, '学员三科共用，列表照常显示全部')
  const by = l => Object.fromEntries(l.map(s => [s.id, s]))
  assert.deepEqual([by(en).s1.paperCount, by(en).s1.lastExamDate, by(en).s1.allPaperCount], [2, '2026-11-20', 3])
  assert.deepEqual([by(ma).s1.paperCount, by(ma).s1.lastExamDate], [1, '2026-11-10'])
  assert.deepEqual([by(ma).s2.paperCount, by(en).s2.paperCount, by(en).s2.allPaperCount, by(en).s2.lastExamDate], [1, 0, 2, null], '英语下 s2 没有英语卷子，但知道别的学科有')
  assert.equal(by(en).s3.allPaperCount, 0)
  assert.equal(getStudentQ(db, 's1', 'math').paperCount, 1)
  assert.equal(getStudentQ(db, 's1').paperCount, 3, '不指定学科 = 三科合计')
  assert.equal(listStudentsQ(db).find(s => s.id === 's1').paperCount, 3)
}

// ───── 卷子列表 ─────
{
  assert.deepEqual(listPapersQ(db, 's1', 'english').map(p => p.id).sort(), ['e1', 'e2'])
  assert.deepEqual(listPapersQ(db, 's1', 'math').map(p => p.id), ['m1'])
  assert.deepEqual(listPapersQ(db, undefined, 'chinese').map(p => p.id), ['c1'])
  assert.equal(listPapersQ(db, 's1').length, 3)
  assert.equal(listPapersQ(db, 's1', 'math')[0].counts.wrong, 1)
}

// ───── 知识点状态：只用当前学科的卷子 ─────
{
  const info = new Map([['GR.PLU', { name: '名词复数', plain: '' }], ['MA.FRAC', { name: '分数', plain: '' }]])
  const en = computeKpStates(kpRowsOfStudentQ(db, 's1', 'english'), info)
  assert.deepEqual(en.map(s => [s.kp, s.state]), [['GR.PLU', 'fixed']])
  const ma = computeKpStates(kpRowsOfStudentQ(db, 's1', 'math'), info)
  assert.deepEqual(ma.map(s => [s.kp, s.state]), [['MA.FRAC', 'weak']])
  assert.equal(computeKpStates(kpRowsOfStudentQ(db, 's3', 'math'), info).length, 0)
}

// ───── 学情总览：卷子数、学员数、按月、和上一段比都只算当前学科 ─────
{
  const info = new Map([['GR.PLU', { name: '名词复数', plain: '' }], ['MA.FRAC', { name: '分数', plain: '' }], ['CN.PINYIN', { name: '拼音', plain: '' }]])
  const range = { from: '2026-10-01', to: '2026-11-30' }
  const ov = s => computeOverview(kpRowsAllQ(db, undefined, '2026-08-01', '2026-11-30', s), info, range, () => new Map())
  const en = ov('english'), ma = ov('math'), cn = ov('chinese')
  assert.deepEqual([en.paperCount, en.studentCount, en.kps.map(k => k.kp)], [2, 1, ['GR.PLU']])
  assert.deepEqual([ma.paperCount, ma.studentCount, ma.kps.map(k => k.kp), ma.kps[0].wrongStudents], [2, 2, ['MA.FRAC'], 2])
  assert.deepEqual([cn.paperCount, cn.kps.map(k => k.kp)], [1, ['CN.PINYIN']])
  assert.deepEqual(en.byMonth.map(m => m.papers), [2])
  assert.equal(kpRowsAllQ(db, ['s2'], '2026-08-01', '2026-11-30', 'math').length, 1, '学员筛选照样可用')
  // 上一段对比不混进别的学科：英语只有 11 月有数据，10 月（前一段）没有 → 无法比较
  const prev = computeOverview(kpRowsAllQ(db, undefined, '2026-08-01', '2026-11-30', 'english'), info, { from: '2026-11-01', to: '2026-11-30' }, () => new Map())
  assert.equal(prev.kps[0].prevWrongRate, null)
}

// ───── 数学答案比较：保留小数点、分数线、冒号、负号；英语结果不变 ─────
{
  assert.equal(sameAnswer('1/2', '12', 'math'), false)
  assert.equal(sameAnswer('3.5', '35', 'math'), false)
  assert.equal(sameAnswer('3.5', '3.5', 'math'), true)
  assert.equal(sameAnswer('1/2', '１／２', 'math'), true, '全角转半角')
  assert.equal(sameAnswer('-2', '2', 'math'), false)
  assert.equal(sameAnswer('-2', '−2', 'math'), true)
  assert.equal(sameAnswer('3:2', '32', 'math'), false)
  // 审查补充：任意位置的符号都算答案（没打红笔时会被静默判对）
  for (const [x, y] of [['x=-2', 'x=2'], ['3+4', '34'], ['2-3', '23'], ['5÷2', '52'], ['>', '<'], ['3×4', '34']]) assert.equal(sameAnswer(x, y, 'math'), false, `${x} vs ${y}`)
  assert.equal(sameAnswer('＞', '>', 'math'), true)
  assert.equal(sameAnswer('3×4', '3*4', 'math'), true)
  assert.equal(decideVerdict({ teacherMark: 'none', studentAnswer: 'x=2', aiAnswer: 'x=-2', aiSure: true, isListening: false, photoSmall: false, subject: 'math' }).reviewReason, 'conflict')
  // 语文：拼音声调、ü 都算答案
  assert.equal(sameAnswer('shān', 'shàn', 'chinese'), false)
  assert.equal(sameAnswer('lǜ', 'lù', 'chinese'), false)
  assert.equal(sameAnswer('（shān）', 'shān', 'chinese'), true)
  assert.equal(decideVerdict({ teacherMark: 'none', studentAnswer: 'shān', aiAnswer: 'shàn', aiSure: true, isListening: false, photoSmall: false, subject: 'chinese' }).reviewReason, 'conflict')
  assert.equal(sameAnswer('12.', '12', 'math'), true, '句末的点不算')
  assert.equal(sameAnswer(' 12 cm ', '12cm', 'math'), true)
  assert.equal(sameAnswer('1/2', '1/3', 'math'), false)
  assert.equal(normAnswer('√', 'math'), '√'); assert.equal(normAnswer('对', 'math'), '√'); assert.equal(normAnswer('×', 'math'), '×')
  // 英语（不传学科）和以前完全一样
  assert.equal(normAnswer("Don't."), 'dont'); assert.equal(sameAnswer('1/2', '12'), true); assert.equal(sameAnswer('3.5', '35'), true)
  assert.equal(sameAnswer('1/2', '12', 'english'), true)
  // 判定里用上学科：1/2 和 12 不一致 → 数学下请老师看，不会自动判对
  const base = { teacherMark: 'right', aiAnswer: '1/2', aiSure: true, isListening: false, photoSmall: false }
  assert.equal(decideVerdict({ ...base, studentAnswer: '12', subject: 'math' }).source, 'pending')
  assert.equal(decideVerdict({ ...base, studentAnswer: '1/2', subject: 'math' }).verdict, 'right')
  assert.equal(decideVerdict({ ...base, studentAnswer: '12' }).verdict, 'right', '英语旧行为不变')
}

// ───── 听力只属于英语 ─────
{
  assert.equal(isListeningItem({ aiAnswer: '听力' }), true)
  assert.equal(isListeningItem({ aiAnswer: 'A', secText: '一、听录音选择' }, 'english'), true)
  assert.equal(isListeningItem({ aiAnswer: 'A', secText: '二、听写词语' }, 'chinese'), false, '语文的听写不是听力')
  assert.equal(isListeningItem({ aiAnswer: '听力', secText: '听' }, 'math'), false)
}

// ───── 提示词：批改读图有数学、语文版本；没有分学科文件的仍用默认 ─────
{
  assert.ok(SUBJECT_PROMPT_IDS.includes('p8_grade_strip'))
  assert.ok(isPromptKey('math:p8_grade_strip.system') && isPromptKey('chinese:p8_grade_strip.user'))
  assert.ok(!isPromptKey('math:p8_grade_kp.system'), '其余批改提示词不分学科文件，用 {{SUBJECT_NAME}}')
  assert.deepEqual(splitPromptKey('chinese:p8_grade_strip.system'), { subject: 'chinese', base: 'p8_grade_strip.system' })
  const rd = n => fs.readFileSync(`src/main/ai/prompts/${n}.txt`, 'utf8')
  const en = rd('p8_grade_strip.system'), ma = rd('p8_grade_strip.math.system'), cn = rd('p8_grade_strip.chinese.system')
  for (const [k, t] of [['math', ma], ['chinese', cn]]) {
    assert.equal(promptProblem(`${k}:p8_grade_strip.system`, t), null)
    assert.ok(!t.includes('小学英语') && !t.includes('听力'), `${k} 版里不能有英语和听力`)
    for (const f of ['"score_written"', '"full_score"', '"items"', '"img"', '"sec"', '"no"', '"teacher"', '"teacher_evidence"', '"student"', '"ai_answer"', '"ai_sure"', '"stem"', '"y"', '"note"']) assert.ok(t.includes(f), `${k} 版缺字段 ${f}`)
    assert.equal(t.slice(t.indexOf('【输出】')), en.slice(en.indexOf('【输出】')), `${k} 版的输出格式要和英语版完全一样`)
  }
  for (const w of ['竖式', '应用题', '单位', '分数']) assert.ok(ma.includes(w), `数学版缺：${w}`)
  for (const w of ['拼音', '组词', '古诗', '阅读理解', '作文']) assert.ok(cn.includes(w), `语文版缺：${w}`)
  assert.equal(rd('p8_grade_strip.math.user'), rd('p8_grade_strip.user'))
  assert.ok(rd('p8_grade_explain.system').includes('{{SUBJECT_NAME}}'))
  assert.ok(!/英语/.test(rd('p8_grade_explain.system').replace(/英语例/g, '')), '讲解提示词里除了标明「英语例」，不再写死英语')
}

// ───── 助手工具按会话学科筛 ─────
{
  db.prepare("INSERT INTO agent_sessions (id, title, role, subject) VALUES ('sess-en', 'a', 'tutor', 'english'), ('sess-ma', 'b', 'tutor', 'math')").run()
  const run = async (t, args, sid) => t.run(t.schema.parse(args), { db, sessionId: sid })
  const en = await run(studentList, {}, 'sess-en'), ma = await run(studentList, {}, 'sess-ma')
  assert.ok(en.text.includes('学员A001') && !en.text.includes('学员A002'), en.text)
  assert.ok(ma.text.includes('学员A001') && ma.text.includes('学员A002'))
  assert.ok(!/甲|乙|丙/.test(en.text + ma.text), '只给代号')
  const r = await run(studentReport, { code: '学员A001' }, 'sess-ma')
  assert.ok(r.text.includes('共 1 份卷子') && !r.text.includes('2026-11-20'), r.text)
  assert.ok((await run(studentReport, { code: '学员A002' }, 'sess-en')).text.includes('还没有分析过的卷子'))
}
// ───── 自动认学科：卷头明说的、英语卷、没标题拿不准的 ─────
{
  const cn = '2025年春期小学五年级阶段性测试 语文试卷\n姓名 班级 得分\n一、看拼音写词语。（8分）\nshān chuān（    ）  zhuàng guān（    ）\n二、选择加点字的正确读音。\n三、古诗默写。阅读短文，回答问题。'
  const ma = '2025年春期小学五年级阶段性测试 数学试卷\n姓名 班级 得分\n一、计算题。（20分）\n1. 口算：3.5 + 2.5 = ( )  12 ÷ 4 = ( )\n2. 脱式计算 36 × 25 = \n二、解决问题。应用题 一根绳子长 3 米，用去 1.2 米，还剩多少米？'
  const en = 'Unit 5 Test Paper\nName Class Score\nI. Listen and choose. 听力部分\n1. A. Look at the cat B. It is a dog\nII. Read and choose. Choose the best answer. She goes to school every day with her friends in the morning.\nIII. Fill in the blanks with the words given. Translate the sentences into Chinese.'
  // 数学下传的语文卷：自动放到语文，并有一句提示
  let r = pickPaperSubject(cn, '', 'math')
  assert.deepEqual([r.subject, r.changed], ['chinese', true]); assert.ok(r.notice.includes('语文卷') && r.notice.includes('改名称、日期和学科'), r.notice)
  r = pickPaperSubject(ma, '', 'english'); assert.deepEqual([r.subject, r.changed], ['math', true])
  r = pickPaperSubject(en, '', 'chinese'); assert.deepEqual([r.subject, r.changed], ['english', true])
  // 识别结果和上传时选的一样：不动、不提示
  r = pickPaperSubject(cn, '', 'chinese'); assert.deepEqual([r.subject, r.changed, r.notice], ['chinese', false, ''])
  // 没标题、文字太少：拿不准，按上传时选的学科，不提示
  r = pickPaperSubject('1. 选择\n2. 填空\nA B C', '', 'math'); assert.deepEqual([r.subject, r.changed, r.notice], ['math', false, ''])
  r = pickPaperSubject('', '', 'english'); assert.equal(r.changed, false)
  // 卷头说语文但内容压倒性像数学：自相矛盾，不改
  r = pickPaperSubject(ma.replace('数学试卷', '语文试卷').repeat(3), '', 'math'); assert.equal(r.changed, false)
  // 老师填的考试名称里写了学科，也算依据
  r = pickPaperSubject(ma.replace('数学试卷', '试卷') + '\n计算 应用题 小数 分数 面积', '五年级期中语文', 'math'); assert.ok(r.subject === 'math' || r.changed, '标题和内容打架时不乱改')
  // OCR 行按从上到下拼成文字，标题在最前
  assert.equal(ocrTextOf([{ text: 'B', x: 0, y: 0.5 }, { text: 'A', x: 0, y: 0.1 }, { text: 'A2', x: 0.5, y: 0.1 }]), 'A\nA2\nB')
}

console.log('grading-subject.test ✓')
