import React, { useEffect, useMemo, useRef, useState } from 'react'
import { App, Input, Modal, Segmented, Select } from 'antd'
import { useQuery } from '@tanstack/react-query'
import { Images, Link2, Unlink, X } from 'lucide-react'
import type { GradeBatchGroup, Student } from '../../../shared/grading'
import { Btn, Icon } from '../../design'
import { useSubject } from '../../subject/SubjectContext'
import { grading } from './gradingApi'
import { PHOTO_EXT, friendlyPathErr, plainErr, studentName, today } from './gradingText'
import { useInvalidateGrading } from './useGrading'

/** 一张待上传的照片：path 是本机路径；url 只有拖进来的才有（用来显示缩略图） */
export interface Photo { key: string; path: string; name: string; url?: string; who: string; joinPrev: boolean; hint?: string; manualSplit?: boolean; pasted?: boolean }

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

/** 粘贴板里的图片（比如微信里复制的截图）→ 存成本机临时文件 → 当作照片 */
export async function pastedToPhotos(files: File[]): Promise<Photo[]> {
  const out: Photo[] = []
  for (const f of files) {
    if (!f.type.startsWith('image/')) continue
    const r = await grading.pastedImage(new Uint8Array(await f.arrayBuffer()))
    out.push({ key: `ph${++seq}`, path: r.path, name: r.name, url: URL.createObjectURL(f), who: '', joinPrev: false, pasted: true })
  }
  return out
}

/** 监听 ⌘V / Ctrl+V：剪贴板里有图片就交给 cb（没有图片的普通文字粘贴不管） */
export function usePasteImages(enabled: boolean, cb: (files: File[]) => void): void {
  const ref = useRef(cb)
  ref.current = cb
  useEffect(() => {
    if (!enabled) return
    const onPaste = (e: ClipboardEvent) => {
      const files = Array.from(e.clipboardData?.files ?? []).filter(f => f.type.startsWith('image/'))
      if (!files.length) return
      e.preventDefault()
      ref.current(files)
    }
    document.addEventListener('paste', onPaste)
    return () => document.removeEventListener('paste', onPaste)
  }, [enabled])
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

export default function UploadModal({ open, onClose, students, initialFiles, initialPasted, initialStudentId }: { open: boolean; onClose: () => void; students: Student[]; initialFiles?: File[]; initialPasted?: File[]; initialStudentId?: string }) {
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
  const whoRef = useRef(who)
  whoRef.current = who
  const [hint, setHint] = useState('')
  const tried = useRef(new Set<string>())
  const { data: prefs } = useQuery({ queryKey: ['grading', 'prefs'], queryFn: () => grading.prefsGet(), enabled: open })
  const prefApplied = useRef(false)
  const photosRef = useRef<Photo[]>([])
  photosRef.current = photos

  // 弹窗关掉（取消、传完、卸载）：缩略图地址收回；粘贴来的临时截图删掉（传成功时主进程已删，再删一次无妨）
  useEffect(() => {
    if (!open) return
    return () => {
      const cur = photosRef.current
      cur.forEach(p => { if (p.url) URL.revokeObjectURL(p.url) })
      const pasted = cur.filter(p => p.pasted).map(p => p.path)
      if (pasted.length) void grading.discardPasted(pasted).catch(() => undefined)
    }
  }, [open])

  useEffect(() => {
    if (!open) return
    setPhotos([]); setWho(initialStudentId ?? ''); setTitle(''); setDate(today()); setMode('one'); setBusy(false)
    setHint(''); tried.current.clear(); prefApplied.current = false
    if (initialFiles?.length) { const ph = filesToPhotos(initialFiles); setPhotos(ph); if (ph.length > MAX_PER_PAPER) setMode('many') }
    if (initialPasted?.length) void addPasted(initialPasted)
  }, [open])  // eslint-disable-line react-hooks/exhaustive-deps

  /** 记住上次的考试名和学员：打开时填上（可以改） */
  useEffect(() => {
    if (!open || !prefs || prefApplied.current) return
    prefApplied.current = true
    if (prefs.lastTitle) setTitle(t => t || prefs.lastTitle)
    if (!initialStudentId && prefs.lastStudentId && studentsRef.current.some(s => s.id === prefs.lastStudentId)) setWho(w => w || prefs.lastStudentId)
  }, [open, prefs])  // eslint-disable-line react-hooks/exhaustive-deps

  const addPasted = async (files: File[]) => {
    try {
      const ph = await pastedToPhotos(files)
      if (ph.length) { addPaths(ph); message.success(`已放进 ${ph.length} 张粘贴的图片`) }
    } catch (e) { message.error(plainErr(e)) }
  }
  usePasteImages(open, files => void addPasted(files))

  /** 一份卷子：照片放进来后，从卷头读名字（只在本机），自动建议学员 */
  useEffect(() => {
    if (!open || mode !== 'one' || hint) return
    const todo = photos.filter(p => !tried.current.has(p.key))
    if (!todo.length) return
    todo.forEach(p => tried.current.add(p.key))
    let dead = false
    ;(async () => {
      for (const p of todo) {
        let h = ''
        try { h = (await grading.nameHint(p.path)).nameHint } catch { /* 读不出就算了 */ }
        if (dead) return
        if (h) {
          setHint(h)
          const m = matchStudent(h, studentsRef.current)
          if (m && !m.startsWith(NEW) && !whoRef.current) setWho(m)
          return
        }
      }
    })()
    return () => { dead = true }
  }, [photos, mode, open, hint])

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
    ps.forEach(p => { if (p.url && cur.some(c => c.path === p.path)) URL.revokeObjectURL(p.url) })   // 重复添加的那张不会显示，地址收回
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
  const remove = (key: string) => {
    const gone = photosRef.current.find(p => p.key === key)
    if (gone?.url) URL.revokeObjectURL(gone.url)
    if (gone?.pasted) void grading.discardPasted([gone.path]).catch(() => undefined)
    removeFrom(key)
  }
  const removeFrom = (key: string) => setPhotos(cur => { const n = cur.filter(p => p.key !== key); return mode === 'many' ? autoJoin(n) : n })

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
  const lack = [!photos.length ? '放照片' : '', mode === 'one' ? (who ? '' : '选学员') : missing > 0 ? `${missing} 份还没选学员` : '', mode === 'one' && photos.length > MAX_PER_PAPER ? '删掉几张照片（最多 6 张）' : ''].filter(Boolean)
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
      void grading.prefsSet({ lastTitle: title.trim(), ...(mode === 'one' && !who.startsWith(NEW) ? { lastStudentId: who } : {}) }).catch(() => undefined)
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

  const stepWho = (n: number) => (
    <div className="ewb-gr-step">
      <div className="ewb-gr-step__n">{n}</div>
      <div className="ewb-gr-step__body">
        <div className="ewb-gr-step__t">这是谁的卷子</div>
        <StudentPicker value={who} onChange={setWho} students={students} testid="grading-upload-student" />
        {hint && (
          <p className="ewb-gr-dim ewb-gr-hint2" data-testid="grading-upload-hint">
            卷头读到：{hint}
            {who && !who.startsWith(NEW) && students.find(s => s.id === who) ? '，已经帮你选好了，不对可以改' : ''}
            {!who && <button type="button" className="ewb-gr-link" data-testid="grading-upload-hint-new" onClick={() => setWho(NEW + hint)}>当作新学员「{hint}」</button>}
          </p>
        )}
      </div>
    </div>
  )

  return (
    <Modal open={open} onCancel={busy ? undefined : onClose} destroyOnHidden width={760} title={`上传批改过的${def.name}卷子`} data-testid="grading-upload-modal"
      footer={[
        !canSubmit && lack.length > 0 ? <span key="l" className="ewb-gr-lack" data-testid="grading-upload-lack">还差：{lack.join('、')}</span> : null,
        <Btn key="c" onClick={onClose} disabled={busy} data-testid="grading-upload-cancel">取消</Btn>,
        <Btn key="o" tone="primary" onClick={submit} disabled={!canSubmit} loading={busy} data-testid="grading-upload-submit">
          {mode === 'many' && groups.length > 0 ? `开始分析（${groups.length} 份）` : '开始分析'}
        </Btn>
      ]}>
      <div className="ewb-gr-modal">
        <p className="ewb-gr-dim" data-testid="grading-upload-subject">这次传的是{def.name}卷子。要传别的学科，先在左边栏顶部切换学科。</p>
        <Segmented block value={mode} onChange={v => setMode(v as 'one' | 'many')} data-testid="grading-upload-mode"
          options={[{ value: 'one', label: '一份卷子' }, { value: 'many', label: '一次传很多份' }]} />

        <div className="ewb-gr-step">
          <div className="ewb-gr-step__n">1</div>
          <div className="ewb-gr-step__body">
            <div className="ewb-gr-step__t">放照片 <span className="ewb-gr-dim">（也可以直接 <kbd>⌘V</kbd> 粘贴微信截图）</span></div>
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

        {mode === 'one' && stepWho(2)}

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
          <div className="ewb-gr-step__n">3</div>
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
