// 批改卷分析单测的公共夹具（全是虚构数据，没有真实学生信息）。
export const mkItem = (over = {}) => ({
  id: 1, paperId: 'p1', photo: 0, page: 0, sec: '一', no: '1', stem: 'She ____ to school every day.', isListening: false,
  teacherMark: 'wrong', teacherEvidence: '', studentAnswer: 'go', aiAnswer: 'goes', aiSure: true, verdict: 'wrong', source: 'both', reviewReason: null, box: null,
  kpMain: '', kpSecondary: [], qtype: '', score: null, explain: '', doubleRead: false, ...over
})

export const mkStudent = (over = {}) => ({ id: 's1', code: '学员A001', name: '王小明', grade: 4, school: '', note: '', paperCount: 1, lastExamDate: '2026-11-20', createdAt: '2026-11-20', ...over })
export const mkPaper = (over = {}) => ({
  id: 'p1', studentId: 's1', subject: 'english', title: '四年级期中', examDate: '2026-11-20', grade: 4, semester: '上', scoreWritten: '86', fullScore: 100,
  status: 'done', statusText: '', photoCount: 2, photoSmall: false, counts: { total: 3, right: 1, wrong: 2, half: 0, unknown: 0, pending: 0 }, createdAt: '2026-11-20', nameHint: '', ...over
})
export const COURSE = { outlineId: 'o1', outlineName: '示例体系 A', levelName: '基础级', lessonLabel: '第 3 课', lessonTitle: 'Plural' }
export const mkResult = (over = {}) => ({
  paper: mkPaper(), student: mkStudent(),
  items: [
    mkItem({ id: 1, no: '1', kpMain: 'GR.PLU', explain: 'she 后面的动词要加 s：She goes to school.' }),
    mkItem({ id: 2, no: '2', stem: 'I have two ____.', studentAnswer: 'tomatos', aiAnswer: 'tomatoes', kpMain: 'GR.PLU', explain: '西红柿变多个，后面加 es。' }),
    mkItem({ id: 3, no: '3', verdict: 'right', teacherMark: 'right', kpMain: 'RD.DET' })
  ],
  weakKps: [{ kp: 'GR.PLU', kpName: '名词复数', plain: '两个以上的东西，名字后面要变样', wrongItems: [1, 2], courses: [COURSE] }],
  practice: [{ kp: 'GR.PLU', questions: [{ q: 'Two ____ are on the table.', options: ['box', 'boxes', 'boxs'], answer: 'boxes', why: 'box 以 x 结尾，加 es。' }] }],
  parentMessage: '学员A001这次做得不错…', summary: '名词复数错了两题。',
  courseMap: [{ kp: 'GR.PLU', kpName: '名词复数', plain: '两个以上的东西，名字后面要变样', total: 2, wrong: 2, courses: [COURSE] }, { kp: 'RD.DET', kpName: '读细节', plain: '', total: 1, wrong: 0, courses: [] }],
  ...over
})

// 迁移 v18 的建表语句（设计稿第四节；A 的迁移合并进来前，单测自己建，合并后两边结构必须一致）
export const GRADING_DDL = `
CREATE TABLE IF NOT EXISTS students (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL DEFAULT '', grade INTEGER, school TEXT NOT NULL DEFAULT '', note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')));
CREATE TABLE IF NOT EXISTS grade_papers (id TEXT PRIMARY KEY, student_id TEXT NOT NULL REFERENCES students(id) ON DELETE CASCADE, subject TEXT NOT NULL DEFAULT 'english', title TEXT NOT NULL DEFAULT '', exam_date TEXT NOT NULL, grade INTEGER, semester TEXT, score_written TEXT, full_score REAL, status TEXT NOT NULL DEFAULT 'queued', status_text TEXT NOT NULL DEFAULT '', photo_count INTEGER NOT NULL DEFAULT 0, photo_small INTEGER NOT NULL DEFAULT 0, name_hint TEXT NOT NULL DEFAULT '', analysis_json TEXT, created_at TEXT NOT NULL DEFAULT (datetime('now','localtime')), updated_at TEXT);
CREATE TABLE IF NOT EXISTS grade_items (id INTEGER PRIMARY KEY AUTOINCREMENT, paper_id TEXT NOT NULL REFERENCES grade_papers(id) ON DELETE CASCADE, photo INTEGER NOT NULL, page INTEGER NOT NULL, seq INTEGER NOT NULL, sec TEXT NOT NULL DEFAULT '', no TEXT NOT NULL DEFAULT '', stem TEXT NOT NULL DEFAULT '', is_listening INTEGER NOT NULL DEFAULT 0, teacher_mark TEXT NOT NULL, teacher_evidence TEXT NOT NULL DEFAULT '', student_answer TEXT NOT NULL DEFAULT '', ai_answer TEXT NOT NULL DEFAULT '', ai_sure INTEGER NOT NULL DEFAULT 0, verdict TEXT NOT NULL, source TEXT NOT NULL, review_reason TEXT, box_json TEXT, kp_main TEXT NOT NULL DEFAULT '', kp_secondary_json TEXT NOT NULL DEFAULT '[]', qtype TEXT NOT NULL DEFAULT '', score REAL, explain TEXT NOT NULL DEFAULT '', double_read INTEGER NOT NULL DEFAULT 0);
CREATE INDEX IF NOT EXISTS idx_grade_items_paper ON grade_items(paper_id);
CREATE INDEX IF NOT EXISTS idx_grade_papers_student ON grade_papers(student_id, exam_date);
`
