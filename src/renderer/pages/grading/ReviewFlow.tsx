import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { App, Modal, Skeleton } from 'antd'
import { useQuery, useQueryClient } from '@tanstack/react-query'
import { Check, ChevronLeft, SkipForward, Undo2, X } from 'lucide-react'
import type { GradeItem, GradeReviewReq, GradeResult, Verdict } from '../../../shared/grading'
import { Btn, Icon } from '../../design'
import { grading } from './gradingApi'
import { itemLabel, plainErr, REASON_PLAIN, suggestOf } from './gradingText'
import { reducedMotion } from './ScoreReveal'

const NO_ANSWER = new Set(['', '?', '？', '听力'])
const MARK_PLAIN: Record<GradeItem['teacherMark'], string> = { right: '打了对勾', wrong: '打了叉', none: '没有看到批改记号', unclear: '批改记号看不清' }

/**
 * 逐题确认：一次一道，显示这道题的小截图 + 为什么拿不准 + 孩子的答案和参考答案；点「对 / 错 / 跳过」。
 * 做法：点的结果先记在本地，全部点完（或点「先到这里」）时一次性调 review。
 * 这样老师中途想改上一题可以退回去改，而且 review 每次都会重算统计、话术和总结，调一次比每题调一次省钱省时间。
 */
export default function ReviewFlow({ open, items, onClose, onSaved }: { open: boolean; items: GradeItem[]; onClose: () => void; onSaved: (r: GradeResult) => void }) {
  const { message, modal } = App.useApp()
  const [idx, setIdx] = useState(0)
  const [picked, setPicked] = useState<Record<number, Verdict | 'skip'>>({})
  const [saving, setSaving] = useState(false)
  const [list, setList] = useState<GradeItem[]>([])
  // 二级确认框开着时，键盘快捷键不能生效（回车是在确认框里点确定，不是定对错）
  const confirmOpen = useRef(false)
  const qc = useQueryClient()
  /** 点过的顺序（撤销上一题用）；刚点掉的那张卡按方向飞出去（240ms），数据已经切到下一题，飞出的只是一张留影 */
  const [order, setOrder] = useState<number[]>([])
  const [ghost, setGhost] = useState<{ n: number; dir: 'left' | 'right' | 'skip'; crop: string | null; label: string } | null>(null)
  const [bounce, setBounce] = useState<{ n: number; v: Verdict | 'skip' } | null>(null)
  const seq = useRef(0)

  useEffect(() => { if (open) { setList(items); setIdx(0); setPicked({}); setOrder([]); setGhost(null); setSaving(false) } }, [open])  // eslint-disable-line react-hooks/exhaustive-deps
  const cur = list[idx]
  const { data: crop, isLoading } = useQuery({ queryKey: ['grading', 'crop', cur?.id], queryFn: () => grading.crop(cur!.id), enabled: !!cur, staleTime: 5 * 60_000 })

  const save = useCallback(async (p: Record<number, Verdict | 'skip'>) => {
    const reqs: GradeReviewReq[] = Object.entries(p).filter(([, v]) => v !== 'skip').map(([id, v]) => ({ itemId: Number(id), verdict: v as Verdict }))
    if (!reqs.length) { onClose(); return }
    setSaving(true)
    try {
      const r = await grading.review(reqs)
      if (r.textsUpdated === false) message.warning(`已记下 ${reqs.length} 道题的对错，但讲解和话术没来得及更新，可以点「重新分析」再写一遍`)
      else message.success(`已记下 ${reqs.length} 道题，统计和话术已更新`)
      onSaved(r)
      onClose()
    } catch (e) { message.error(plainErr(e)); setSaving(false) }
  }, [message, onClose, onSaved])

  const choose = useCallback((v: Verdict | 'skip') => {
    if (!cur || saving) return
    const next = { ...picked, [cur.id]: v }
    setPicked(next)
    setOrder(o => [...o.filter(x => x !== cur.id), cur.id])
    if (!reducedMotion()) {
      seq.current += 1
      setBounce({ n: seq.current, v })
      setGhost({ n: seq.current, dir: v === 'right' ? 'left' : v === 'skip' ? 'skip' : 'right', crop: qc.getQueryData<string | null>(['grading', 'crop', cur.id]) ?? null, label: itemLabel(cur) })
    }
    if (idx + 1 >= list.length) void save(next)
    else setIdx(idx + 1)
  }, [cur, idx, list.length, picked, save, saving, qc])

  /** 撤销上一题：把最后点的那道题的结果收回，退回去重新选 */
  const undoLast = useCallback(() => {
    if (saving) return
    const last = order[order.length - 1]
    if (last == null) return
    const at = list.findIndex(x => x.id === last)
    setOrder(o => o.slice(0, -1))
    setPicked(p => { const n = { ...p }; delete n[last]; return n })
    setGhost(null)
    if (at >= 0) setIdx(at)
  }, [order, list, saving])

  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => {
      if (e.isComposing || e.keyCode === 229) return
      const t = e.target as HTMLElement | null
      // 焦点在输入框里时 ⌘Z 归输入框自己的撤销
      if ((e.metaKey || e.ctrlKey) && !e.shiftKey && e.key.toLowerCase() === 'z') {
        if (t && (t.isContentEditable || /^(INPUT|TEXTAREA)$/.test(t.tagName))) return
        e.preventDefault(); undoLast(); return
      }
      if (t && /^(INPUT|TEXTAREA|SELECT)$/.test(t.tagName)) return
      if (confirmOpen.current || document.querySelector('.ant-modal-confirm')) return
      if (e.key === 'ArrowLeft') { e.preventDefault(); choose('right') }
      else if (e.key === 'ArrowRight') { e.preventDefault(); choose('wrong') }
      else if (e.key === ' ' || e.key === 'ArrowDown') { e.preventDefault(); choose('skip') }
      else if (e.key === 'Enter') { const sg = cur ? suggestOf(cur) : null; if (sg) { e.preventDefault(); choose(sg) } }
      else if (e.key === 'ArrowUp' && idx > 0) { e.preventDefault(); setIdx(idx - 1) }
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [open, choose, idx, cur, undoLast])

  const open_ = (id: number) => !picked[id] || picked[id] === 'skip'   // 没点过，或点了跳过，都算还没定
  const bulk = useMemo(() => list.filter(it => open_(it.id) && suggestOf(it)), [list, picked])  // eslint-disable-line react-hooks/exhaustive-deps
  const bulkLeft = list.filter(it => open_(it.id)).length - bulk.length
  const bulkAll = () => { confirmOpen.current = true; modal.confirm({
    title: `剩下的都照读到的批改？`,
    content: `会把 ${bulk.length} 道题照老师读到的批改定下来（打对勾的算对，打叉的算错）。${bulkLeft > 0 ? `还有 ${bulkLeft} 道红笔看不清的，要你自己看。` : '没有需要你再看的了。'}`,
    okText: '照读到的批改', cancelText: '先不用', okButtonProps: { 'data-testid': 'grading-review-bulk-ok' } as never,
    onCancel: () => { confirmOpen.current = false },
    afterClose: () => { confirmOpen.current = false },
    onOk: () => {
      confirmOpen.current = false
      const next = { ...picked }
      for (const it of bulk) next[it.id] = suggestOf(it) as Verdict
      setPicked(next)
      const rest = list.findIndex(it => !next[it.id] || next[it.id] === 'skip')
      if (rest < 0) void save(next)
      else setIdx(rest)
    }
  }) }
  const doneN = useMemo(() => Object.values(picked).filter(v => v !== 'skip').length, [picked])
  const answerShown = (a: string) => (NO_ANSWER.has(a.trim()) ? null : a)
  const sg = cur ? suggestOf(cur) : null
  const refAnswer = cur ? answerShown(cur.rightAnswer ?? cur.aiAnswer) : null
  const stuAnswer = cur ? answerShown(cur.studentAnswer) : null

  return (
    <Modal open={open} onCancel={saving ? undefined : () => void save(picked)} destroyOnHidden width={720} footer={null} data-testid="grading-review-modal"
      title={<span>看一眼，帮我定对错 <span className="ewb-gr-dim" data-testid="grading-review-progress">第 {Math.min(idx + 1, list.length)} / {list.length} 道</span></span>}>
      {cur && (
        <div className="ewb-gr-review">
          {bulk.length > 0 && (
            <div className="ewb-gr-review__bulk">
              <Btn tone="secondary" onClick={bulkAll} disabled={saving} data-testid="grading-review-bulk">剩下的都照读到的批改（{bulk.length} 道）</Btn>
              <span className="ewb-gr-dim">大多数点这个就行{bulkLeft > 0 ? `，另有 ${bulkLeft} 道红笔看不清要自己看` : ''}</span>
            </div>
          )}
          <div className="ewb-gr-review__stage">
          {ghost && (
            <div key={ghost.n} className={`ewb-gr-review__ghost ewb-gr-review__ghost--${ghost.dir}`} aria-hidden onAnimationEnd={() => setGhost(g => (g && g.n === ghost.n ? null : g))}>
              <div className="ewb-gr-review__reason">{ghost.label}</div>
              <div className="ewb-gr-review__crop">{ghost.crop ? <img src={ghost.crop} alt="" /> : null}</div>
            </div>
          )}
          <div className="ewb-gr-review__card" key={cur.id}>
          <div className="ewb-gr-review__reason" data-testid="grading-review-reason">
            拿不准的原因：<b>{cur.reviewReason ? REASON_PLAIN[cur.reviewReason] : '需要你确认'}</b>
            <span className="ewb-gr-dim">　{itemLabel(cur)}</span>
          </div>
          <div className="ewb-gr-review__crop">
            {isLoading ? <Skeleton.Image active style={{ width: 360, height: 90 }} /> : crop ? <img src={crop} alt={`${itemLabel(cur)} 的小截图`} data-testid="grading-review-crop" /> : <span className="ewb-gr-dim">这道题的截图没取到，请看答案判断</span>}
          </div>
          <dl className="ewb-gr-review__facts">
            <div><dt>孩子写的</dt><dd>{stuAnswer ?? '看不清'}</dd></div>
            <div><dt>正确 / 参考答案</dt><dd>{refAnswer ?? (cur.isListening ? '听力题，没有参考答案' : '没有算出参考答案')}</dd></div>
            <div><dt>老师批改</dt><dd>{MARK_PLAIN[cur.teacherMark]}</dd></div>
          </dl>
          </div>
          </div>
          <div className="ewb-gr-review__btns">
            <button type="button" className={`ewb-gr-bigbtn ewb-gr-bigbtn--right${sg === 'right' ? ' is-suggest' : ''}${bounce?.v === 'right' ? ' is-bounce' : ''}`} key={`r${bounce?.v === 'right' ? bounce.n : 0}`} onClick={() => choose('right')} disabled={saving} data-testid="grading-review-right">
              <Icon as={Check} size={26} /><b>对</b><span>{sg === 'right' ? <>读到的是对 <kbd>Enter</kbd></> : <kbd>←</kbd>}</span>
            </button>
            <button type="button" className={`ewb-gr-bigbtn ewb-gr-bigbtn--wrong${sg === 'wrong' ? ' is-suggest' : ''}${bounce?.v === 'wrong' ? ' is-bounce' : ''}`} key={`w${bounce?.v === 'wrong' ? bounce.n : 0}`} onClick={() => choose('wrong')} disabled={saving} data-testid="grading-review-wrong">
              <Icon as={X} size={26} /><b>错</b><span>{sg === 'wrong' ? <>读到的是错 <kbd>Enter</kbd></> : <kbd>→</kbd>}</span>
            </button>
            <button type="button" className={`ewb-gr-bigbtn ewb-gr-bigbtn--skip${bounce?.v === 'skip' ? ' is-bounce' : ''}`} key={`s${bounce?.v === 'skip' ? bounce.n : 0}`} onClick={() => choose('skip')} disabled={saving} data-testid="grading-review-skip">
              <Icon as={SkipForward} size={26} /><b>跳过</b><span><kbd>空格</kbd></span>
            </button>
          </div>
          <div className="ewb-gr-review__foot">
            <Btn tone="quiet" icon={ChevronLeft} disabled={idx === 0 || saving} onClick={() => setIdx(idx - 1)} data-testid="grading-review-prev">上一道</Btn>
            <Btn tone="quiet" icon={Undo2} disabled={!order.length || saving} onClick={undoLast} data-testid="grading-review-undo">撤销上一题 <kbd>⌘Z</kbd></Btn>
            <span className="ewb-gr-dim">跳过的题，统计里按「拿不准」算，之后还能再来看</span>
            <Btn tone="secondary" onClick={() => void save(picked)} loading={saving} data-testid="grading-review-finish">{doneN ? `先到这里（已定 ${doneN} 道）` : '先不看了'}</Btn>
          </div>
        </div>
      )}
    </Modal>
  )
}
