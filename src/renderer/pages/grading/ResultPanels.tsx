import React, { useEffect, useMemo, useState } from 'react'
import { App, Input, Switch } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { ArrowRight, Check, ClipboardCopy, HelpCircle, X } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import type { CourseHit, GradeResult } from '../../../shared/grading'
import { Btn, EmptyState, Icon } from '../../design'
import { grading } from './gradingApi'
import { parseExplain } from '../../../shared/grading'
import { diffAnswer } from '../../../shared/grading-ui'
import { itemLabel, markKind, pct } from './gradingText'

/** 错题讲解：错在哪儿 / 知识点考察 / 做题方法 三行带小标题，口诀大招单独一个框（没有口诀不显示）。老数据（一整段话）只显示「错在哪儿」 */
export function ExplainBlock({ explain }: { explain: string }) {
  const ex = parseExplain(explain)
  if (!ex.wrongAt && !ex.kp && !ex.method && !ex.trick) return null
  const rows: Array<[string, string, string]> = [['wrongAt', '错在哪儿', ex.wrongAt], ['kp', '知识点考察', ex.kp], ['method', '做题方法', ex.method]]
  return (
    <div className="ewb-gr-explain" data-testid="grading-explain">
      {rows.filter(r => r[2]).map(([k, label, text]) => (
        <p key={k} className="ewb-gr-explain__row" data-testid={`grading-explain-${k}`}><b>{label}</b><span>{text}</span></p>
      ))}
      {ex.trick && <div className="ewb-gr-trick" data-testid="grading-explain-trick"><b>★ 口诀大招</b><span>{ex.trick}</span></div>}
    </div>
  )
}

export const courseText = (c: CourseHit) => `${c.outlineName} · ${c.levelName} · ${c.lessonLabel} ${c.lessonTitle}`.trim()

export function CourseLines({ courses, empty }: { courses: CourseHit[]; empty?: string }) {
  if (!courses.length) return empty ? <span className="ewb-gr-dim">{empty}</span> : null
  return <ul className="ewb-gr-courses" data-testid="grading-courses">{courses.map((c, i) => <li key={i}>{courseText(c)}</li>)}</ul>
}

/** 复制到剪贴板：先用系统接口，窗口没拿到焦点等原因失败时退回老办法 */
export async function copyToClipboard(text: string): Promise<boolean> {
  try { await navigator.clipboard.writeText(text); return true } catch { /* 退回老办法 */ }
  const ta = document.createElement('textarea')
  ta.value = text; ta.style.position = 'fixed'; ta.style.opacity = '0'
  document.body.appendChild(ta); ta.select()
  let ok = false
  try { ok = document.execCommand('copy') } catch { ok = false }
  ta.remove()
  return ok
}

const isNoAnswer = (a: string) => ['', '?', '？', '听力'].includes(a.trim())

function CropImg({ id, label }: { id: number; label: string }) {
  const { data } = useQuery({ queryKey: ['grading', 'crop', id], queryFn: () => grading.crop(id), staleTime: 5 * 60_000 })
  return data ? <img className="ewb-gr-crop" src={data} alt={`${label} 的小截图`} /> : <div className="ewb-gr-crop ewb-gr-crop--ph" aria-hidden />
}

/** 孩子写的 / 正确答案并排：孩子的答案加删除线，正确答案里和孩子答案不同的部分用绿色高亮 */
export function AnswerCompare({ it }: { it: GradeResult['items'][number] }) {
  const stu = isNoAnswer(it.studentAnswer) ? '' : it.studentAnswer
  const right = it.rightAnswer || (isNoAnswer(it.aiAnswer) ? '见讲解' : it.aiAnswer)
  const d = diffAnswer(stu, right)
  return (
    <div className="ewb-gr-cmp" data-testid="grading-compare">
      <span className="ewb-gr-cmp__w ewb-gr-cmp__w--kid"><small>孩子写的</small>{stu ? <s data-testid="grading-kid-answer">{stu}</s> : <b>看不清</b>}</span>
      <ArrowRight size={16} className="ewb-gr-cmp__arrow" aria-hidden />
      <span className="ewb-gr-cmp__w ewb-gr-cmp__w--right"><small>正确答案</small>
        <b data-testid="grading-right-answer">{d.pre}{d.diff && <mark data-testid="grading-answer-diff">{d.diff}</mark>}{d.suf}</b>
      </span>
    </div>
  )
}

/** 错题：选中的一张完整展开（原题、孩子写的 vs 正确答案、四段讲解、课程），其余收成一行摘要；入场错峰上浮 */
export function WrongList({ r, activeId, zoomed, onSelect }: { r: GradeResult; activeId: number | null; zoomed: boolean; onSelect: (id: number) => void }) {
  const wrong = r.items.filter(i => markKind(i) === 'wrong')
  useEffect(() => { if (activeId != null) document.querySelector(`[data-item-id="${activeId}"]`)?.scrollIntoView({ block: 'nearest', behavior: 'smooth' }) }, [activeId])
  if (!wrong.length) return <EmptyState inline title="没有错题" description={r.paper.counts.pending ? '还有题拿不准，点上面的主按钮看一眼后再来看。' : '这份卷子没有错题，可以夸夸孩子。'} />
  return (
    <ol className="ewb-gr-wrong" data-testid="grading-wrong-list">
      {wrong.map((it, n) => {
        const kp = r.weakKps.find(k => k.kp === it.kpMain)
        const on = activeId === it.id
        const style = { animationDelay: `${Math.min(n, 6) * 70}ms` }
        if (!on) {
          const stu = isNoAnswer(it.studentAnswer) ? '' : it.studentAnswer
          const right = it.rightAnswer || (isNoAnswer(it.aiAnswer) ? '' : it.aiAnswer)
          return (
            <li key={it.id} className="ewb-gr-wcard ewb-gr-wcard--mini" style={style} data-testid="grading-wrong-item" data-item-id={it.id}>
              <button type="button" className="ewb-gr-mini" onClick={() => onSelect(it.id)} data-testid="grading-wrong-mini">
                <span className="ewb-gr-chip ewb-gr-chip--wrong"><Icon as={X} size={13} />错</span>
                <b>{itemLabel(it)}</b>
                <span className="ewb-gr-mini__s">{stu ? <>孩子写 <s>{stu}</s>{right ? <>，应为 {right}</> : null}</> : right ? <>应为 {right}</> : '点开看讲解'}</span>
              </button>
            </li>
          )
        }
        return (
          <li key={it.id} className="ewb-gr-wcard is-on" style={style} data-testid="grading-wrong-item" data-item-id={it.id} data-active="true">
            <div className="ewb-gr-wrong__top">
              <span className="ewb-gr-chip ewb-gr-chip--wrong"><Icon as={X} size={13} />错</span><b>{itemLabel(it)}</b>
              {zoomed && <span className="ewb-gr-dim ewb-gr-wrong__loc">原卷已定位到这道题</span>}
            </div>
            <CropImg id={it.id} label={itemLabel(it)} />
            <AnswerCompare it={it} />
            <ExplainBlock explain={it.explain} />
            {kp && (
              <div className="ewb-gr-wrong__kp">
                <span className="ewb-gr-dim">考的是</span> <b>{kp.kpName}</b>
                <CourseLines courses={kp.courses} />
              </div>
            )}
          </li>
        )
      })}
    </ol>
  )
}

function copyText(qs: GradeResult['practice'][number]['questions'], withAnswer: boolean): string {
  return qs.map((q, i) => `${i + 1}. ${q.q}\n${q.options.join('\n')}${withAnswer ? `\n答案：${q.answer}　${q.why}` : ''}`).join('\n\n')
}

/** 举一反三：按知识点分组，可勾选，答案开关 */
export function PracticeList({ r }: { r: GradeResult }) {
  const { message } = App.useApp()
  const [show, setShow] = useState(false)
  const [sel, setSel] = useState<Set<string>>(new Set())
  const key = (kp: string, i: number) => `${kp}#${i}`
  if (!r.practice.length) return <EmptyState inline title="还没有练习题" description="有错题时，这里会为每个知识点出 2～3 道类似的题。" />
  const picked = r.practice.flatMap(g => g.questions.filter((_, i) => sel.has(key(g.kp, i))))
  const copy = async () => {
    if (!(await copyToClipboard(copyText(picked, show)))) { message.error('复制没成功，请手动选中文字复制'); return }
    message.success(`已复制 ${picked.length} 道题，可以直接粘贴发给家长`)
  }
  return (
    <div data-testid="grading-practice">
      <div className="ewb-gr-practice__bar">
        <label className="ewb-gr-switch"><Switch checked={show} onChange={setShow} data-testid="grading-practice-answers" /> 显示答案</label>
        <Btn tone="quiet" onClick={() => setSel(new Set(r.practice.flatMap(g => g.questions.map((_, i) => key(g.kp, i)))))} data-testid="grading-practice-all">全选</Btn>
        <Btn tone="secondary" icon={ClipboardCopy} disabled={!picked.length} onClick={copy} data-testid="grading-practice-copy">复制选中的 {picked.length} 道题</Btn>
      </div>
      {r.practice.map(g => {
        const kp = r.weakKps.find(k => k.kp === g.kp)
        return (
          <section key={g.kp} className="ewb-gr-practice__group">
            <h4>{kp?.kpName ?? '练习题'}</h4>
            {g.questions.map((q, i) => (
              <label key={i} className="ewb-gr-practice__q" data-testid="grading-practice-q">
                <input type="checkbox" checked={sel.has(key(g.kp, i))} onChange={e => setSel(s => { const n = new Set(s); if (e.target.checked) n.add(key(g.kp, i)); else n.delete(key(g.kp, i)); return n })} />
                <span>
                  <b>{q.q}</b>
                  <span className="ewb-gr-opts">{q.options.map((o, j) => <span key={j}>{o}</span>)}</span>
                  {show && <span className="ewb-gr-ans">答案：{q.answer}　<span className="ewb-gr-dim">{q.why}</span></span>}
                </span>
              </label>
            ))}
          </section>
        )
      })}
    </div>
  )
}

/** 家长话术：大文本框可改，一键复制 */
export function ParentMessage({ r }: { r: GradeResult }) {
  const { message } = App.useApp()
  const [text, setText] = useState(r.parentMessage)
  const [copied, setCopied] = useState(false)
  useEffect(() => { setText(r.parentMessage) }, [r.parentMessage, r.paper.id])
  const copy = async () => {
    if (!(await copyToClipboard(text))) { message.error('复制没成功，请在文本框里全选后手动复制'); return }
    setCopied(true)
    message.success('已复制，打开微信直接粘贴就行')
    window.setTimeout(() => setCopied(false), 2500)
  }
  if (!r.parentMessage) return <EmptyState inline title="话术还没写好" description="分析完成后，这里会有一段可以直接发给家长的话。" />
  return (
    <div data-testid="grading-message">
      <Input.TextArea value={text} onChange={e => setText(e.target.value)} autoSize={{ minRows: 8, maxRows: 18 }} className="ewb-gr-msg" data-testid="grading-message-text" aria-label="给家长的话" />
      <div className="ewb-gr-msg__bar">
        <Btn tone="secondary" icon={copied ? Check : ClipboardCopy} onClick={copy} data-testid="grading-copy-message">{copied ? '已复制' : '一键复制'}</Btn>
        <Btn tone="quiet" disabled={text === r.parentMessage} onClick={() => setText(r.parentMessage)} data-testid="grading-message-reset">恢复成原来的</Btn>
        <span className="ewb-gr-dim">可以直接在框里改，改完再复制</span>
      </div>
    </div>
  )
}

/** 课程对标：这张卷子考到的每个知识点在机构课程里是第几课 */
export function CourseMapTable({ r }: { r: GradeResult }) {
  const nav = useNavigate()
  const rows = useMemo(() => [...(r.courseMap ?? [])].sort((a, b) => (b.wrong > 0 ? 1 : 0) - (a.wrong > 0 ? 1 : 0) || b.wrong - a.wrong || b.total - a.total), [r.courseMap])
  if (!rows.length) return <EmptyState inline title="还没有对标结果" description="分析完成后，这里会列出这张卷子考到的每个知识点。" />
  const noCourse = rows.every(x => x.courses.length === 0)
  return (
    <div data-testid="grading-coursemap">
      {noCourse && (
        <div className="ewb-gr-notice" data-testid="grading-coursemap-guide">
          <span>在「课程」里导入机构课程后，这里会显示每个知识点对应第几课。</span>
          <Btn tone="secondary" onClick={() => nav('/courses')} data-testid="grading-goto-courses">去导入课程</Btn>
        </div>
      )}
      <table className="ewb-gr-table">
        <thead><tr><th>知识点</th><th>考了几题</th><th>错了几题</th><th>对应机构课程</th></tr></thead>
        <tbody>
          {rows.map(x => (
            <tr key={x.kp} className={x.wrong > 0 ? 'is-wrong' : ''} data-testid="grading-coursemap-row">
              <td><b>{x.kpName}</b>{x.plain && <div className="ewb-gr-dim">{x.plain}</div>}</td>
              <td>{x.total}</td>
              <td>{x.wrong > 0 ? <span className="ewb-gr-chip ewb-gr-chip--wrong"><Icon as={X} size={13} />错 {x.wrong} 题</span> : <span className="ewb-gr-chip ewb-gr-chip--right"><Icon as={Check} size={13} />全对</span>}</td>
              <td><CourseLines courses={x.courses} empty="—" /></td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 整卷情况：对错统计 + 知识点分布（简单条形） */
export function Overall({ r }: { r: GradeResult }) {
  const c = r.paper.counts
  const unsureN = Math.max(c.pending, c.unknown)   // 待确认的题对错也是「未定」，不能重复加
  const total = Math.max(1, c.total)
  const seg: Array<{ k: 'right' | 'wrong' | 'unsure'; n: number; label: string; I: typeof Check }> = [
    { k: 'right', n: c.right, label: '对', I: Check }, { k: 'wrong', n: c.wrong + c.half, label: '错', I: X }, { k: 'unsure', n: unsureN, label: '拿不准', I: HelpCircle }
  ]
  const kps = [...(r.courseMap ?? [])].sort((a, b) => b.wrong - a.wrong || b.total - a.total)
  return (
    <div data-testid="grading-overall">
      <div className="ewb-gr-stack" role="img" aria-label={seg.map(s => `${s.label} ${s.n} 题`).join('，')}>
        {seg.filter(s => s.n > 0).map(s => <i key={s.k} className={`ewb-gr-stack--${s.k}`} style={{ flexGrow: s.n }} />)}
      </div>
      <ul className="ewb-gr-stat">
        {seg.map(s => <li key={s.k} className={`ewb-gr-chip ewb-gr-chip--${s.k}`}><Icon as={s.I} size={13} />{s.label} {s.n} 题（{pct(s.n / total)}）</li>)}
      </ul>
      {kps.length > 0 && (
        <>
          <h4 className="ewb-gr-h4">各个知识点考得怎么样</h4>
          <ul className="ewb-gr-kpbars">
            {kps.map(k => (
              <li key={k.kp} data-testid="grading-kpbar">
                <span className="ewb-gr-kpbars__name">{k.kpName}</span>
                <span className="ewb-gr-kpbars__bar"><i className="ewb-gr-kpbars__ok" style={{ width: `${((k.total - k.wrong) / Math.max(1, ...kps.map(z => z.total))) * 100}%` }} /><i className="ewb-gr-kpbars__bad" style={{ width: `${(k.wrong / Math.max(1, ...kps.map(z => z.total))) * 100}%` }} /></span>
                <span className="ewb-gr-kpbars__n">{k.total - k.wrong} 对 {k.wrong} 错</span>
              </li>
            ))}
          </ul>
        </>
      )}
    </div>
  )
}
