import React, { useEffect, useMemo, useState } from 'react'
import { Input, Segmented, Select, Skeleton } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { ArrowDown, ArrowUp, Minus } from 'lucide-react'
import type { OverviewKpRow } from '../../../shared/grading'
import { EmptyState, Icon, Page } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import '../../design/page-library.css'
import './grading.css'
import { grading } from './gradingApi'
import { daysAgo, pct, studentName, today } from './gradingText'
import { useStudents } from './useGrading'
import { GradingTabs } from './StudentsPage'
import { CourseLines } from './ResultPanels'
import { MonthTrend, PresentFrame, Spotlight, usePresent, type SpotItem } from '../../components/present/PresentContext'

type Range = '90' | 'term' | 'custom'

/** 本学期开始日：9 月起算上学期，2 月起算下学期 */
function termStart(): string {
  const d = new Date(); const m = d.getMonth() + 1
  const y = m >= 9 ? d.getFullYear() : m >= 2 ? d.getFullYear() : d.getFullYear() - 1
  return `${y}-${m >= 9 ? '09' : m >= 2 ? '02' : '09'}-01`
}

function Trend({ k }: { k: OverviewKpRow }) {
  if (k.prevWrongRate == null) return <span className="ewb-gr-dim" data-testid="grading-trend" data-dir="none">上一段时间没有数据，没法比</span>
  const d = k.wrongRate - k.prevWrongRate
  if (Math.abs(d) < 0.02) return <span className="ewb-gr-trend ewb-gr-trend--flat" data-testid="grading-trend" data-dir="flat"><Icon as={Minus} size={14} />和上次差不多</span>
  const up = d > 0
  return (
    <span className={`ewb-gr-trend ${up ? 'ewb-gr-trend--up' : 'ewb-gr-trend--down'}`} data-testid="grading-trend" data-dir={up ? 'up' : 'down'}>
      <Icon as={up ? ArrowUp : ArrowDown} size={14} />比上次{up ? '多' : '少'}了 {Math.round(Math.abs(d) * 100)} 个百分点（上次 {pct(k.prevWrongRate)}）
    </span>
  )
}

export default function OverviewPage() {
  const { subject, def } = useSubject()
  const { data: students = [] } = useStudents()
  const [range, setRange] = useState<Range>('90')
  const [cFrom, setCFrom] = useState(daysAgo(180))
  const [cTo, setCTo] = useState(today())
  const [ids, setIds] = useState<string[]>([])
  // 换学科时已选的学员不一定在新学科有卷子：清空，回到「全部学员」，免得查出来是空的
  useEffect(() => { setIds([]) }, [subject])
  const { from, to } = useMemo(() => range === '90' ? { from: daysAgo(90), to: today() } : range === 'term' ? { from: termStart(), to: today() } : { from: cFrom, to: cTo }, [range, cFrom, cTo])
  const { data, isLoading, isError } = useQuery({
    queryKey: ['grading', 'overview', subject, from, to, ids.join(',')],
    queryFn: () => grading.overview({ from, to, subject, studentIds: ids.length ? ids : undefined })
  })
  const maxMonth = Math.max(0.01, ...(data?.byMonth ?? []).map(m => m.wrongRate))

  // 投屏模式（开会讲学情）：大字结论 + 知识点聚光灯；只用这页已有的真实数据
  const present = usePresent()
  if (present.active && data && data.paperCount > 0 && data.kps.length > 0) {
    const months = data.byMonth.map(m => ({ label: `${Number(m.month.slice(5))}月`, rate: m.wrongRate }))
    const items: SpotItem[] = data.kps.slice(0, 10).map(k => {
      const d = k.prevWrongRate == null ? null : k.wrongRate - k.prevWrongRate
      return {
        key: k.kp,
        title: k.kpName,
        sub: <>
          <span>{k.wrongStudents} / {k.students} 位学员错过</span>
          {d == null ? <span>上一段时间没有数据，没法比</span> : Math.abs(d) < 0.02 ? <span>和上次差不多</span>
            : <span className={d > 0 ? 'ewb-spot__up' : 'ewb-spot__down'}>{d > 0 ? '↑ 比上次多' : '↓ 比上次少'}了 {Math.round(Math.abs(d) * 100)} 个百分点</span>}
        </>,
        value: pct(k.wrongRate), valueLabel: '错误率', bar: k.wrongRate,
        detail: <>
          {k.plain && <div className="ewb-spot__box"><div className="ewb-spot__lab">这个知识点考什么</div>{k.plain}</div>}
          <div className="ewb-spot__ev">
            <MonthTrend label="这段时间每个月整体的错误率" points={months} />
            <div className="ewb-spot__box ewb-spot__box--line"><div className="ewb-spot__lab">上一段 → 这一段</div>{k.prevWrongRate == null ? '上一段没有数据' : `${pct(k.prevWrongRate)} → ${pct(k.wrongRate)}`}</div>
          </div>
          <div className="ewb-spot__course"><CourseLines courses={k.courses} empty="还没有对应的机构课程" /></div>
        </>
      }
    })
    return (
      <PresentFrame
        meta={`${def.name}学情总览 · ${data.from} 到 ${data.to} · ${data.studentCount} 位学员 · ${data.paperCount} 份卷子`}
        headline={<>{data.paperCount} 份卷子里，最该加练的是<br /><b>「{data.kps[0].kpName}」</b></>}>
        <Spotlight items={items} testid="grading-spotlight" />
      </PresentFrame>
    )
  }

  return (
    <>
      <GradingTabs />
      <Page className="ewb-gr-page" data-testid="grading-overview-page">
        <div className="ewb-lib-head"><h1 className="ewb-lib-title">{def.name}学情总览</h1></div>
        <p className="ewb-lib-sub">看看这段时间，{def.name}的哪些知识点孩子们普遍错得多。跟家长沟通、推荐课程时可以拿来用。</p>
        <div className="ewb-gr-filters">
          <Segmented value={range} onChange={v => setRange(v as Range)} data-testid="grading-range"
            options={[{ value: '90', label: '最近 90 天' }, { value: 'term', label: '本学期' }, { value: 'custom', label: '自己选日期' }]} />
          {range === 'custom' && (
            <span className="ewb-gr-fields">
              <Input type="date" value={cFrom} max={cTo} onChange={e => setCFrom(e.target.value)} aria-label="开始日期" data-testid="grading-range-from" />
              <span>到</span>
              <Input type="date" value={cTo} min={cFrom} onChange={e => setCTo(e.target.value)} aria-label="结束日期" data-testid="grading-range-to" />
            </span>
          )}
          <Select mode="multiple" allowClear maxTagCount="responsive" className="ewb-gr-who" placeholder="全部学员（也可以只选几位）" value={ids} onChange={setIds} data-testid="grading-overview-students"
            options={students.filter(s => s.paperCount > 0).map(s => ({ value: s.id, label: studentName(s) }))} optionFilterProp="label" />
        </div>

        {isLoading ? <Skeleton active /> : isError || !data ? <EmptyState inline title="没取到数据" description="稍后再试一次。" /> : data.paperCount === 0 ? (
          <EmptyState title={`这段时间还没有分析过的${def.name}卷子`} description="换一个时间范围，或者先上传几份卷子。" />
        ) : (
          <>
            <p className="ewb-gr-sumline" data-testid="grading-overview-sum">{data.from} 到 {data.to}，一共 <b>{data.studentCount}</b> 位学员、<b>{data.paperCount}</b> 份卷子</p>
            <h2 className="ewb-gr-h2">错得最多的知识点</h2>
            <ol className="ewb-gr-ovlist" data-testid="grading-overview-list">
              {data.kps.map((k, i) => (
                <li key={k.kp} className="ewb-gr-ov" data-testid="grading-overview-row">
                  <span className="ewb-gr-ov__rank">{i + 1}</span>
                  <div className="ewb-gr-ov__main">
                    <b>{k.kpName}</b>
                    {k.plain && <div className="ewb-gr-dim">{k.plain}</div>}
                    <div className="ewb-gr-ov__meta">
                      <span>{k.wrongStudents} / {k.students} 位学员错过</span>
                      <Trend k={k} />
                    </div>
                    <CourseLines courses={k.courses} empty="还没有对应的机构课程" />
                  </div>
                  <div className="ewb-gr-ov__rate" aria-label={`错误率 ${pct(k.wrongRate)}`}>
                    <b>{pct(k.wrongRate)}</b><span className="ewb-gr-dim">错误率</span>
                    <span className="ewb-gr-ov__bar"><i style={{ width: `${Math.min(100, k.wrongRate * 100)}%` }} /></span>
                  </div>
                </li>
              ))}
            </ol>
            {data.byMonth.length > 0 && (
              <>
                <h2 className="ewb-gr-h2">每个月的变化</h2>
                <ul className="ewb-gr-months" data-testid="grading-overview-months">
                  {data.byMonth.map(m => (
                    <li key={m.month}>
                      <span className="ewb-gr-months__v">{pct(m.wrongRate)}</span>
                      <span className="ewb-gr-months__bar"><i style={{ height: `${(m.wrongRate / maxMonth) * 100}%` }} /></span>
                      <span>{Number(m.month.slice(5))}月</span>
                      <span className="ewb-gr-dim">{m.papers} 份</span>
                    </li>
                  ))}
                </ul>
                <p className="ewb-gr-dim">柱子越高，这个月做错的题越多。</p>
              </>
            )}
          </>
        )}
      </Page>
    </>
  )
}
