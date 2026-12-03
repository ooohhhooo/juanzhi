import React, { useState } from 'react'
import { App, Dropdown, Input, Modal, Select, Skeleton, Tooltip } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { ArrowLeft, Check, FileText, MoreHorizontal, Pencil, RotateCw, Trash2, Upload, X } from 'lucide-react'
import type { StudentKpState } from '../../../shared/grading'
import { Btn, EmptyState, Icon, Page } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { gradeText, isBusy, plainErr, shortDate, STATUS_PLAIN, studentName } from './gradingText'
import { useGradePapers, useGradingProgress, useStudents } from './useGrading'
import { BusyBar, MovedBanner, scoreText } from './StudentsPage'
import UploadModal, { usePasteImages } from './UploadModal'
import { scoreFromCounts } from '../../../shared/grading-ui'

const GROUPS: Array<{ key: StudentKpState['state']; title: string; hint: string }> = [
  { key: 'fixed', title: '已经改正', hint: '以前错过，最近一次全对了' },
  { key: 'weak', title: '还要加强', hint: '最近一次还有错' },
  { key: 'ok', title: '一直掌握', hint: '每次都没错过' }
]

function Dots({ s }: { s: StudentKpState }) {
  return (
    <span className="ewb-gr-dots" aria-label="历次对错">
      {s.history.map(h => {
        const bad = h.wrong > 0
        return (
          <Tooltip key={h.paperId} title={`${shortDate(h.examDate)}：对 ${h.right} 错 ${h.wrong}`}>
            <span className={`ewb-gr-dot ${bad ? 'ewb-gr-dot--bad' : 'ewb-gr-dot--ok'}`}>{bad ? <X size={11} strokeWidth={3.5} /> : <Check size={11} strokeWidth={3.5} />}</span>
          </Tooltip>
        )
      })}
    </span>
  )
}

export default function StudentDetail() {
  const { sid = '' } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { message, modal } = App.useApp()
  const { subject, def } = useSubject()
  const { data: students = [], isLoading } = useStudents()
  const { data: papers = [] } = useGradePapers(sid)
  const { data: kps = [] } = useQuery({ queryKey: ['grading', 'kp', sid, subject], queryFn: () => grading.kpStates(sid, subject) })
  const prog = useGradingProgress()
  const [uploadOpen, setUploadOpen] = useState(false)
  const [pasted, setPasted] = useState<File[] | undefined>()
  usePasteImages(!uploadOpen, fs => { setPasted(fs); setUploadOpen(true) })
  const [editOpen, setEditOpen] = useState(false)
  const [form, setForm] = useState({ name: '', grade: null as number | null, school: '', note: '' })
  const [reporting, setReporting] = useState(false)
  const s = students.find(x => x.id === sid)

  if (isLoading) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  if (!s) return <Page className="ewb-gr-page"><EmptyState title="没找到这位学员" action={<Btn onClick={() => nav('/students')}>回到学员</Btn>} /></Page>

  const sorted = [...papers].sort((a, b) => b.examDate.localeCompare(a.examDate))
  const refresh = () => qc.invalidateQueries({ queryKey: ['grading'] })

  const openEdit = () => { setForm({ name: s.name, grade: s.grade, school: s.school, note: s.note }); setEditOpen(true) }
  const saveEdit = async () => {
    try { await grading.studentSave({ id: s.id, ...form }); setEditOpen(false); void refresh() } catch (e) { message.error(plainErr(e)) }
  }
  const remove = () => modal.confirm({
    title: `删除「${studentName(s)}」？`,
    content: s.allPaperCount > 0 ? `会把这位学员的 ${s.allPaperCount} 份卷子（英语、数学、语文都算，含分析结果和照片）一起删掉，删了找不回来。` : '这位学员还没有卷子，直接删掉。',
    okText: '删除', okType: 'danger', cancelText: '先不删', okButtonProps: { 'data-testid': 'grading-student-delete-ok' } as never,
    onOk: async () => { try { await grading.studentRemove(s.id); void refresh(); message.success('已删除'); nav('/students') } catch (e) { message.error(plainErr(e)) } }
  })
  const report = async () => {
    setReporting(true)
    try {
      const x = await grading.renewalReport(s.id, subject)
      if (x.saved) message.success(x.path ? `续报报告已保存：${x.path}` : '续报报告已生成')
    } catch (e) { message.error(plainErr(e)) } finally { setReporting(false) }
  }

  return (
    <Page className="ewb-gr-page" data-testid="grading-student-page">
      <button type="button" className="ewb-gr-back" onClick={() => nav('/students')} data-testid="grading-back"><Icon as={ArrowLeft} size={16} />全部学员</button>
      <header className="ewb-gr-head">
        <div className="ewb-gr-head__main">
          <h1 className="ewb-lib-title" data-testid="grading-student-name">{studentName(s)}</h1>
          <p className="ewb-lib-sub">{[s.name ? s.code : '', gradeText(s.grade), s.school, s.note].filter(Boolean).join(' · ') || '还没有填年级、学校'}</p>
        </div>
        <div className="ewb-lib-actions">
          <Btn tone="primary" icon={Upload} onClick={() => setUploadOpen(true)} data-testid="grading-upload-btn">上传这位的{def.name}卷子</Btn>
          <Btn icon={FileText} onClick={report} loading={reporting} disabled={s.paperCount === 0} data-testid="grading-renewal">生成续报报告</Btn>
          <Btn tone="quiet" icon={Pencil} onClick={openEdit} data-testid="grading-student-edit">编辑信息</Btn>
          <Dropdown trigger={['click']} placement="bottomRight" menu={{ items: [{ key: 'delete', icon: <Icon as={Trash2} size={15} />, label: '删除学员', danger: true, 'data-testid': 'grading-student-delete' }], onClick: ({ key }) => { if (key === 'delete') remove() } }}>
            <Btn icon={MoreHorizontal} data-testid="grading-student-more">更多</Btn>
          </Dropdown>
        </div>
      </header>

      <MovedBanner studentId={s.id} />
      <h2 className="ewb-gr-h2">{def.name}卷子</h2>
      {sorted.length === 0 ? (
         <EmptyState inline title={`${def.name}还没有卷子`} description={s.allPaperCount > 0 ? `这位学员在别的学科有 ${s.allPaperCount} 份卷子，在左边栏顶部切换学科就能看到。` : '把家长发来的卷子照片拖进来就行。'} action={<Btn tone="primary" icon={Upload} onClick={() => setUploadOpen(true)}>上传第一份</Btn>} />
      ) : (
        <ol className="ewb-gr-timeline" data-testid="grading-timeline">
          {sorted.map(p => {
            const sc = scoreFromCounts(p.counts, p.fullScore)
            const open = () => nav(`/students/${s.id}/papers/${p.id}`)
            return (
              <li key={p.id}>
                <div className="ewb-gr-tl" role="link" tabIndex={0} onClick={open} onKeyDown={e => { if (e.key === 'Enter') open() }} data-testid="grading-paper-row">
                  <span className="ewb-gr-tl__date">{shortDate(p.examDate)}</span>
                  <span className="ewb-gr-tl__title">{p.title || '未命名的卷子'}</span>
                  <span className="ewb-gr-tl__score" data-testid="grading-paper-score">{isBusy(p.status) || p.status === 'failed' ? '' : sc != null ? `${sc} 分` : scoreText(p.scoreWritten) || '—'}</span>
                  <span className="ewb-gr-tl__wrong">
                    {isBusy(p.status) ? null : p.status === 'failed' ? <span className="ewb-gr-chip ewb-gr-chip--wrong">没分析成功</span>
                      : <>错 {p.counts.wrong + p.counts.half} 题{p.status === 'review' && <span className="ewb-gr-chip ewb-gr-chip--unsure">有 {p.counts.pending} 题要看一眼</span>}</>}
                  </span>
                  {isBusy(p.status) && <span className="ewb-gr-tl__busy"><BusyBar paper={p} prog={prog[p.id]} /></span>}
                  {p.status === 'failed' && (
                    <span className="ewb-gr-tl__busy ewb-gr-tl__fail" data-testid="grading-paper-fail">
                      <span className="ewb-gr-dim">原因：{p.statusText || '原因不明，请重试一次'}</span>
                      <Btn tone="secondary" icon={RotateCw} onClick={e => { e.stopPropagation(); void grading.retry(p.id).then(() => refresh()).catch(err => message.error(plainErr(err))) }} data-testid="grading-paper-retry">重试</Btn>
                    </span>
                  )}
                  <span className="sr-only">{STATUS_PLAIN[p.status]}</span>
                </div>
              </li>
            )
          })}
        </ol>
      )}

      <h2 className="ewb-gr-h2">{def.name}知识点的变化</h2>
      {kps.length === 0 ? <EmptyState inline title="还没有数据" description="传了卷子、分析完成后，这里会显示哪些知识点改正了、哪些还要加强。" /> : (
        <div className="ewb-gr-kpcols" data-testid="grading-kp-cols">
          {GROUPS.map(g => {
            const list = kps.filter(k => k.state === g.key)
            return (
              <section key={g.key} className={`ewb-gr-kpcol ewb-gr-kpcol--${g.key}`} data-testid={`grading-kp-${g.key}`}>
                <span className={`ewb-gr-pill ewb-gr-pill--${g.key}`} data-testid={`grading-kp-pill-${g.key}`}>{g.title} · {list.length}</span>
                <p className="ewb-gr-dim">{g.hint}</p>
                {list.length === 0 ? <p className="ewb-gr-dim">暂时没有</p> : (
                  <ul>{list.map(k => (
                    <li key={k.kp} data-testid="grading-kp-item"><b>{k.kpName}</b>{k.plain && <span className="ewb-gr-dim">{k.plain}</span>}<Dots s={k} /></li>
                  ))}</ul>
                )}
              </section>
            )
          })}
        </div>
      )}

      <UploadModal open={uploadOpen} onClose={() => { setUploadOpen(false); setPasted(undefined) }} students={students} initialStudentId={s.id} initialPasted={pasted} />
      <Modal open={editOpen} title="编辑学员信息" onCancel={() => setEditOpen(false)} onOk={saveEdit} okText="保存" cancelText="取消" destroyOnHidden data-testid="grading-student-modal">
        <div className="ewb-gr-fields ewb-gr-fields--col">
          <Input value={form.name} onChange={e => setForm({ ...form, name: e.target.value })} placeholder={`名字（不填就显示 ${s.code}）`} maxLength={20} data-testid="grading-student-name-input" />
          <Select value={form.grade ?? undefined} allowClear placeholder="年级" onChange={v => setForm({ ...form, grade: v ?? null })} options={[1, 2, 3, 4, 5, 6].map(n => ({ value: n, label: `${n}年级` }))} data-testid="grading-student-grade" />
          <Input value={form.school} onChange={e => setForm({ ...form, school: e.target.value })} placeholder="学校（可以不填）" maxLength={30} data-testid="grading-student-school" />
          <Input.TextArea value={form.note} onChange={e => setForm({ ...form, note: e.target.value })} placeholder="备注，比如家长关心什么（可以不填）" autoSize={{ minRows: 2, maxRows: 5 }} maxLength={200} data-testid="grading-student-note" />
        </div>
      </Modal>
    </Page>
  )
}
