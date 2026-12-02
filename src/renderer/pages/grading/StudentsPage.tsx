import React, { useMemo, useState } from 'react'
import { Segmented, Skeleton } from 'antd'
import { useQueries } from '@tanstack/react-query'
import { useLocation, useNavigate } from 'react-router-dom'
import { Upload, UserRound } from 'lucide-react'
import type { GradePaper, Student } from '../../../shared/grading'
import { Btn, EmptyState, Icon, Page } from '../../design'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { gradeText, isBusy, shortDate, studentName, STATUS_PLAIN } from './gradingText'
import { useGradePapers, useGradingProgress, useStudents } from './useGrading'
import UploadModal from './UploadModal'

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

export function scoreText(s: string | null): string {
  if (!s) return ''
  return /^\d+(\.\d+)?$/.test(s.trim()) ? `${s.trim()} 分` : s
}

export function progressPct(p?: JobProgress): number {
  if (!p) return 0
  const v = p.progress > 1 ? p.progress : p.progress * 100
  return Math.max(3, Math.min(99, Math.round(v)))
}

/** 处理中的进度条 + 白话说明 */
export function BusyBar({ paper, prog }: { paper: GradePaper; prog?: JobProgress }) {
  return (
    <div className="ewb-gr-busy" data-testid="grading-busy" role="status">
      <div className="ewb-gr-busy__bar"><i style={{ width: `${progressPct(prog)}%` }} /></div>
      <span>{prog?.message || STATUS_PLAIN[paper.status]}…</span>
    </div>
  )
}

function StudentCard({ s, papers, prog }: { s: Student; papers: GradePaper[]; prog: Record<string, JobProgress> }) {
  const nav = useNavigate()
  const latest = papers.filter(p => p.status === 'done' || p.status === 'review').sort((a, b) => b.examDate.localeCompare(a.examDate))[0]
  const busy = papers.filter(p => isBusy(p.status))
  const { data: kp = [] } = useKpWeak(s.id, papers.length > 0)
  const weak = kp.filter(k => k.state === 'weak').slice(0, 3)
  const needLook = papers.filter(p => p.status === 'review').length
  return (
    <div className="ewb-gr-card" role="link" tabIndex={0} data-testid="grading-student-card" data-student-id={s.id}
      onClick={() => nav(`/students/${s.id}`)} onKeyDown={e => { if (e.key === 'Enter') nav(`/students/${s.id}`) }}>
      <div className="ewb-gr-card__head">
        <span className="ewb-gr-card__avatar" aria-hidden><Icon as={UserRound} size={20} /></span>
        <div className="ewb-gr-card__name">
          <b>{studentName(s)}</b>
          <span className="ewb-gr-dim">{[gradeText(s.grade), s.name ? s.code : ''].filter(Boolean).join(' · ') || ' '}</span>
        </div>
      </div>
      <div className="ewb-gr-card__facts">
        <span>{s.paperCount} 份卷子</span>
        {latest && <span>最近一次 <b>{scoreText(latest.scoreWritten) || `错 ${latest.counts.wrong} 题`}</b>（{shortDate(latest.examDate)}）</span>}
      </div>
      {needLook > 0 && <div className="ewb-gr-card__look">有 {needLook} 份卷子有题要你看一眼</div>}
      {busy.map(p => <BusyBar key={p.id} paper={p} prog={prog[p.id]} />)}
      {weak.length > 0 ? (
        <div className="ewb-gr-card__weak">
          <span className="ewb-gr-dim">还要加强</span>
          <ul>{weak.map(k => <li key={k.kp} title={k.plain}>{k.kpName}</li>)}</ul>
        </div>
      ) : papers.length === 0 ? <div className="ewb-gr-dim">还没有卷子，点上面的按钮传第一份</div> : null}
    </div>
  )
}

function useKpWeak(studentId: string, enabled: boolean) {
  const [q] = useQueries({ queries: [{ queryKey: ['grading', 'kp', studentId], queryFn: () => grading.kpStates(studentId), enabled }] })
  return q
}

export default function StudentsPage() {
  const { data: students = [], isLoading } = useStudents()
  const { data: papers = [] } = useGradePapers()
  const prog = useGradingProgress()
  const [open, setOpen] = useState(false)
  const [files, setFiles] = useState<File[] | undefined>()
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
    return bb - ba || (b.lastExamDate ?? '').localeCompare(a.lastExamDate ?? '')
  }), [students, byStudent])

  const openUpload = (f?: File[]) => { setFiles(f); setOpen(true) }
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
          {isLoading ? <Skeleton active /> : students.length === 0 ? (
            <EmptyState title="还没有学员" description="把家长发来的卷子照片拖进来就行，软件会自动分析错题、写好讲解和家长话术。"
              steps={['点上面的「上传批改过的卷子」，或直接把照片拖进窗口', '选这是谁的卷子（没有就直接输入名字）', '等几分钟，看结果']}
              action={<Btn tone="primary" icon={Upload} onClick={() => openUpload()} data-testid="grading-upload-empty">上传第一份卷子</Btn>} />
          ) : (
            <>
              <p className="ewb-lib-sub ewb-gr-hint">小提示：直接把家长发来的卷子照片拖进这个窗口就能开始。</p>
              <div className="ewb-gr-grid" data-testid="grading-student-grid">
                {sorted.map(s => <StudentCard key={s.id} s={s} papers={byStudent.get(s.id) ?? []} prog={prog} />)}
              </div>
            </>
          )}
        </div>
      </Page>
      <UploadModal open={open} onClose={() => setOpen(false)} students={students} initialFiles={files} />
    </>
  )
}
