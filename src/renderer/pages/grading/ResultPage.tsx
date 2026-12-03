import React, { useEffect, useState } from 'react'
import { App, Input, Modal, Select, Skeleton, Tabs } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Check, FileText, Image as ImageIcon, Pencil, RotateCw, Trash2, X, HelpCircle } from 'lucide-react'
import type { GradeResult } from '../../../shared/grading'
import { Btn, EmptyState, Icon, Page } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import { SUBJECT_IDS, SUBJECTS, asSubject } from '../../../shared/subject'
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
  const { subject } = useSubject()
  const [eSubject, setESubject] = useState<string>('english')
  const [tab, setTab] = useState('wrong')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [focusId, setFocusId] = useState<number | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [eTitle, setETitle] = useState('')
  const [eDate, setEDate] = useState('')
  const [eScore, setEScore] = useState('')
  const [retryOpen, setRetryOpen] = useState(false)
  const [busyOp, setBusyOp] = useState('')

  const { data: r, isLoading, error } = useQuery({
    queryKey: ['grading', 'result', pid], queryFn: () => grading.result(pid),
    refetchInterval: q => (q.state.data && isBusy(q.state.data.paper.status) ? 2500 : false)
  })
  // 正在看的卷子不是当前学科（切了学科）：回到学员档案，不继续显示别的学科的内容
  const paperSubject = r?.paper.subject
  const studentIdOf = r?.student.id
  useEffect(() => {
    if (paperSubject && paperSubject !== subject) nav(`/students/${sid || studentIdOf || ''}`, { replace: true })
  }, [paperSubject, subject])  // eslint-disable-line react-hooks/exhaustive-deps
  const setResult = (x: GradeResult) => { qc.setQueryData(['grading', 'result', pid], x); void qc.invalidateQueries({ queryKey: ['grading'], predicate: q => q.queryKey[1] !== 'result' }) }

  if (isLoading) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  if (error || !r) return <Page className="ewb-gr-page"><EmptyState title="没找到这份卷子" description="可能已经被删除了。" action={<Btn onClick={() => nav('/students')}>回到学员</Btn>} /></Page>

  const { paper, student } = r
  if (paper.subject !== subject) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  const pending = r.items.filter(i => i.source === 'pending')
  const busy = isBusy(paper.status)
  const failed = paper.status === 'failed'
  const c = paper.counts
  const back = () => nav(`/students/${sid || student.id}`)

  const doExport = (fmt: 'docx' | 'png') => {
    // 还有拿不准的题：先提示一句（家长版里这些题不算错也不算对），可以继续导出
    if (pending.length > 0) {
      modal.confirm({
        title: '还有题没确认', content: `还有 ${pending.length} 道题拿不准，导出的家长版里它们不会算对也不会算错。可以先看一眼再导出，也可以现在就导出。`,
        okText: '现在就导出', cancelText: '先去看一眼', okButtonProps: { 'data-testid': 'grading-export-anyway' } as never,
        onOk: () => runExport(fmt), onCancel: () => setReviewOpen(true)
      })
      return
    }
    void runExport(fmt)
  }
  const runExport = async (fmt: 'docx' | 'png') => {
    setBusyOp(fmt)
    try {
      const x = await grading.exportParent(pid, fmt)
      if (x.saved) message.success(x.path ? `已保存：${x.path}` : '已导出')
    } catch (e) { message.error(plainErr(e)) } finally { setBusyOp('') }
  }
  const doRetry = () => setRetryOpen(true)
  /** 只重写讲解和话术：保留点过的对错，不重新读照片、不花读图的钱 */
  const retryTexts = async () => {
    setRetryOpen(false)
    try { await grading.retry(pid); void qc.invalidateQueries({ queryKey: ['grading'] }) } catch (e) { message.error(plainErr(e)) }
  }
  /** 重新读照片：清掉读出的题和点过的对错，整份重来 */
  const retryReread = () => {
    setRetryOpen(false)
    modal.confirm({
      title: '重新读照片？', content: '会把这份卷子清空后整份重新读一遍：你点过的「对 / 错」会全部清掉，并且会再花一次读图的钱（要几分钟）。',
      okText: '清掉重新读', okType: 'danger', cancelText: '先不用', okButtonProps: { 'data-testid': 'grading-reread-ok' } as never,
      onOk: async () => { try { await grading.retry(pid, { reread: true }); void qc.invalidateQueries({ queryKey: ['grading'] }) } catch (e) { message.error(plainErr(e)) } }
    })
  }
  const doDelete = () => modal.confirm({
    title: '删除这份卷子？', content: '这份卷子的分析结果和照片会一起删掉，删了找不回来。', okText: '删除', okType: 'danger', cancelText: '先不删',
    okButtonProps: { 'data-testid': 'grading-delete-ok' } as never,
    onOk: async () => { try { await grading.paperRemove(pid); void qc.invalidateQueries({ queryKey: ['grading'] }); message.success('已删除'); back() } catch (e) { message.error(plainErr(e)) } }
  })
  const openEdit = () => { setESubject(paper.subject); setETitle(paper.title); setEDate(paper.examDate); setEScore(paper.scoreWritten ?? ''); setEditOpen(true) }
  const saveFields = async (changeSubject: boolean) => {
    try {
      await grading.paperUpdate(pid, { title: eTitle.trim(), examDate: eDate, scoreWritten: eScore.trim() || null, ...(changeSubject ? { subject: eSubject } : {}) })
      setEditOpen(false)
      // 改了学科：按新学科把照片整份重新读一遍（上一科读出的题和知识点不能留）
      if (changeSubject) {
        await grading.retry(pid, { reread: true })
        message.success(`已改成${SUBJECTS[asSubject(eSubject)].name}卷子，正在重新识别，几分钟后在「${SUBJECTS[asSubject(eSubject)].name}」下就能看到`, 6)
      }
      void qc.invalidateQueries({ queryKey: ['grading'] })
    } catch (e) { message.error(plainErr(e)) }
  }
  const saveEdit = () => {
    if (eSubject === paper.subject) return saveFields(false)
    const to = SUBJECTS[asSubject(eSubject)].name
    modal.confirm({
      title: `把这份卷子改成${to}卷子？`,
      content: `改了以后，这份卷子会按${to}重新识别：读出的题、你点过的对错都会清掉重来，要几分钟。改好后它会出现在「${to}」下面，现在这个学科下就看不到它了。`,
      okText: `改成${to}并重新识别`, cancelText: '先不改', okButtonProps: { 'data-testid': 'grading-subject-ok' } as never,
      onOk: () => saveFields(true)
    })
  }

  const bulkable = pending.filter(i => suggestOf(i))
  const bulkAll = () => modal.confirm({
    title: '剩下的都照读到的批改？',
    content: `会把 ${bulkable.length} 道题照老师读到的批改定下来（打对勾的算对，打叉的算错）。${pending.length - bulkable.length > 0 ? `还有 ${pending.length - bulkable.length} 道红笔看不清的，要你自己看。` : '没有需要你再看的了。'}`,
    okText: '照读到的批改', cancelText: '先不用', okButtonProps: { 'data-testid': 'grading-banner-bulk-ok' } as never,
    onOk: async () => {
      try {
        const x = await grading.review(bulkable.map(i => ({ itemId: i.id, verdict: suggestOf(i)! })))
        setResult(x)
        if (x.textsUpdated === false) message.warning(`已照读到的批改定下 ${bulkable.length} 道题，但讲解和话术没来得及更新，可以点「重新分析」再写一遍`)
        else message.success(`已照读到的批改定下 ${bulkable.length} 道题`)
      } catch (e) { message.error(plainErr(e)) }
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
        {!busy && !failed && scoreText(paper.scoreWritten) && (
          <div className="ewb-gr-head__score" data-testid="grading-score">
            <b>{scoreText(paper.scoreWritten)}</b>
            {paper.fullScore ? <span className="ewb-gr-dim">满分 {paper.fullScore}</span> : null}
          </div>
        )}
        <div className="ewb-lib-actions">
          <Btn icon={FileText} onClick={() => doExport('docx')} loading={busyOp === 'docx'} disabled={busy || failed} data-testid="grading-export-docx">导出家长版（Word）</Btn>
          <Btn icon={ImageIcon} onClick={() => doExport('png')} loading={busyOp === 'png'} disabled={busy || failed} data-testid="grading-export-png">导出图片</Btn>
          <Btn tone="quiet" icon={Pencil} onClick={openEdit} data-testid="grading-edit">改名称、日期和学科</Btn>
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
            {!scoreText(paper.scoreWritten) && <p className="ewb-gr-dim" data-testid="grading-score-missing">卷面分数没读到，可以点「改名称、日期和学科」手动填。</p>}
            {r.notice && <p className="ewb-gr-dim" data-testid="grading-notice">{r.notice}。</p>}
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
      <Modal open={retryOpen} title="重新分析这份卷子" footer={null} onCancel={() => setRetryOpen(false)} destroyOnHidden data-testid="grading-retry-modal">
        <div className="ewb-gr-fields ewb-gr-fields--col">
          <Btn tone="primary" onClick={() => void retryTexts()} data-testid="grading-retry-ok">重新写讲解和话术</Btn>
          <p className="ewb-gr-dim">保留你点过的对错，不重新读照片，不花读图的钱。</p>
          <Btn tone="danger" onClick={retryReread} data-testid="grading-retry-reread">重新读照片</Btn>
          <p className="ewb-gr-dim">把读出的题全部清掉，包括你点过的对错，再花一次读图的钱，整份重来。</p>
        </div>
      </Modal>
      <Modal open={editOpen} title="改考试名称、日期、学科和卷面分数" onCancel={() => setEditOpen(false)} onOk={saveEdit} okText="保存" cancelText="取消" destroyOnHidden data-testid="grading-edit-modal">
        <div className="ewb-gr-fields ewb-gr-fields--col">
          <Input value={eTitle} onChange={e => setETitle(e.target.value)} placeholder="考试名称，如 期中测试" maxLength={40} data-testid="grading-edit-title" />
          <Input type="date" value={eDate} onChange={e => setEDate(e.target.value)} aria-label="考试日期" data-testid="grading-edit-date" />
          <Select value={eSubject} onChange={setESubject} disabled={busy} aria-label="学科" data-testid="grading-edit-subject"
            options={SUBJECT_IDS.map(id => ({ value: id, label: `${SUBJECTS[id].name}卷子` }))} />
          {busy && <p className="ewb-gr-dim">卷子还在处理中，处理完才能改学科。</p>}
          <Input value={eScore} onChange={e => setEScore(e.target.value)} placeholder="卷面分数（老师写的总分，如 92 或 A+，没有就留空）" maxLength={20} aria-label="卷面分数" data-testid="grading-edit-score" />
        </div>
      </Modal>
    </Page>
  )
}
