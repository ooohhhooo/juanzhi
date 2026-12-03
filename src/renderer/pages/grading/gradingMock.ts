/** 只在开发模式（或 VITE_EWB_GRADING_MOCK=1 预览构建）里、真接口不存在时使用的假数据。正式构建不会加载本文件。 */
import type { CourseHit, GradeItem, GradePaper, GradeResult, Student, StudentKpState, OverviewResult } from '../../../shared/grading'

type G = Window['api']['grading']

const course = (lesson: string, title: string): CourseHit => ({ outlineId: 'o1', outlineName: '示例英语课程', levelName: '3级', lessonLabel: lesson, lessonTitle: title })

const students: Student[] = [
  { id: 's1', code: '学员A001', name: '小宇', grade: 3, school: '实验小学', note: '', paperCount: 3, allPaperCount: 3, lastExamDate: '2026-11-20', createdAt: '2026-09-01' },
  { id: 's2', code: '学员A002', name: '', grade: 4, school: '', note: '', paperCount: 1, allPaperCount: 1, lastExamDate: '2026-11-28', createdAt: '2026-10-01' },
  { id: 's3', code: '学员A003', name: '朵朵', grade: 5, school: '', note: '', paperCount: 0, allPaperCount: 0, lastExamDate: null, createdAt: '2026-11-01' }
]

const cnt = (right: number, wrong: number, pending: number) => ({ total: right + wrong + pending, right, wrong, half: 0, unknown: 0, pending })
const mkPaper = (id: string, sid: string, title: string, date: string, status: GradePaper['status'], c: GradePaper['counts'], score: string | null): GradePaper => ({
  id, studentId: sid, subject: 'english', title, examDate: date, grade: 3, semester: '上', scoreWritten: score, fullScore: 100, status, statusText: status === 'failed' ? '照片里看不出是卷子，请换一张清楚的再试' : '',
  photoCount: 2, photoSmall: id === 'p2', counts: c, createdAt: date, nameHint: ''
})
const papers: GradePaper[] = [
  mkPaper('p1', 's1', '期中测试', '2026-11-20', 'done', cnt(24, 6, 0), '82'),
  mkPaper('p2', 's1', '单元测试 Unit 5', '2026-11-05', 'review', cnt(15, 3, 3), '75'),
  mkPaper('p3', 's2', '期末模拟', '2026-11-28', 'reading', cnt(0, 0, 0), null),
  mkPaper('p4', 's1', '单元测试 Unit 3', '2026-10-12', 'failed', cnt(0, 0, 0), null)
]

const mkItem = (id: number, no: string, v: GradeItem['verdict'], src: GradeItem['source'], reason: GradeItem['reviewReason'], box: GradeItem['box']): GradeItem => ({
  id, paperId: 'p2', photo: 0, page: id > 6 ? 1 : 0, sec: id < 4 ? '一、选择' : '二、填空', no, stem: 'She ___ to school every day.', isListening: false, teacherMark: v === 'wrong' ? 'wrong' : 'right',
  teacherEvidence: '', studentAnswer: id % 2 ? 'go' : 'goes', aiAnswer: 'goes', aiSure: true, verdict: v, source: src, reviewReason: reason, box,
  kpMain: 'GR01', kpSecondary: [], qtype: '选择', score: 2, explain: v === 'wrong' ? '主语 she 是一个人，动词后面要加 s：She goes to school. 就像 He likes apples.' : '', doubleRead: false
})
const items: GradeItem[] = [
  mkItem(1, '1', 'right', 'both', null, [0.08, 0.1, 0.88, 0.18]),
  mkItem(2, '2', 'wrong', 'both', null, [0.08, 0.2, 0.88, 0.28]),
  mkItem(3, '3', 'right', 'mark', null, [0.08, 0.3, 0.88, 0.38]),
  mkItem(4, '1', 'unknown', 'pending', 'conflict', [0.08, 0.42, 0.88, 0.5]),
  mkItem(5, '2', 'wrong', 'both', null, [0.08, 0.54, 0.88, 0.62]),
  mkItem(6, '3', 'unknown', 'pending', 'mark_unclear', [0.08, 0.66, 0.88, 0.74]),
  mkItem(7, '4', 'unknown', 'pending', 'photo_small', [0.08, 0.2, 0.88, 0.28]),
  mkItem(8, '5', 'right', 'both', null, [0.08, 0.32, 0.88, 0.4])
]
const kpHit = [course('第 12 课', '一般现在时：第三人称单数')]

function resultOf(pid: string): GradeResult {
  const paper = papers.find(p => p.id === pid) ?? papers[0]
  const wrongIds = items.filter(i => i.verdict === 'wrong').map(i => i.id)
  return {
    paper, student: students.find(s => s.id === paper.studentId) ?? students[0], items: items.map(i => ({ ...i, paperId: pid })),
    weakKps: [{ kp: 'GR01', kpName: '一般现在时：他她它后面的动词要加 s', plain: '说「他、她、它」做的事，动词后面要加 s 或 es。', wrongItems: wrongIds, courses: kpHit }],
    practice: [{ kp: 'GR01', questions: [
      { q: 'My brother ___ football on Sundays.', options: ['A. play', 'B. plays', 'C. playing'], answer: 'B', why: 'brother 是「他」，动词加 s。' },
      { q: 'The cat ___ milk every morning.', options: ['A. drink', 'B. drinks', 'C. drinking'], answer: 'B', why: 'cat 是「它」，动词加 s。' }
    ] }],
    parentMessage: '小宇妈妈好，这次单元测试小宇整体不错，基础题基本都对。主要要加强一个地方：说他、她、它做的事时，动词后面要加 s。我们课程第 12 课正好专门练这个，建议安排一下。',
    summary: '总体不错，只有「他她它」后面动词加 s 这一类题反复出错。',
    courseMap: [
      { kp: 'GR01', kpName: '一般现在时：他她它后面的动词要加 s', plain: '说他她它做的事，动词加 s', total: 6, wrong: 2, courses: kpHit },
      { kp: 'VO02', kpName: '常见动物和食物单词', plain: '认识日常的动物、食物单词', total: 5, wrong: 0, courses: [course('第 3 课', '动物和食物')] },
      { kp: 'RD01', kpName: '短文阅读：找细节', plain: '读短文找出题目问的信息', total: 4, wrong: 1, courses: [] }
    ]
  }
}

const tiny = (svg: string) => 'data:image/svg+xml;utf8,' + encodeURIComponent(svg)
const pageSvg = (n: number) => tiny(`<svg xmlns="http://www.w3.org/2000/svg" width="600" height="800"><rect width="600" height="800" fill="#fff"/>${Array.from({ length: 14 }, (_, i) => `<text x="48" y="${80 + i * 52}" font-size="20" fill="#333">${n + 1}-${i + 1}. She ___ to school every day.  A. go  B. goes</text>`).join('')}</svg>`)

export const mockGrading: G = {
  students: async () => students,
  studentSave: async s => {
    const ex = students.find(x => x.id === s.id)
    if (ex) { Object.assign(ex, s); return ex }
    const n: Student = { id: 's' + (students.length + 1), code: `学员A${String(students.length + 1).padStart(3, '0')}`, name: s.name ?? '', grade: s.grade ?? null, school: s.school ?? '', note: s.note ?? '', paperCount: 0, allPaperCount: 0, lastExamDate: null, createdAt: '2026-12-02' }
    students.push(n); return n
  },
  studentRemove: async id => { const i = students.findIndex(s => s.id === id); if (i >= 0) students.splice(i, 1); return true },
  upload: async req => {
    const id = 'p' + (papers.length + 1)
    papers.unshift(mkPaper(id, req.studentId, req.title || '新卷子', req.examDate || '2026-12-02', 'preparing', cnt(0, 0, 0), null))
    return { paperId: id }
  },
  uploadBatch: async req => ({ paperIds: await Promise.all(req.groups.map(async g => (await mockGrading.upload({ studentId: g.studentId ?? 's1', photos: g.photos, title: g.title, examDate: g.examDate })).paperId)), errors: [] }),
  nameHint: async p => ({ nameHint: /小宇/.test(p) ? '小宇' : /new/.test(p) ? '王小明' : '' }),
  papers: async sid => papers.filter(p => !sid || p.studentId === sid),
  result: async pid => resultOf(pid),
  review: async reqs => { for (const r of reqs) { const it = items.find(i => i.id === r.itemId); if (it) { it.verdict = r.verdict; it.source = 'human'; it.reviewReason = null } } const p = papers.find(x => x.id === 'p2'); if (p) { p.counts = cnt(items.filter(i => i.verdict === 'right').length, items.filter(i => i.verdict === 'wrong').length, items.filter(i => i.source === 'pending').length); if (!p.counts.pending) p.status = 'done' } return { ...resultOf('p2'), textsUpdated: true } },
  paperUpdate: async (id, patch) => { const p = papers.find(x => x.id === id)!; Object.assign(p, patch); return p },
  paperRemove: async id => { const i = papers.findIndex(p => p.id === id); if (i >= 0) papers.splice(i, 1); return true },
  retry: async id => { const p = papers.find(x => x.id === id); if (p) p.status = 'preparing'; return true },
  kpStates: async (): Promise<StudentKpState[]> => [
    { kp: 'GR01', kpName: '一般现在时：他她它后面的动词要加 s', plain: '说他她它做的事，动词要加 s', history: [{ paperId: 'p4', examDate: '2026-10-12', right: 1, wrong: 3 }, { paperId: 'p2', examDate: '2026-11-05', right: 2, wrong: 2 }, { paperId: 'p1', examDate: '2026-11-20', right: 3, wrong: 1 }], state: 'weak' },
    { kp: 'VO01', kpName: '字母和自然拼读', plain: '认读字母、读出单词的发音', history: [{ paperId: 'p4', examDate: '2026-10-12', right: 1, wrong: 2 }, { paperId: 'p1', examDate: '2026-11-20', right: 4, wrong: 0 }], state: 'fixed' },
    { kp: 'VO02', kpName: '常见动物和食物单词', plain: '认识日常的动物、食物单词', history: [{ paperId: 'p4', examDate: '2026-10-12', right: 5, wrong: 0 }, { paperId: 'p1', examDate: '2026-11-20', right: 5, wrong: 0 }], state: 'ok' }
  ],
  pageImage: async (_p, photo, page) => pageSvg(photo * 2 + page),
  crop: async id => tiny(`<svg xmlns="http://www.w3.org/2000/svg" width="480" height="70"><rect width="480" height="70" fill="#fff" stroke="#ccc"/><text x="14" y="30" font-size="18" fill="#333">${id}. She ___ to school every day.</text><text x="14" y="56" font-size="18" fill="#c33">my answer: go</text></svg>`),
  exportParent: async () => ({ saved: true, path: '/tmp/家长版.docx' }),
  renewalReport: async () => ({ saved: true, path: '/tmp/续报报告.docx' }),
  moved: async () => [],
  movedDismiss: async () => true,
  progress: async () => [],
  prefsGet: async () => ({ notify: true, lastTitle: '', lastStudentId: '' }),
  prefsSet: async () => true,
  pastedImage: async () => ({ path: '/tmp/微信截图.png', name: '微信截图.png' }),
  discardPasted: async () => 0,
  removeLater: async () => true,
  undoRemove: async () => true,
  overview: async (req): Promise<OverviewResult> => ({
    studentCount: req.studentIds?.length || 3, paperCount: 7, from: req.from ?? '2026-09-03', to: req.to ?? '2026-12-02',
    kps: [
      { kp: 'GR01', kpName: '一般现在时：他她它后面的动词要加 s', plain: '', students: 3, wrongStudents: 3, wrongRate: 0.46, prevWrongRate: 0.31, courses: kpHit },
      { kp: 'GR05', kpName: '现在进行时：正在做什么', plain: '', students: 3, wrongStudents: 2, wrongRate: 0.33, prevWrongRate: 0.4, courses: [course('第 18 课', '正在做的事')] },
      { kp: 'VO02', kpName: '常见动物和食物单词', plain: '', students: 3, wrongStudents: 1, wrongRate: 0.12, prevWrongRate: null, courses: [] }
    ],
    byMonth: [{ month: '2026-09', papers: 1, wrongRate: 0.3 }, { month: '2026-10', papers: 2, wrongRate: 0.34 }, { month: '2026-11', papers: 4, wrongRate: 0.27 }]
  })
}
