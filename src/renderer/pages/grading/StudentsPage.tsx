import React, { useEffect, useMemo, useState } from 'react'
import { Input, Segmented, Skeleton } from 'antd'
import { useQueries } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { Search, Upload, UserRound } from 'lucide-react'
import type { GradePaper, Student } from '../../../shared/grading'
import { Btn, EmptyState, Icon, Page } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { gradeText, isBusy, shortDate, studentName, STATUS_PLAIN, STEP_NAMES, validGrade } from './gradingText'
import { useGradePapers, useGradingActivity, useGradingProgress, useInvalidateGrading, useMovedPapers, useStudents } from './useGrading'
import { SUBJECTS, asSubject } from '../../../shared/subject'
import UploadModal, { usePasteImages } from './UploadModal'
import { scoreFromCounts } from '../../../shared/grading-ui'

/** 「学员 / 学情总览」两个页签，两个页面共用 */
export function GradingTabs() {
  const nav = useNavigate()
  const { pathname } = useLocation()
  return (
    <div className="ewb-gr-tabs">
      <Segmented value={pathname === '/students/overview' ? '/students/overview' : '/students'} onChange={v => nav(String(v))} data-testid="grading-tabs"
        options={[{ value: '/students', label: '学员' }, { value: '/students/overview', label: '学情总览' }]} />
    </div>
  )
}

/** 「有 N 份放到了语文」：卷子被自动认成别的学科、放进去了，当前学科下看不到时，告诉老师它没丢，点一下切过去 */
export function MovedBanner({ studentId }: { studentId?: string }) {
  const nav = useNavigate()
  const { setSubject } = useSubject()
  const refresh = useInvalidateGrading()
  const { data: moved = [] } = useMovedPapers()
  const list = studentId ? moved.filter(m => m.studentId === studentId) : moved
  if (!list.length) return null
  const to = asSubject(list[0].to)
  const same = list.filter(m => m.to === to)
  const name = SUBJECTS[to].name
  const go = () => {
    setSubject(to)
    nav(studentId || new Set(same.map(m => m.studentId)).size === 1 ? `/students/${same[0].studentId}` : '/students')
  }
  const dismiss = () => { void grading.movedDismiss(list.map(m => m.paperId)).then(() => refresh()) }
  return (
    <div className="ewb-gr-alert ewb-gr-moved" role="status" data-testid="grading-moved-banner">
      <span>有 <b>{same.length}</b> 份卷子看起来是{name}卷，已经自动放到{name}里了，在这里看不到不是丢了。{list.length > same.length ? `（另有 ${list.length - same.length} 份放到了别的学科）` : ''}</span>
      <Btn tone="secondary" onClick={go} data-testid="grading-moved-go">去{name}看看</Btn>
      <Btn tone="quiet" onClick={dismiss} data-testid="grading-moved-dismiss">知道了</Btn>
    </div>
  )
}

export function scoreText(s: string | null): string {
  if (!s) return ''
  return /^\d+(\.\d+)?$/.test(s.trim()) ? `${s.trim()} 分` : s
}

export function progressPct(p?: JobProgress): number {
  if (!p) return 0
  const v = p.progress > 1 ? p.progress : p.progress * 100
  return Math.max(3, Math.min(99, Math.round(v)))
}

/** 处理中：一条进度 + 现在在第几步、读到第几题（都是主进程发来的真实进度；没有逐题信息的步骤只写步骤名） */
export function BusyBar({ paper, prog }: { paper: GradePaper; prog?: JobProgress }) {
  const g = validGrade(paper.status, prog?.grade)
  let text = `${prog?.message || STATUS_PLAIN[paper.status]}…`
  if (paper.status === 'queued') text = '排队中，马上开始'
  else if (g) text = g.step === 2 && g.seen ? `第 ${g.seen} 题 · 已找到 ${g.wrong ?? 0} 道错题` : `第 ${g.step} / 4 步 · ${STEP_NAMES[g.step - 1]}`
  return (
    <div className="ewb-gr-busy" data-testid="grading-busy" role="status">
      <div className="ewb-gr-busy__bar"><i style={{ width: `${progressPct(prog)}%` }} /></div>
      <span className="ewb-gr-busy__t" data-testid="grading-busy-text">{text}</span>
    </div>
  )
}

function StudentCard({ s, papers, prog, onDropFiles }: { s: Student; papers: GradePaper[]; prog: Record<string, JobProgress>; onDropFiles: (files: File[], studentId: string) => void }) {
  const nav = useNavigate()
  const { subject, def } = useSubject()
  const latest = papers.filter(p => p.status === 'done' || p.status === 'review').sort((a, b) => b.examDate.localeCompare(a.examDate))[0]
  const busy = papers.filter(p => isBusy(p.status))
  const { data: kp = [] } = useKpWeak(s.id, subject, papers.length > 0)
  const weak = kp.filter(k => k.state === 'weak').slice(0, 3)
  const needLook = papers.filter(p => p.status === 'review').length
  const [over, setOver] = useState(false)
  const empty = s.paperCount === 0
  return (
    <div className={`ewb-gr-card${over ? ' is-over' : ''}`} role="link" tabIndex={0} data-testid="grading-student-card" data-student-id={s.id} data-over={over ? 'true' : 'false'}
      onDragOver={empty ? e => { e.preventDefault(); e.stopPropagation(); setOver(true) } : undefined}
      onDragLeave={empty ? () => setOver(false) : undefined}
      onDrop={empty ? e => {
        e.preventDefault(); e.stopPropagation()
        ;(e.nativeEvent as unknown as { __ewbHandled?: boolean }).__ewbHandled = true
        setOver(false)
        const fs = Array.from(e.dataTransfer.files)
        if (fs.length) onDropFiles(fs, s.id)
      } : undefined}
      onClick={() => nav(`/students/${s.id}`)} onKeyDown={e => { if (e.key === 'Enter') nav(`/students/${s.id}`) }}>
      <div className="ewb-gr-card__head">
        <span className="ewb-gr-card__avatar" aria-hidden><Icon as={UserRound} size={20} /></span>
        <div className="ewb-gr-card__name">
          <b>{studentName(s)}</b>
          <span className="ewb-gr-dim">{[gradeText(s.grade), s.name ? s.code : ''].filter(Boolean).join(' · ') || ' '}</span>
        </div>
      </div>
      <div className="ewb-gr-card__facts">
        {s.paperCount > 0 ? <span>{s.paperCount} 份卷子</span> : <span className="ewb-gr-dim" data-testid="grading-card-nopaper">{def.name}还没有卷子{s.allPaperCount > 0 ? `（其他学科有 ${s.allPaperCount} 份）` : ''}</span>}
        {latest && <span>最近一次 <b>{(() => { const v = scoreFromCounts(latest.counts, latest.fullScore); return v != null ? `${v} 分` : scoreText(latest.scoreWritten) || `错 ${latest.counts.wrong} 题` })()}</b>（{shortDate(latest.examDate)}）</span>}
      </div>
      {needLook > 0 && <div className="ewb-gr-card__look" data-testid="grading-card-look">有 {needLook} 份卷子有题要你看一眼</div>}
      {busy.map(p => <BusyBar key={p.id} paper={p} prog={prog[p.id]} />)}
      {weak.length > 0 ? (
        <div className="ewb-gr-card__weak">
          <span className="ewb-gr-dim">还要加强</span>
          <ul>{weak.map(k => <li key={k.kp} title={k.plain}>{k.kpName}</li>)}</ul>
        </div>
      ) : papers.length === 0 ? <div className="ewb-gr-dim" data-testid="grading-card-dropnote">把卷子照片拖到这张卡片上，就是 TA 的{def.name}卷子</div> : null}
    </div>
  )
}

function useKpWeak(studentId: string, subject: string, enabled: boolean) {
  const [q] = useQueries({ queries: [{ queryKey: ['grading', 'kp', studentId, subject], queryFn: () => grading.kpStates(studentId, subject), enabled }] })
  return q
}

export default function StudentsPage() {
  const { subject } = useSubject()
  const { data: students = [], isLoading } = useStudents()
  const { data: papers = [] } = useGradePapers()
  const prog = useGradingProgress()
  useGradingActivity()   // 接上「批完提醒」（应用内提示、点系统通知打开结果页）；外壳常驻调用时这里是重复订阅，按事件序号去重
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<File[] | undefined>()
  const [pasted, setPasted] = useState<File[] | undefined>()
  const [forStudent, setForStudent] = useState<string | undefined>()
  const [q, setQ] = useState('')
  const [over, setOver] = useState(false)
  const byStudent = useMemo(() => {
    const m = new Map<string, GradePaper[]>()
    for (const p of papers) m.set(p.studentId, [...(m.get(p.studentId) ?? []), p])
    return m
  }, [papers])
  // 有卷子在分析的学员排前面，其次按最近考试时间
  const sorted = useMemo(() => [...students].sort((a, b) => {
    const ba = (byStudent.get(a.id) ?? []).some(p => isBusy(p.status)) ? 1 : 0
    const bb = (byStudent.get(b.id) ?? []).some(p => isBusy(p.status)) ? 1 : 0
    // 当前学科没有卷子的学员排在后面
    const ea = a.paperCount > 0 ? 0 : 1, eb = b.paperCount > 0 ? 0 : 1
    return ea - eb || bb - ba || (b.lastExamDate ?? '').localeCompare(a.lastExamDate ?? '')
  }), [students, byStudent, subject])

  const openUpload = (f?: File[], studentId?: string) => { setFiles(f); setPasted(undefined); setForStudent(studentId); setOpen(true) }
  // 命令面板「上传批改卷」跳到 /students?upload=1：进来就打开上传弹窗，然后把参数去掉
  const loc = useLocation(), nav = useNavigate()
  useEffect(() => {
    if (new URLSearchParams(loc.search).get('upload') !== '1') return
    openUpload()
    nav('/students', { replace: true })
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loc.search])
  // 在学员页任何地方 ⌘V / Ctrl+V 粘贴图片：直接打开上传弹窗并带上这张图
  usePasteImages(!open, fs => { setFiles(undefined); setPasted(fs); setForStudent(undefined); setOpen(true) })
  const shown = useMemo(() => { const t = q.trim().toLowerCase(); return t ? sorted.filter(s => `${s.name} ${s.code}`.toLowerCase().includes(t)) : sorted }, [sorted, q])
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault()
    ;(e.nativeEvent as unknown as { __ewbHandled?: boolean }).__ewbHandled = true
    setOver(false)
    const fs = Array.from(e.dataTransfer.files)
    if (fs.length) openUpload(fs)
  }

  return (
    <>
      <GradingTabs />
      <Page className="ewb-gr-page" data-testid="grading-students-page">
        <div className="ewb-gr-dropwrap" data-over={over ? 'true' : 'false'}
          onDragOver={e => { e.preventDefault(); setOver(true) }} onDragLeave={e => { if (e.currentTarget === e.target) setOver(false) }} onDrop={onDrop}>
          <div className="ewb-lib-head">
            <h1 className="ewb-lib-title">学员</h1>
            <div className="ewb-lib-actions">
              <Btn tone="primary" icon={Upload} onClick={() => openUpload()} data-testid="grading-upload-btn">上传批改过的卷子</Btn>
            </div>
          </div>
          <MovedBanner />
          {isLoading ? <Skeleton active /> : students.length === 0 ? (
            <EmptyState title="还没有学员" description="把家长发来的卷子照片拖进来就行，软件会自动分析错题、写好讲解和家长话术。"
              steps={['点上面的「上传批改过的卷子」，或直接把照片拖进窗口', '选这是谁的卷子（没有就直接输入名字）', '等几分钟，看结果']}
              action={<Btn tone="primary" icon={Upload} onClick={() => openUpload()} data-testid="grading-upload-empty">上传第一份卷子</Btn>} />
          ) : (
            <>
              <div className="ewb-gr-toolbar">
                <p className="ewb-lib-sub ewb-gr-hint">小提示：把家长发来的卷子照片拖进这个窗口，或者直接 <kbd>⌘V</kbd> 粘贴微信截图，就能开始。</p>
                {students.length > 6 && <Input allowClear prefix={<Search size={14} aria-hidden />} placeholder="按名字找学员" value={q} onChange={e => setQ(e.target.value)} className="ewb-gr-search" aria-label="按名字找学员" data-testid="grading-student-search" />}
              </div>
              {shown.length === 0 ? <p className="ewb-gr-dim" data-testid="grading-search-empty">没有名字里带「{q}」的学员</p> : (
                <div className="ewb-gr-grid" data-testid="grading-student-grid">
                  {shown.map(s => <StudentCard key={s.id} s={s} papers={byStudent.get(s.id) ?? []} prog={prog} onDropFiles={openUpload} />)}
                </div>
              )}
            </>
          )}
        </div>
      </Page>
      <UploadModal open={open} onClose={() => setOpen(false)} students={students} initialFiles={files} initialPasted={pasted} initialStudentId={forStudent} />
    </>
  )
}
