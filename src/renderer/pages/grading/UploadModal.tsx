import React, { useEffect, useMemo, useRef, useState } from 'react'
import { App, Input, Modal, Segmented, Select } from 'antd'
import { Images, Link2, Unlink, X } from 'lucide-react'
import type { GradeBatchGroup, Student } from '../../../shared/grading'
import { Btn, Icon } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import { grading } from './gradingApi'
import { PHOTO_EXT, friendlyPathErr, plainErr, studentName, today } from './gradingText'
import { useInvalidateGrading } from './useGrading'

/** 一张待上传的照片：path 是本机路径；url 只有拖进来的才有（用来显示缩略图） */
interface Photo { key: string; path: string; name: string; url?: string; who: string; joinPrev: boolean; hint?: string; manualSplit?: boolean }

/** who 的取值：'' 没选 / 学员编号 / 'new:名字' 当场新建 */
const NEW = 'new:'
const MAX_PER_PAPER = 6

let seq = 0
export function filesToPhotos(files: File[]): Photo[] {
  const out: Photo[] = []
  for (const f of files) {
    if (!PHOTO_EXT.test(f.name)) continue
    let path = ''
    try { path = window.api.getPathForFile(f) } catch { /* 取不到路径的忽略 */ }
    if (!path) continue
    out.push({ key: `ph${++seq}`, path, name: f.name, url: URL.createObjectURL(f), who: '', joinPrev: false })
  }
  return out
}

/** 选学员：可搜；搜不到时出现「新学员：xxx」，当场新建，不用填代号 */
export function StudentPicker({ value, onChange, students, disabled, testid, placeholder = '选学员，或直接输入名字新建' }: { value: string; onChange: (v: string) => void; students: Student[]; disabled?: boolean; testid?: string; placeholder?: string }) {
  const [text, setText] = useState('')
  const options = useMemo(() => {
    const base = students.map(s => ({ value: s.id, label: studentName(s), search: `${s.name} ${s.code}` }))
    const t = text.trim()
    if (t && !students.some(s => s.name === t || s.code === t)) base.unshift({ value: NEW + t, label: `新学员：${t}`, search: t })
    if (value.startsWith(NEW) && !base.some(o => o.value === value)) base.unshift({ value, label: `新学员：${value.slice(NEW.length)}`, search: value })
    return base
  }, [students, text, value])
  return (
    <Select
      showSearch className="ewb-gr-picker" data-testid={testid} disabled={disabled} value={value || undefined} placeholder={placeholder}
      options={options} filterOption={(input, o) => !input || String((o as { search?: string })?.search ?? '').toLowerCase().includes(input.trim().toLowerCase()) || String(o?.value).startsWith(NEW)}
      onSearch={setText} onChange={v => { onChange(v); setText('') }} onBlur={() => setText('')}
      notFoundContent="还没有学员，直接输入名字就能新建"
    />
  )
}

/** 名字相近的已有学员：互相包含（至少两个字）算相近 */
export function matchStudent(hint: string, students: Student[]): string {
  const h = hint.trim()
  if (!h) return ''
  const hit = students.find(s => s.name && s.name.length >= 2 && (h.includes(s.name) || s.name.includes(h)))
  return hit ? hit.id : NEW + h
}

export default function UploadModal({ open, onClose, students, initialFiles, initialStudentId }: { open: boolean; onClose: () => void; students: Student[]; initialFiles?: File[]; initialStudentId?: string }) {
  const { message } = App.useApp()
  const { subject, def } = useSubject()
  const refresh = useInvalidateGrading()
  const [mode, setMode] = useState<'one' | 'many'>('one')
  const [photos, setPhotos] = useState<Photo[]>([])
  const [who, setWho] = useState('')
  const [title, setTitle] = useState('')
  const [date, setDate] = useState(today())
  const [over, setOver] = useState(false)
  const [busy, setBusy] = useState(false)
  const studentsRef = useRef(students)
  studentsRef.current = students

  useEffect(() => {
    if (!open) return
    setPhotos([]); setWho(initialStudentId ?? ''); setTitle(''); setDate(today()); setMode('one'); setBusy(false)
    if (initialFiles?.length) { const ph = filesToPhotos(initialFiles); setPhotos(ph); if (ph.length > MAX_PER_PAPER) setMode('many') }
  }, [open])  // eslint-disable-line react-hooks/exhaustive-deps

  /** 批量模式：本机读卷头名字，给每张照片建议是谁的（读不出就空着）；相邻同一个人默认并成一份 */
  const hinted = useRef(new Set<string>())
  useEffect(() => {
    if (!open || mode !== 'many') return
    const todo = photos.filter(p => !hinted.current.has(p.key))
    if (!todo.length) return
    todo.forEach(p => hinted.current.add(p.key))
    let dead = false
    ;(async () => {
      for (const p of todo) {
        let hint = ''
        try { hint = (await grading.nameHint(p.path)).nameHint } catch { /* 读不出就算了 */ }
        if (dead) return
        setPhotos(cur => autoJoin(cur.map(x => (x.key === p.key && !x.who ? { ...x, hint, who: matchStudent(hint, studentsRef.current) } : x))))
      }
    })()
    return () => { dead = true; todo.forEach(p => hinted.current.delete(p.key)) }
  }, [photos.length, mode, open])  // eslint-disable-line react-hooks/exhaustive-deps

  const addPaths = (ps: Photo[]) => setPhotos(cur => {
    const next = [...cur, ...ps.filter(p => !cur.some(c => c.path === p.path))]
    return mode === 'many' ? autoJoin(next) : next
  })
  const pick = async () => {
    const paths = (await window.api.dialog.openFiles()).filter(p => PHOTO_EXT.test(p))
    if (paths.length) addPaths(paths.map(p => ({ key: `ph${++seq}`, path: p, name: p.split(/[\\/]/).pop() ?? p, who: '', joinPrev: false })))
  }
  const onDrop = (e: React.DragEvent) => {
    e.preventDefault(); e.stopPropagation()
    ;(e.nativeEvent as unknown as { __ewbHandled?: boolean }).__ewbHandled = true
    setOver(false)
    const ph = filesToPhotos(Array.from(e.dataTransfer.files))
    if (ph.length) addPaths(ph)
    else if (e.dataTransfer.files.length) message.warning('只能放 jpg、png、heic 格式的照片')
  }
  const remove = (key: string) => setPhotos(cur => { const n = cur.filter(p => p.key !== key); return mode === 'many' ? autoJoin(n) : n })

  /** 相邻同一个人且还没满 6 张 → 默认并成一份；已并的跟着上一张换人；老师手动拆开的不再自动并 */
  function autoJoin(list: Photo[]): Photo[] {
    const out: Photo[] = []
    let run = 0
    list.forEach((p, i) => {
      if (i === 0) { run = 1; out.push({ ...p, joinPrev: false }); return }
      const prev = out[i - 1]
      const who = p.joinPrev ? prev.who : p.who
      const join = !p.manualSplit && !!who && who === prev.who && run < MAX_PER_PAPER
      run = join ? run + 1 : 1
      out.push({ ...p, who, joinPrev: join })
    })
    return out
  }

  const setPhotoWho = (key: string, v: string) => setPhotos(cur => autoJoin(cur.map(p => (p.key === key ? { ...p, who: v, manualSplit: false } : p))))
  const toggleJoin = (key: string) => setPhotos(cur => {
    const i = cur.findIndex(p => p.key === key)
    if (i <= 0) return cur
    if (!cur[i].joinPrev) {
      let run = 2
      for (let j = i - 1; j > 0 && cur[j].joinPrev; j--) run++
      if (run > MAX_PER_PAPER) { message.info('一份卷子最多 6 张照片'); return cur }
    }
    const join = !cur[i].joinPrev
    return autoJoin(cur.map((p, j) => (j === i ? { ...p, joinPrev: join, who: join ? cur[i - 1].who : p.who, manualSplit: !join } : p)))
  })

  // 批量：把照片按「相邻合并」分成份
  const groups = useMemo(() => {
    const gs: Photo[][] = []
    photos.forEach((p, i) => { if (i > 0 && p.joinPrev) gs[gs.length - 1].push(p); else gs.push([p]) })
    return gs
  }, [photos])
  const missing = mode === 'many' ? groups.filter(g => !g[0].who).length : (who ? 0 : 1)
  const canSubmit = photos.length > 0 && missing === 0 && !busy && (mode === 'many' || photos.length <= MAX_PER_PAPER)

  /** 这次提交时当场建的新学员：上传没成功、名下没有卷子的要删掉，别留空学员 */
  const created = useRef(new Set<string>())
  const dropEmptyNew = async () => {
    for (const id of created.current) {
      try { if (!(await grading.papers(id, subject)).length) await grading.studentRemove(id) } catch { /* 清不掉就留着，不影响上传结果 */ }
    }
    created.current.clear()
    void refresh()
  }

  async function ensureStudent(v: string, cache: Map<string, string>): Promise<string> {
    if (!v.startsWith(NEW)) return v
    const hit = cache.get(v)
    if (hit) return hit
    const s = await grading.studentSave({ name: v.slice(NEW.length) })
    cache.set(v, s.id)
    created.current.add(s.id)
    return s.id
  }

  const submit = async () => {
    setBusy(true)
    created.current.clear()
    try {
      const cache = new Map<string, string>()
      if (mode === 'one') {
        const studentId = await ensureStudent(who, cache)
        await grading.upload({ studentId, photos: photos.map(p => p.path), title: title.trim() || undefined, examDate: date || undefined, subject })
        message.success('已加入分析，几分钟后就能看结果，可以接着传下一份')
      } else {
        const req: GradeBatchGroup[] = []
        for (const g of groups) {
          const id = await ensureStudent(g[0].who, cache)
          req.push({ studentId: id, photos: g.map(p => p.path), title: title.trim() || undefined, examDate: date || undefined })
        }
        const res = await grading.uploadBatch({ groups: req, subject })
        if (res.errors?.length) message.warning(`已加入分析 ${res.paperIds.length} 份，有 ${res.errors.length} 份没加进去：${res.errors.slice(0, 5).map(friendlyPathErr).join('；')}`, 8)
        else message.success(`已加入分析：${req.length} 份卷子，可以接着做别的`)
      }
      await dropEmptyNew()
      void refresh()
      onClose()
    } catch (e) {
      message.error(plainErr(e))
      await dropEmptyNew()
      setBusy(false)
    }
  }

  const dropzone = (
    <div className="ewb-gr-drop" data-over={over ? 'true' : 'false'} data-testid="grading-dropzone" role="button" tabIndex={0}
      onClick={pick} onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); void pick() } }}
      onDragOver={e => { e.preventDefault(); e.stopPropagation(); setOver(true) }} onDragLeave={() => setOver(false)} onDrop={onDrop}>
      <Icon as={Images} size={28} />
      <p className="ewb-gr-drop__main">{photos.length ? '再拖几张进来，或点这里选照片' : '把家长发来的卷子照片拖到这里，或点这里选'}</p>
      <p className="ewb-gr-drop__sub">jpg、png、heic 都行，可以一次拖很多张{mode === 'one' ? '（一份卷子最多 6 张）' : ''}</p>
    </div>
  )

  return (
    <Modal open={open} onCancel={busy ? undefined : onClose} destroyOnHidden width={760} title={`上传批改过的${def.name}卷子`} data-testid="grading-upload-modal"
      footer={[
        <Btn key="c" onClick={onClose} disabled={busy} data-testid="grading-upload-cancel">取消</Btn>,
        <Btn key="o" tone="primary" onClick={submit} disabled={!canSubmit} loading={busy} data-testid="grading-upload-submit">
          {mode === 'many' && groups.length > 0 ? `开始分析（${groups.length} 份）` : '开始分析'}
        </Btn>
      ]}>
      <div className="ewb-gr-modal">
        <p className="ewb-gr-dim" data-testid="grading-upload-subject">这次传的是{def.name}卷子。要传别的学科，先在左边栏顶部切换学科。</p>
        <Segmented block value={mode} onChange={v => setMode(v as 'one' | 'many')} data-testid="grading-upload-mode"
          options={[{ value: 'one', label: '一份卷子' }, { value: 'many', label: '一次传很多份' }]} />

        {mode === 'one' && (
          <div className="ewb-gr-step">
            <div className="ewb-gr-step__n">1</div>
            <div className="ewb-gr-step__body">
              <div className="ewb-gr-step__t">这是谁的卷子</div>
              <StudentPicker value={who} onChange={setWho} students={students} testid="grading-upload-student" />
            </div>
          </div>
        )}

        <div className="ewb-gr-step">
          <div className="ewb-gr-step__n">{mode === 'one' ? 2 : 1}</div>
          <div className="ewb-gr-step__body">
            <div className="ewb-gr-step__t">放照片</div>
            {dropzone}
            {mode === 'one' && photos.length > 0 && (
              <ul className="ewb-gr-thumbs" data-testid="grading-upload-thumbs">
                {photos.map(p => (
                  <li key={p.key} className="ewb-gr-thumb">
                    <Thumb p={p} />
                    <button type="button" className="ewb-gr-thumb__x" aria-label={`删除 ${p.name}`} data-testid="grading-photo-remove" onClick={() => remove(p.key)}><X size={14} /></button>
                  </li>
                ))}
              </ul>
            )}
            {mode === 'one' && photos.length > MAX_PER_PAPER && <p className="ewb-gr-warn">一份卷子最多 6 张，请删掉几张；很多份卷子请用「一次传很多份」</p>}
          </div>
        </div>

        {mode === 'many' && photos.length > 0 && (
          <div className="ewb-gr-step">
            <div className="ewb-gr-step__n">2</div>
            <div className="ewb-gr-step__body">
              <div className="ewb-gr-step__t">检查一下每张是谁的 <span className="ewb-gr-dim">（读到名字的已经帮你选好了，认错的改一下就行）</span></div>
              <ul className="ewb-gr-rows" data-testid="grading-batch-rows">
                {photos.map((p, i) => (
                  <li key={p.key} className={`ewb-gr-row${p.joinPrev ? ' ewb-gr-row--join' : ''}`} data-testid="grading-batch-row">
                    <Thumb p={p} small />
                    <div className="ewb-gr-row__mid">
                      <StudentPicker value={p.who} onChange={v => setPhotoWho(p.key, v)} students={students} disabled={p.joinPrev} testid="grading-batch-student" placeholder="选一下是谁的" />
                      <div className="ewb-gr-dim">{p.hint ? `卷头读到：${p.hint}` : p.name}</div>
                    </div>
                    {i > 0 && (
                      <button type="button" className="ewb-gr-link" data-testid="grading-batch-join" onClick={() => toggleJoin(p.key)}>
                        <Icon as={p.joinPrev ? Unlink : Link2} size={15} />{p.joinPrev ? '拆成另一份' : '和上一张是同一份'}
                      </button>
                    )}
                    <button type="button" className="ewb-gr-thumb__x ewb-gr-row__x" aria-label={`删除 ${p.name}`} data-testid="grading-photo-remove" onClick={() => remove(p.key)}><X size={14} /></button>
                  </li>
                ))}
              </ul>
              <p className="ewb-gr-dim" data-testid="grading-batch-summary">共 {photos.length} 张照片，合成 {groups.length} 份卷子{missing ? `，还有 ${missing} 份没选是谁的` : ''}</p>
            </div>
          </div>
        )}

        <div className="ewb-gr-step">
          <div className="ewb-gr-step__n">{mode === 'one' ? 3 : 3}</div>
          <div className="ewb-gr-step__body">
            <div className="ewb-gr-step__t">考试名称和日期 <span className="ewb-gr-dim">（可以不填）</span></div>
            <div className="ewb-gr-fields">
              <Input placeholder={mode === 'many' ? '考试名称，如 期中测试（这一批共用）' : '考试名称，如 期中测试'} value={title} onChange={e => setTitle(e.target.value)} data-testid="grading-upload-title" maxLength={40} />
              <Input type="date" value={date} onChange={e => setDate(e.target.value)} data-testid="grading-upload-date" aria-label="考试日期" />
            </div>
          </div>
        </div>
      </div>
    </Modal>
  )
}

function Thumb({ p, small }: { p: Photo; small?: boolean }) {
  const [bad, setBad] = useState(false)
  return (
    <div className={`ewb-gr-thumb__img${small ? ' ewb-gr-thumb__img--sm' : ''}`} title={p.name}>
      {p.url && !bad ? <img src={p.url} alt={p.name} onError={() => setBad(true)} /> : <span className="ewb-gr-thumb__ph"><Images size={18} /><span>{p.name}</span></span>}
    </div>
  )
}
