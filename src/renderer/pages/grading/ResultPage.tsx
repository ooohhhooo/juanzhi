import React, { useState } from 'react'
import { App, Input, Modal, Skeleton, Tabs } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Check, FileText, Image as ImageIcon, Pencil, RotateCw, Trash2, X, HelpCircle } from 'lucide-react'
import type { GradeResult } from '../../../shared/grading'
import { Btn, EmptyState, Icon, Page } from '../../design'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { isBusy, plainErr, shortDate, STATUS_PLAIN, studentName, suggestOf } from './gradingText'
import { useGradingProgress } from './useGrading'
import { BusyBar, scoreText } from './StudentsPage'
import PhotoPane from './PhotoPane'
import ReviewFlow from './ReviewFlow'
import { CourseMapTable, Overall, ParentMessage, PracticeList, WrongList } from './ResultPanels'

export default function ResultPage() {
  const { sid = '', pid = '' } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { message, modal } = App.useApp()
  const prog = useGradingProgress()
  const [tab, setTab] = useState('wrong')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [focusId, setFocusId] = useState<number | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [eTitle, setETitle] = useState('')
  const [eDate, setEDate] = useState('')
  const [busyOp, setBusyOp] = useState('')

  const { data: r, isLoading, error } = useQuery({
    queryKey: ['grading', 'result', pid], queryFn: () => grading.result(pid),
    refetchInterval: q => (q.state.data && isBusy(q.state.data.paper.status) ? 2500 : false)
  })
  const setResult = (x: GradeResult) => { qc.setQueryData(['grading', 'result', pid], x); void qc.invalidateQueries({ queryKey: ['grading'], predicate: q => q.queryKey[1] !== 'result' }) }

  if (isLoading) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  if (error || !r) return <Page className="ewb-gr-page"><EmptyState title="没找到这份卷子" description="可能已经被删除了。" action={<Btn onClick={() => nav('/students')}>回到学员</Btn>} /></Page>

  const { paper, student } = r
  const pending = r.items.filter(i => i.source === 'pending')
  const busy = isBusy(paper.status)
  const failed = paper.status === 'failed'
  const c = paper.counts
  const back = () => nav(`/students/${sid || student.id}`)

  const doExport = async (fmt: 'docx' | 'png') => {
    setBusyOp(fmt)
    try {
      const x = await grading.exportParent(pid, fmt)
      if (x.saved) message.success(x.path ? `已保存：${x.path}` : '已导出')
    } catch (e) { message.error(plainErr(e)) } finally { setBusyOp('') }
  }
  const doRetry = () => modal.confirm({
    title: '重新分析这份卷子？', content: '会把照片重新读一遍，之前你点过的「对 / 错」会清掉，并且会再用一点 AI 额度。',
    okText: '重新分析', cancelText: '先不用', okButtonProps: { 'data-testid': 'grading-retry-ok' } as never,
    onOk: async () => { try { await grading.retry(pid); void qc.invalidateQueries({ queryKey: ['grading'] }) } catch (e) { message.error(plainErr(e)) } }
  })
  const doDelete = () => modal.confirm({
    title: '删除这份卷子？', content: '这份卷子的分析结果和照片会一起删掉，删了找不回来。', okText: '删除', okType: 'danger', cancelText: '先不删',
    okButtonProps: { 'data-testid': 'grading-delete-ok' } as never,
    onOk: async () => { try { await grading.paperRemove(pid); void qc.invalidateQueries({ queryKey: ['grading'] }); message.success('已删除'); back() } catch (e) { message.error(plainErr(e)) } }
  })
  const openEdit = () => { setETitle(paper.title); setEDate(paper.examDate); setEditOpen(true) }
  const saveEdit = async () => {
    try { await grading.paperUpdate(pid, { title: eTitle.trim(), examDate: eDate }); setEditOpen(false); void qc.invalidateQueries({ queryKey: ['grading'] }) } catch (e) { message.error(plainErr(e)) }
  }

  const bulkable = pending.filter(i => suggestOf(i))
  const bulkAll = () => modal.confirm({
    title: '剩下的都照读到的批改？',
    content: `会把 ${bulkable.length} 道题照老师读到的批改定下来（打对勾的算对，打叉的算错）。${pending.length - bulkable.length > 0 ? `还有 ${pending.length - bulkable.length} 道红笔看不清的，要你自己看。` : '没有需要你再看的了。'}`,
    okText: '照读到的批改', cancelText: '先不用', okButtonProps: { 'data-testid': 'grading-banner-bulk-ok' } as never,
    onOk: async () => {
      try { setResult(await grading.review(bulkable.map(i => ({ itemId: i.id, verdict: suggestOf(i)! })))); message.success(`已照读到的批改定下 ${bulkable.length} 道题`) } catch (e) { message.error(plainErr(e)) }
    }
  })
  const pick = (id: number) => {
    const it = r.items.find(x => x.id === id)
    if (!it) return
    if (it.source === 'pending') { setReviewOpen(true); return }
    setTab('wrong'); setFocusId(id)
  }

  const tabs = [
    { key: 'wrong', label: <span data-testid="grading-tab-wrong">错题 {c.wrong + c.half}</span>, children: <WrongList r={r} focusId={focusId} /> },
    { key: 'practice', label: <span data-testid="grading-tab-practice">举一反三</span>, children: <PracticeList r={r} /> },
    { key: 'message', label: <span data-testid="grading-tab-message">家长话术</span>, children: <ParentMessage r={r} /> },
    { key: 'course', label: <span data-testid="grading-tab-course">课程对标</span>, children: <CourseMapTable r={r} /> },
    { key: 'overall', label: <span data-testid="grading-tab-overall">整卷情况</span>, children: <Overall r={r} /> }
  ]

  return (
    <Page className="ewb-gr-page" data-testid="grading-result-page">
      <button type="button" className="ewb-gr-back" onClick={back} data-testid="grading-back"><Icon as={ArrowLeft} size={16} />{studentName(student)}</button>
      <header className="ewb-gr-head">
        <div className="ewb-gr-head__main">
          <h1 className="ewb-lib-title" data-testid="grading-paper-title">{paper.title || '未命名的卷子'}</h1>
          <p className="ewb-lib-sub">{shortDate(paper.examDate)}　{studentName(student)}</p>
        </div>
        {!busy && !failed && (
          <div className="ewb-gr-head__score" data-testid="grading-score">
            <b>{scoreText(paper.scoreWritten) || '分数没读到'}</b>
            {paper.fullScore ? <span className="ewb-gr-dim">满分 {paper.fullScore}</span> : null}
          </div>
        )}
        <div className="ewb-lib-actions">
          <Btn icon={FileText} onClick={() => doExport('docx')} loading={busyOp === 'docx'} disabled={busy || failed} data-testid="grading-export-docx">导出家长版（Word）</Btn>
          <Btn icon={ImageIcon} onClick={() => doExport('png')} loading={busyOp === 'png'} disabled={busy || failed} data-testid="grading-export-png">导出图片</Btn>
          <Btn tone="quiet" icon={Pencil} onClick={openEdit} data-testid="grading-edit">改名称和日期</Btn>
          <Btn tone="quiet" icon={RotateCw} onClick={doRetry} disabled={busy} data-testid="grading-retry">重新分析</Btn>
          <Btn tone="danger" icon={Trash2} onClick={doDelete} data-testid="grading-delete">删除</Btn>
        </div>
      </header>

      {busy && (
        <div className="ewb-gr-state" data-testid="grading-busy-panel">
          <h3>{STATUS_PLAIN[paper.status]}</h3>
          <BusyBar paper={paper} prog={prog[paper.id]} />
          <p className="ewb-gr-dim">一份卷子大约要几分钟。可以离开这个页面，分析完会自动出现在学员里。</p>
        </div>
      )}
      {failed && (
        <div className="ewb-gr-state ewb-gr-state--fail" data-testid="grading-failed-panel">
          <h3><Icon as={AlertTriangle} size={18} /> 这份卷子没分析成功</h3>
          <p>{paper.statusText || '原因不明，请重试一次；还不行就换几张更清楚的照片。'}</p>
          <Btn tone="primary" icon={RotateCw} onClick={() => grading.retry(pid).then(() => qc.invalidateQueries({ queryKey: ['grading'] })).catch(e => message.error(plainErr(e)))} data-testid="grading-retry-failed">重试</Btn>
        </div>
      )}

      {!busy && !failed && (
        <>
          <section className="ewb-gr-sum" data-testid="grading-summary">
            <ul className="ewb-gr-stat">
              <li className="ewb-gr-chip ewb-gr-chip--right" data-testid="grading-count-right"><Icon as={Check} size={13} />对 {c.right} 题</li>
              <li className="ewb-gr-chip ewb-gr-chip--wrong" data-testid="grading-count-wrong"><Icon as={X} size={13} />错 {c.wrong + c.half} 题</li>
              <li className="ewb-gr-chip ewb-gr-chip--unsure" data-testid="grading-count-unsure"><Icon as={HelpCircle} size={13} />拿不准 {Math.max(c.pending, c.unknown)} 题</li>
            </ul>
            {r.summary && <p className="ewb-gr-sum__text" data-testid="grading-summary-text">{r.summary}</p>}
            {paper.photoSmall && <p className="ewb-gr-dim" data-testid="grading-small-note">这张照片比较小，有 {pending.filter(i => i.reviewReason === 'photo_small').length} 道题老师的批改看得不太清，请对着照片确认一下（大多数点「照读到的批改」就行）。</p>}
          </section>

          {pending.length > 0 && (
            <>
              <button type="button" className="ewb-gr-alert" onClick={() => setReviewOpen(true)} data-testid="grading-review-banner">
                <Icon as={HelpCircle} size={20} />
                <span>有 <b>{pending.length}</b> 道题拿不准，请看一眼</span>
                <span className="ewb-gr-alert__go">马上看 →</span>
              </button>
              {bulkable.length > 0 && <div className="ewb-gr-alert__bulk"><Btn tone="secondary" onClick={bulkAll} data-testid="grading-banner-bulk">剩下的都照读到的批改（{bulkable.length} 道）</Btn></div>}
            </>
          )}

          <div className="ewb-gr-body">
            <PhotoPane paperId={pid} items={r.items} onPick={pick} />
            <div className="ewb-gr-right" data-testid="grading-right-pane">
              <Tabs activeKey={tab} onChange={setTab} items={tabs} destroyOnHidden={false} />
            </div>
          </div>
        </>
      )}

      <ReviewFlow open={reviewOpen} items={pending} onClose={() => setReviewOpen(false)} onSaved={setResult} />
      <Modal open={editOpen} title="改考试名称和日期" onCancel={() => setEditOpen(false)} onOk={saveEdit} okText="保存" cancelText="取消" destroyOnHidden data-testid="grading-edit-modal">
        <div className="ewb-gr-fields ewb-gr-fields--col">
          <Input value={eTitle} onChange={e => setETitle(e.target.value)} placeholder="考试名称，如 期中测试" maxLength={40} data-testid="grading-edit-title" />
          <Input type="date" value={eDate} onChange={e => setEDate(e.target.value)} aria-label="考试日期" data-testid="grading-edit-date" />
        </div>
      </Modal>
    </Page>
  )
}
