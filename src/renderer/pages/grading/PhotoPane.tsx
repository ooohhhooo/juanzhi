import React, { useMemo, useState } from 'react'
import { Modal, Skeleton } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { Check, ChevronLeft, ChevronRight, HelpCircle, Maximize2, X } from 'lucide-react'
import type { GradeItem } from '../../../shared/grading'
import { Btn, PaperSheet } from '../../design'
import { grading } from './gradingApi'
import { itemLabel, MARK_LABEL, markKind, normBox, type MarkKind } from './gradingText'

const ICON: Record<MarkKind, typeof Check> = { right: Check, wrong: X, unsure: HelpCircle }

/** 一页照片 + 题目位置的框。框的样子：对 = 绿色细实线 + 对勾；错 = 红色粗线 + 叉；拿不准 = 橙色虚线 + 问号（颜色和图标、线型三重区分） */
function PageView({ paperId, photo, page, items, onPick, big }: { paperId: string; photo: number; page: number; items: GradeItem[]; onPick?: (id: number) => void; big?: boolean }) {
  const { data: src, isLoading, isError } = useQuery({ queryKey: ['grading', 'page', paperId, photo, page], queryFn: () => grading.pageImage(paperId, photo, page), staleTime: 5 * 60_000 })
  if (isLoading) return <Skeleton.Image active style={{ width: '100%', height: 360 }} />
  if (isError || !src) return <p className="ewb-gr-dim">这一页的照片没取到</p>
  return (
    <PaperSheet className={`ewb-gr-page-sheet${big ? ' ewb-gr-page-sheet--big' : ''}`}>
      <div className="ewb-gr-pageimg" data-testid="grading-page-image">
        <img src={src} alt={`第 ${photo + 1} 张照片第 ${page + 1} 页`} draggable={false} />
        {items.map(it => {
          const b = normBox(it.box)
          if (!b) return null
          const k = markKind(it)
          const I = ICON[k]
          return (
            <button key={it.id} type="button" className={`ewb-gr-box ewb-gr-box--${k}`} data-testid="grading-box" data-kind={k}
              style={{ left: `${b.x * 100}%`, top: `${b.y * 100}%`, width: `${b.w * 100}%`, height: `${b.h * 100}%` }}
              title={`${itemLabel(it)}：${MARK_LABEL[k]}`} aria-label={`${itemLabel(it)}：${MARK_LABEL[k]}`} onClick={() => onPick?.(it.id)}>
              <span className="ewb-gr-box__tag"><I size={12} strokeWidth={3} />{MARK_LABEL[k]}</span>
            </button>
          )
        })}
      </div>
    </PaperSheet>
  )
}

/** 左边的照片区：切页、放大、图例 */
export default function PhotoPane({ paperId, items, onPick }: { paperId: string; items: GradeItem[]; onPick?: (id: number) => void }) {
  const pages = useMemo(() => {
    const m = new Map<string, { photo: number; page: number }>()
    for (const it of items) m.set(`${it.photo}-${it.page}`, { photo: it.photo, page: it.page })
    const l = [...m.values()].sort((a, b) => a.photo - b.photo || a.page - b.page)
    return l.length ? l : [{ photo: 0, page: 0 }]
  }, [items])
  const [i, setI] = useState(0)
  const [zoom, setZoom] = useState(false)
  const idx = Math.min(i, pages.length - 1)
  const pg = pages[idx]
  const here = items.filter(it => it.photo === pg.photo && it.page === pg.page)
  return (
    <div className="ewb-gr-photo" data-testid="grading-photo-pane">
      <div className="ewb-gr-photo__bar">
        <Btn tone="quiet" icon={ChevronLeft} disabled={idx === 0} onClick={() => setI(idx - 1)} data-testid="grading-page-prev">上一页</Btn>
        <span data-testid="grading-page-no">第 {idx + 1} / {pages.length} 页</span>
        <Btn tone="quiet" icon={ChevronRight} disabled={idx >= pages.length - 1} onClick={() => setI(idx + 1)} data-testid="grading-page-next">下一页</Btn>
        <Btn tone="secondary" icon={Maximize2} onClick={() => setZoom(true)} data-testid="grading-page-zoom">放大看</Btn>
      </div>
      <ul className="ewb-gr-legend" aria-label="框的说明">
        <li className="ewb-gr-legend--right"><Check size={13} strokeWidth={3} />对（绿色细线）</li>
        <li className="ewb-gr-legend--wrong"><X size={13} strokeWidth={3} />错（红色粗线）</li>
        <li className="ewb-gr-legend--unsure"><HelpCircle size={13} strokeWidth={3} />拿不准（橙色虚线）</li>
      </ul>
      <PageView paperId={paperId} photo={pg.photo} page={pg.page} items={here} onPick={onPick} />
      <Modal open={zoom} onCancel={() => setZoom(false)} footer={null} width="min(960px, 92vw)" destroyOnHidden title={`第 ${idx + 1} / ${pages.length} 页`} data-testid="grading-zoom-modal">
        <div className="ewb-gr-zoom"><PageView paperId={paperId} photo={pg.photo} page={pg.page} items={here} onPick={onPick} big /></div>
      </Modal>
    </div>
  )
}
