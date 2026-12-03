import React, { useEffect, useMemo, useRef, useState } from 'react'
import { App, Dropdown, Input, Modal, Select, Skeleton, Tabs } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useNavigate, useParams } from 'react-router-dom'
import { AlertTriangle, ArrowLeft, Bell, FileText, Image as ImageIcon, MoreHorizontal, Pencil, RotateCw, Trash2 } from 'lucide-react'
import type { GradeResult, Verdict } from '../../../shared/grading'
import { computeScore } from '../../../shared/grading-ui'
import { Btn, EmptyState, Icon, Page } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import { useUndoToast } from '../../components/UndoToast'
import { SUBJECT_IDS, SUBJECTS, asSubject } from '../../../shared/subject'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { isBusy, markKind, plainErr, shortDate, studentName, suggestOf } from './gradingText'
import { useGradePapers, useGradingProgress } from './useGrading'
import PhotoPane, { stageItemsOf } from './PhotoPane'
import ReviewFlow from './ReviewFlow'
import WaitingWorkspace from './WaitingWorkspace'
import { ScoreBlock, useScoreReveal } from './ScoreReveal'
import { CourseMapTable, Overall, ParentMessage, PracticeList, WrongList } from './ResultPanels'

/** 点页边标牌改对错后，先在本地把这道题和统计改掉（分数马上重算），再让主进程存下并重写讲解 */
function withVerdict(r: GradeResult, itemId: number, v: Verdict): GradeResult {
  const items = r.items.map(i => (i.id === itemId ? { ...i, verdict: v, source: 'human' as const, reviewReason: null } : i))
  const c = { total: items.length, right: 0, wrong: 0, half: 0, unknown: 0, pending: 0 }
  for (const i of items) {
    if (i.source === 'pending') c.pending++
    else if (i.verdict === 'right') c.right++
    else if (i.verdict === 'wrong') c.wrong++
    else if (i.verdict === 'half') c.half++
    else c.unknown++
  }
  return { ...r, items, paper: { ...r.paper, counts: c } }
}

export default function ResultPage() {
  const { sid = '', pid = '' } = useParams()
  const nav = useNavigate()
  const qc = useQueryClient()
  const { message, modal } = App.useApp()
  const undo = useUndoToast()
  const prog = useGradingProgress()
  const { subject } = useSubject()
  const { data: allPapers = [] } = useGradePapers()
  const [eSubject, setESubject] = useState<string>('english')
  const [tab, setTab] = useState('wrong')
  const [reviewOpen, setReviewOpen] = useState(false)
  const [activeId, setActiveId] = useState<number | null>(null)
  const [zoomKey, setZoomKey] = useState<string | null>(null)
  const [editOpen, setEditOpen] = useState(false)
  const [eTitle, setETitle] = useState('')
  const [eDate, setEDate] = useState('')
  const [eScore, setEScore] = useState('')
  const [retryOpen, setRetryOpen] = useState(false)
  const [busyOp, setBusyOp] = useState('')
  const [saving, setSaving] = useState(0)
  const markSeq = useRef(0)   // 点标牌的请求序号：只认最新一次的返回值

  const { data: r, isLoading, error } = useQuery({
    queryKey: ['grading', 'result', pid], queryFn: () => grading.result(pid),
    refetchInterval: q => (q.state.data && isBusy(q.state.data.paper.status) ? 2500 : false)
  })
  const { data: prefs } = useQuery({ queryKey: ['grading', 'prefs'], queryFn: () => grading.prefsGet() })
  // 正在看的卷子不是当前学科（切了学科）：回到学员档案，不继续显示别的学科的内容
  const paperSubject = r?.paper.subject
  const studentIdOf = r?.student.id
  useEffect(() => {
    if (paperSubject && paperSubject !== subject) nav(`/students/${sid || studentIdOf || ''}`, { replace: true })
  }, [paperSubject, subject])  // eslint-disable-line react-hooks/exhaustive-deps
  const setResult = (x: GradeResult) => { qc.setQueryData(['grading', 'result', pid], x); void qc.invalidateQueries({ queryKey: ['grading'], predicate: q => q.queryKey[1] !== 'result' }) }

  // Esc 回到整页（有弹窗开着时不管）
  useEffect(() => {
    if (!zoomKey) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || reviewOpen || document.querySelector('.ant-modal-wrap, .ant-popover')) return
      setZoomKey(null)
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [zoomKey, reviewOpen])

  const stageItems = useMemo(() => (r ? stageItemsOf(r.items) : []), [r])
  const scoreInfo = useMemo(() => (r && !isBusy(r.paper.status) && r.paper.status !== 'failed' ? computeScore(r.items, r.paper.fullScore) : null), [r])
  const reveal = useScoreReveal(pid, scoreInfo, r?.paper.scoreWritten)

  if (isLoading) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  if (error || !r) return <Page className="ewb-gr-page"><EmptyState title="没找到这份卷子" description="可能已经被删除了。" action={<Btn onClick={() => nav('/students')}>回到学员</Btn>} /></Page>

  const { paper, student } = r
  if (paper.subject !== subject) return <Page className="ewb-gr-page"><Skeleton active /></Page>
  const pending = r.items.filter(i => i.source === 'pending')
  const smallN = pending.filter(i => i.reviewReason === 'photo_small').length
  const busy = isBusy(paper.status)
  const failed = paper.status === 'failed'
  const back = () => nav(`/students/${sid || student.id}`)
  const wrongItems = r.items.filter(i => markKind(i) === 'wrong')
  const shownActive = wrongItems.some(i => i.id === activeId) ? activeId : wrongItems[0]?.id ?? null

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
  /** 删除不再弹确认框：先隐藏、回到学员页，8 秒内可以撤销，时间到了才真正删 */
  const doDelete = () => {
    const title = paper.title || '这份卷子'
    undo({
      id: pid, text: `已删除《${title}》`,
      begin: () => grading.removeLater(pid),
      revert: () => grading.undoRemove(pid),
      onUndo: () => { void qc.invalidateQueries({ queryKey: ['grading'] }) },
      onCommitted: () => { void qc.invalidateQueries({ queryKey: ['grading'] }) },
      onError: e => message.error(plainErr(e))
    })
    back()
  }
  const openEdit = () => { setESubject(paper.subject); setETitle(paper.title); setEDate(paper.examDate); setEScore(paper.scoreWritten ?? ''); setEditOpen(true) }
  const saveFields = async (changeSubject: boolean) => {
    try {
      await grading.paperUpdate(pid, { title: eTitle.trim(), examDate: eDate, scoreWritten: eScore.trim() || null, ...(changeSubject ? { subject: eSubject } : {}) })
      setEditOpen(false)
      // 改了学科：主进程已经按新学科把照片整份重新排队读（上一科读出的题和知识点同时清掉）
      if (changeSubject) {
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

  /** 点页边标牌改对错：分数先在本地重算并滚动，再存到主进程（会重写讲解和话术，要几秒） */
  const markItem = async (_key: string, id: number, v: Verdict) => {
    const cur = qc.getQueryData<GradeResult>(['grading', 'result', pid]) ?? r
    const it = cur.items.find(x => x.id === id)
    if (!it || (it.source !== 'pending' && it.verdict === v)) return
    qc.setQueryData(['grading', 'result', pid], withVerdict(cur, id, v))
    setSaving(n => n + 1)
    const mine = ++markSeq.current
    try {
      // 主进程对同一张卷子的「看一眼」是一个接一个跑的；快速连点时，只认最后一次的返回值，旧的丢掉，免得分数回弹
      const x = await grading.review([{ itemId: id, verdict: v }])
      if (mine !== markSeq.current) return
      setResult(x)
      if (x.textsUpdated === false) message.warning('对错已保存，但讲解和话术没来得及更新，可以点「重新分析」再写一遍')
    } catch (e) {
      message.error(plainErr(e))
      void qc.invalidateQueries({ queryKey: ['grading'] })
    } finally { setSaving(n => n - 1) }
  }
  const pickStage = (key: string) => {
    const it = stageItems.find(x => x.key === key)
    if (!it || it.id == null) return
    if (it.kind === 'unsure') { setReviewOpen(true); return }
    setTab('wrong'); setActiveId(it.id); setZoomKey(key)
  }
  const selectCard = (id: number) => { setActiveId(id); setZoomKey(`i${id}`) }
  const leave = () => { message.success(prefs?.notify === false ? '好，你先忙别的' : '好，批完会提醒你'); back() }

  const tabs = [
    { key: 'wrong', label: <span data-testid="grading-tab-wrong">错题 <sup className="ewb-gr-tabn">{wrongItems.length}</sup></span>, children: <WrongList r={r} activeId={shownActive} zoomed={!!zoomKey} onSelect={selectCard} /> },
    { key: 'practice', label: <span data-testid="grading-tab-practice">举一反三</span>, children: <PracticeList r={r} /> },
    { key: 'message', label: <span data-testid="grading-tab-message">家长话术</span>, children: <ParentMessage r={r} /> },
    { key: 'course', label: <span data-testid="grading-tab-course">课程对标</span>, children: <CourseMapTable r={r} /> },
    { key: 'overall', label: <span data-testid="grading-tab-overall">整卷情况</span>, children: <Overall r={r} /> }
  ]

  const moreItems = [
    ...(pending.length > 0 && !busy && !failed ? [{ key: 'docx', icon: <Icon as={FileText} size={15} />, label: '导出家长版（Word）', 'data-testid': 'grading-export-docx' }] : []),
    { key: 'edit', icon: <Icon as={Pencil} size={15} />, label: '改名称、日期和学科', 'data-testid': 'grading-edit' },
    { key: 'delete', icon: <Icon as={Trash2} size={15} />, label: '删除这份卷子', danger: true, 'data-testid': 'grading-delete' }
  ]
  const onMore = ({ key }: { key: string }) => { if (key === 'edit') openEdit(); else if (key === 'delete') doDelete(); else if (key === 'docx') doExport('docx') }
  const queuedBehind = allPapers.filter(p => p.status === 'queued' && p.id !== pid).length

  return (
    <Page className="ewb-gr-page" data-testid="grading-result-page">
      <div className="ewb-gr-bar">
        <button type="button" className="ewb-gr-back" onClick={back} data-testid="grading-back"><Icon as={ArrowLeft} size={16} />{studentName(student)}{student.grade ? ` · ${student.grade}年级` : ''}</button>
        <div className="ewb-gr-bar__acts">
          {busy ? (
            <Btn tone="primary" icon={Bell} onClick={leave} data-testid="grading-leave">{prefs?.notify === false ? '先去忙别的' : '先去忙别的，好了提醒我'}</Btn>
          ) : !failed && (
            <>
              <Btn tone="quiet" icon={RotateCw} onClick={doRetry} data-testid="grading-retry">重新分析</Btn>
              <Btn icon={ImageIcon} onClick={() => doExport('png')} loading={busyOp === 'png'} data-testid="grading-export-png">导出图片</Btn>
              {pending.length > 0
                ? <Btn tone="primary" onClick={() => setReviewOpen(true)} data-testid="grading-primary">先确认 {pending.length} 道拿不准的题</Btn>
                : <Btn tone="primary" icon={FileText} onClick={() => doExport('docx')} loading={busyOp === 'docx'} data-testid="grading-primary">导出家长版</Btn>}
            </>
          )}
          <Dropdown menu={{ items: moreItems, onClick: onMore }} trigger={['click']} placement="bottomRight">
            <Btn icon={MoreHorizontal} data-testid="grading-more">更多</Btn>
          </Dropdown>
        </div>
      </div>

      <header className="ewb-gr-head2">
        <div className="ewb-gr-head2__main">
          <h1 className="ewb-lib-title" data-testid="grading-paper-title">{paper.title || '未命名的卷子'}</h1>
          <p className="ewb-lib-sub">
            {busy ? '刚刚上传' : shortDate(paper.examDate)} · {paper.photoCount} 张照片 · 以学校老师的红笔批改为准
          </p>
          {!busy && !failed && r.summary && <p className="ewb-gr-sum__text" data-testid="grading-summary-text">{r.summary}</p>}
        </div>
        {scoreInfo && <ScoreBlock info={scoreInfo} reveal={reveal} written={paper.scoreWritten} fullScore={paper.fullScore} />}
      </header>

      {busy && <WaitingWorkspace r={r} prog={prog[pid]} queuedBehind={queuedBehind} />}
      {failed && (
        <div className="ewb-gr-state ewb-gr-state--fail" data-testid="grading-failed-panel">
          <h3><Icon as={AlertTriangle} size={18} /> 这份卷子没分析成功</h3>
          <p>{paper.statusText || '原因不明，请重试一次；还不行就换几张更清楚的照片。'}</p>
          <Btn tone="primary" icon={RotateCw} onClick={() => grading.retry(pid).then(() => qc.invalidateQueries({ queryKey: ['grading'] })).catch(e => message.error(plainErr(e)))} data-testid="grading-retry-failed">重试</Btn>
        </div>
      )}

      {!busy && !failed && (
        <div className="ewb-gr-notes">
          {r.notice && <p className="ewb-gr-dim" data-testid="grading-notice">{r.notice}。</p>}
          {paper.photoSmall && smallN > 0 && <p className="ewb-gr-dim" data-testid="grading-small-note">这张照片比较小，有 {smallN} 道题老师的批改看得不太清，请对着照片确认一下（大多数点「照读到的批改」就行）。</p>}
          {pending.length > 0 && bulkable.length > 0 && <Btn tone="quiet" onClick={bulkAll} data-testid="grading-banner-bulk">剩下的都照读到的批改（{bulkable.length} 道）</Btn>}
        </div>
      )}

      {!busy && !failed && (
        <div className="ewb-gr-body ewb-gr-body--in">
          <PhotoPane paperId={pid} items={stageItems} onPick={pickStage} onMark={markItem} focusKey={zoomKey} onClearFocus={() => setZoomKey(null)}
            caption={<>老师判错了？点页边的「对 / 错」就能改，分数马上重算{saving > 0 ? ' · 正在更新讲解…' : ''}{zoomKey ? <> · <kbd>Esc</kbd> 看整页</> : null}</>} />
          <div className="ewb-gr-right" data-testid="grading-right-pane">
            <Tabs activeKey={tab} onChange={setTab} items={tabs} destroyOnHidden={false} />
          </div>
        </div>
      )}

      <ReviewFlow open={reviewOpen} items={pending} onClose={() => setReviewOpen(false)} onSaved={setResult} />
      <Modal open={retryOpen} title="重新分析这份卷子" footer={null} onCancel={() => setRetryOpen(false)} destroyOnHidden data-testid="grading-retry-modal">
        <div className="ewb-gr-fields ewb-gr-fields--col">
          <Btn tone="secondary" onClick={() => void retryTexts()} data-testid="grading-retry-ok">重新写讲解和话术</Btn>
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
