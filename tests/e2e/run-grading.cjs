// 1.7 批改卷分析端到端：新建学员 → 上传 → 自动判定 → 看一眼（含「剩下的都照读到的批改」）→ 结果页 → 话术 → 导出 → 档案 → 总览 → 批量上传 → 隐私。
// AI 用本文件里自带的模拟服务（按 system 提示词区分 p8_grade_strip / kp / explain / text）；照片是程序在页面里画出来的合成图，不用真实照片。
// 用法：npm run test:e2e:grading   （沙箱外、去掉代理变量；需要本机 OCR 和本地端口）
const http = require('node:http')
const crypto = require('node:crypto')
const L = require('./lib.cjs')
const { check, sleep, waitFor, launch, root, fs, path, os } = L

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ewb-grading-'))
const ud = path.join(work, 'userData')
const SECRET = 'sk-e2e-grading-SECRET'
const NAMES = ['测试真名甲乙', '批量真名丙丁', '批量真名戊己']

// ───────────────────────── 模拟 AI ─────────────────────────
function startMock() {
  const state = { requests: [], seq: new Map() }
  const textOf = c => (typeof c === 'string' ? c : (c || []).filter(p => p.type === 'text').map(p => p.text).join('\n'))
  const answer = (body, res, content) => {
    const usage = { prompt_tokens: 100, completion_tokens: Math.ceil(content.length / 2), total_tokens: 100 + Math.ceil(content.length / 2) }
    if (!body.stream) {
      res.writeHead(200, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify({ id: 'mock', object: 'chat.completion', model: body.model, choices: [{ index: 0, message: { role: 'assistant', content }, finish_reason: 'stop' }], usage }))
      return
    }
    res.writeHead(200, { 'Content-Type': 'text/event-stream' })
    res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ index: 0, delta: { content }, finish_reason: null }] })}\n\n`)
    res.write(`data: ${JSON.stringify({ model: body.model, choices: [{ index: 0, delta: {}, finish_reason: 'stop' }] })}\n\n`)
    res.write(`data: ${JSON.stringify({ model: body.model, choices: [], usage })}\n\n`)
    res.end('data: [DONE]\n\n')
  }
  // 每张图 5 道题：A 对（红笔和答案一致）、B 错（一致）、C 红笔判对但答案不一致（要看一眼，建议对）、D 听力红笔看不清（要看一眼，没建议）、E 红笔判错但答案一致（要看一眼，建议错）
  const KINDS = [
    { teacher: 'right', student: 'goes', ai: 'goes' }, { teacher: 'wrong', student: 'go', ai: 'goes' },
    { teacher: 'right', student: 'go', ai: 'goes' }, { teacher: 'unclear', student: '', ai: '听力' }, { teacher: 'wrong', student: 'goes', ai: 'goes' },
    // 听力判断题：学生写 ✗，红笔判错，AI 不知道答案 → 程序推出正确答案是 √
    { teacher: 'wrong', student: '✗', ai: '听力' }
  ]
  const server = http.createServer((req, res) => {
    let raw = ''
    req.on('data', c => { raw += c })
    req.on('end', () => {
      if (req.method !== 'POST' || !/\/chat\/completions$/.test(req.url)) { res.writeHead(404); res.end('{}'); return }
      let body
      try { body = JSON.parse(raw) } catch { res.writeHead(400); res.end('bad'); return }
      if (req.headers.authorization !== `Bearer ${SECRET}`) { res.writeHead(401, { 'Content-Type': 'application/json' }); res.end('{"error":{"message":"bad key"}}'); return }
      const sys = textOf(body.messages.find(m => m.role === 'system')?.content ?? '')
      const first = body.messages.filter(m => m.role === 'user')[0]
      const user = textOf(first?.content ?? '')
      const imgs = Array.isArray(first?.content) ? first.content.filter(p => p.type === 'image_url') : []
      let kind = 'other'
      if (/依次给你若干张小图/.test(sys)) kind = 'strip'
      else if (/逐题标知识点和题型/.test(sys)) kind = 'kp'
      else if (/错题讲解、举一反三/.test(sys)) kind = 'explain'
      else if (/只重写家长话术/.test(sys)) kind = 'text'
      state.requests.push({ kind, raw, images: imgs.length, sys })
      const code = /【学员】(\S+)/.exec(user)?.[1] ?? '学员'
      if (kind === 'strip') {
        const items = []
        imgs.forEach((im, k) => {
          const h = crypto.createHash('sha1').update(im.image_url.url).digest('hex')
          if (!state.seq.has(h)) state.seq.set(h, state.seq.size)
          const s = state.seq.get(h)
          KINDS.forEach((t, j) => items.push({
            img: k + 1, sec: '一、选择', no: String(s * 6 + j + 1), teacher: t.teacher, teacher_evidence: t.teacher === 'unclear' ? '' : '红笔', student: t.student,
            ai_answer: t.ai, ai_sure: t.ai !== '听力', stem: 'She ___ to school every day.', y: 0.08 + j * 0.15, note: ''
          }))
        })
        // 卷面分数：只有第一份卷子的第一张图旁边「写着」92 / 100，别的卷子读不到
        const first = imgs.some(im => state.seq.get(crypto.createHash('sha1').update(im.image_url.url).digest('hex')) === 0)
        return answer(body, res, JSON.stringify({ score_written: first ? '92' : null, full_score: first ? 100 : null, items }))
      }
      if (kind === 'kp') {
        const tree = (/【知识点树】[\s\S]*?列：[^\n]*\n([\s\S]*?)\n\s*【题型表】/.exec(user)?.[1] ?? '').split('\n').map(l => l.split('|')[0].trim()).filter(c => /\./.test(c))
        const qt = (/【题型表】[\s\S]*?列：[^\n]*\n([\s\S]*?)\n\s*【题目】/.exec(user)?.[1] ?? '').split('\n').map(l => l.split('|')[0].trim()).filter(Boolean)
        const ids = (/【题目】[^\n]*\n列：[^\n]*\n([\s\S]*?)\n\s*请按/.exec(user)?.[1] ?? '').split('\n').map(l => Number(l.split('|')[0])).filter(n => Number.isInteger(n) && n > 0)
        return answer(body, res, JSON.stringify({ items: ids.map((id, i) => ({ id, kp: tree[i % Math.min(2, tree.length)] ?? '', kp2: [], qtype: qt[0] ?? '' })) }))
      }
      if (kind === 'explain') {
        const wrongBlock = /【错题】[^\n]*\n列：[^\n]*\n([\s\S]*?)\n\s*【要出练习/.exec(user)?.[1] ?? ''
        const ids = wrongBlock.split('\n').map(l => Number(l.split('|')[0])).filter(n => Number.isInteger(n) && n > 0)
        const kps = (/【要出练习的知识点】[^\n]*\n列：[^\n]*\n([\s\S]*?)\n\s*【对应课程/.exec(user)?.[1] ?? '').split('\n').map(l => l.split('|')[0].trim()).filter(Boolean)
        return answer(body, res, JSON.stringify({
          // 三种回复轮着来：四项都有口诀 / 四项但口诀留空 / 模型只给一段 text（旧格式，当作「错在哪儿」）
          explain: ids.map((id, n) => (n % 3 === 0
            ? { id, wrongAt: '孩子写 go，应该是 goes。', kp: '说她做的事，动词要变样', method: '先找谁在做事，再看动词', trick: '他她它，动词加 s' }
            : n % 3 === 1 ? { id, wrongAt: '孩子写 go，应该是 goes。', kp: '说她做的事，动词要变样', method: '先找谁在做事，再看动词', trick: '' }
              : { id, text: '说「她」做的事，动词后面要加 s：She goes to school.' })),
          practice: kps.map(kp => ({ kp, questions: [{ q: 'My brother ___ football on Sundays.', options: ['play', 'plays', 'playing'], answer: 'plays', why: '说「他」做的事，动词加 s。' }, { q: 'The cat ___ milk every day.', options: ['drink', 'drinks', 'drinking'], answer: 'drinks', why: '说「它」做的事，动词加 s。' }] })),
          parentMessage: `${code}这次基础不错，有几道题还要加强：说他她它做的事时动词要加 s。可以针对这里专门练一练。`,
          summary: `${code}这次主要问题是动词后面忘了加 s。`
        }))
      }
      if (kind === 'text') return answer(body, res, JSON.stringify({ parentMessage: `${code}这次完成得不错，只有个别地方要加强，可以专门练一练。`, summary: `${code}整体不错。` }))
      return answer(body, res, '{"ok":true}')
    })
  })
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, requests: state.requests, stop: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()) })
  })))
}

const ctx = { mock: null, app: null, page: null }
const api = (fn, ...args) => ctx.page.evaluate(([f, a]) => window.api.grading[f](...a), [fn, args])
const stubSave = p => ctx.app.evaluate(({ dialog }, f) => { dialog.showSaveDialog = async () => ({ canceled: false, filePath: f }) }, p)
const stubOpen = ps => ctx.app.evaluate(({ dialog }, f) => { dialog.showOpenDialog = async () => ({ canceled: false, filePaths: f }) }, ps)
const go = async h => { await ctx.page.evaluate(x => { location.hash = x }, h); await sleep(600) }

/** 在页面里画一张合成卷子（白底黑字几行题目），写到临时目录 */
async function drawExam(file, w = 1000, h = 1400) {
  const b64 = await ctx.page.evaluate(([W, H]) => {
    const c = document.createElement('canvas'); c.width = W; c.height = H
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, W, H); g.fillStyle = '#000'
    g.font = 'bold 40px sans-serif'; g.fillText('Unit 5 Test Paper', 60, 70)
    g.font = '32px sans-serif'
    for (let i = 0; i < 24; i++) g.fillText(`${i + 1}. She ___ to school every day. ( ) A. go  B. goes`, 60, 140 + i * 52)
    return c.toDataURL('image/png').split(',')[1]
  }, [w, h])
  fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  return file
}

/** 画一张合成的「语文 / 数学」卷子（卷头写着学科，题目是该学科的典型字眼），让本机文字识别读到 */
async function drawSubjectExam(file, lines) {
  const b64 = await ctx.page.evaluate(([L]) => {
    const c = document.createElement('canvas'); c.width = 1100; c.height = 1500
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, 1100, 1500); g.fillStyle = '#000'
    g.font = 'bold 44px sans-serif'; g.fillText(L[0], 40, 80)
    g.font = '36px sans-serif'
    L.slice(1).forEach((t, i) => g.fillText(t, 40, 160 + i * 64))
    return c.toDataURL('image/png').split(',')[1]
  }, [lines])
  fs.writeFileSync(file, Buffer.from(b64, 'base64'))
  return file
}
const MATH_LINES = ['2025年春期小学五年级阶段性测试 数学试卷', '一、计算题。（20分）', '1. 口算：3.5 + 2.5 =    12 ÷ 4 =', '2. 脱式计算：36 × 25 =', '3. 竖式计算：缺 120 - 45 =', '二、解决问题（应用题）', '一根绳子长 3 米，用去 1.2 米，还剩多少米？', '三、小数和分数比大小', '四、求下面图形的面积和周长，单位厘米']
const CN_LINES = ['2025年春期小学五年级阶段性测试 语文试卷', '一、看拼音写词语。（8分）', '二、给加点字选择正确的读音，再组词。', '三、古诗默写。', '四、阅读短文，回答问题。', '五、习作：我的好朋友', '六、改正下面句子里的病句和标点', '七、写出下列词语的近义词和反义词']

/** 在 antd 选择框里选「新学员：名字」 */
async function pickNew(rootSel, name) {
  const { page } = ctx
  await page.locator(`${rootSel} input`).first().click()
  await page.locator(`${rootSel} input`).first().fill(name)
  await page.locator('.ant-select-item-option', { hasText: `新学员：${name}` }).first().click()
}

async function waitPaper(pred, ms = 150000, subject = 'english') {
  return waitFor(async () => { const ps = await api('papers', undefined, subject); const hit = pred(ps); return hit || null }, ms, 800)
}
const TERMINAL = ['review', 'done', 'failed']

async function main() {
  ctx.mock = await startMock()
  const r = await launch({ userDataDir: ud })
  Object.assign(ctx, r)
  const { page, mock } = ctx
  await page.evaluate(([c, k]) => window.api.ai.saveConfig(c, k), [{
    provider: 'custom', base_url: mock.baseUrl, model: 'mock-text-model', vision_model: 'mock-vision-model',
    concurrency: 2, auto_parse: true, batch_pages: 3, timeout_sec: 120, max_tokens: 8192
  }, SECRET])
  const png1 = await drawExam(path.join(work, 'exam1.png'))
  const png2 = await drawExam(path.join(work, 'exam2.png'), 1000, 1300)
  const png3 = await drawExam(path.join(work, 'exam3.png'), 1000, 1350)

  // ── 1 空状态 + 侧栏
  await go('#/students')
  check('学员页', '侧栏有「学员」，空状态有上传入口和一句话教法', (await page.locator('.ewb-sider').innerText()).includes('学员') && await page.locator('[data-testid=grading-upload-empty]').isVisible() && (await page.locator('[data-testid=grading-students-page]').innerText()).includes('拖进来'))

  // ── 2 新建学员 + 上传（界面操作）
  await page.click('[data-testid=grading-upload-btn]')
  await page.waitForSelector('[data-testid=grading-upload-mode]')
  await pickNew('[data-testid=grading-upload-student]', NAMES[0])
  await stubOpen([png1])
  await page.click('[data-testid=grading-dropzone]')
  await page.waitForSelector('[data-testid=grading-upload-thumbs] li')
  await page.fill('[data-testid=grading-upload-title]', '单元测试 Unit 5')
  await page.click('[data-testid=grading-upload-submit]')
  const closed = await waitFor(async () => !(await page.locator('[data-testid=grading-upload-mode]').isVisible()), 15000)
  check('上传', '上传后弹窗关闭，学员卡片出现', !!closed && await page.locator('[data-testid=grading-student-card]').count() === 1)
  const stu = (await api('students'))[0]
  check('上传', '新学员当场建好：真名存下，代号自动生成', stu?.name === NAMES[0] && /^学员A\d+/.test(stu.code), JSON.stringify(stu && { name: stu.name, code: stu.code }))

  // ── 3 等分析
  const p1 = await waitPaper(ps => ps.find(p => p.studentId === stu.id && TERMINAL.includes(p.status)))
  check('分析', '卷子分析到「有题要看一眼」', p1?.status === 'review', p1 ? `${p1.status} ${p1.statusText}` : '超时')
  if (!p1) throw new Error('分析没完成')
  const res1 = await api('result', p1.id)
  const c1 = res1.paper.counts
  check('分析', '自动判定出对、错、拿不准', c1.right > 0 && c1.wrong > 0 && c1.pending > 0, JSON.stringify(c1))
  check('分析', '每个请求类型都发生了（读题、标知识点、讲解）', ['strip', 'kp', 'explain'].every(k => mock.requests.some(q => q.kind === k)), [...new Set(mock.requests.map(q => q.kind))].join(','))
  check('分析', '读题请求带了图', mock.requests.filter(q => q.kind === 'strip').every(q => q.images > 0))
  check('R1 速度', '每次读图请求最多 3 条横条（请求数翻倍、并发跑）', mock.requests.filter(q => q.kind === 'strip').every(q => q.images >= 1 && q.images <= 3) && mock.requests.filter(q => q.kind === 'strip').length >= 2)
  check('R4 分数', '卷面分数读到了：92 / 满分 100', res1.paper.scoreWritten === '92' && res1.paper.fullScore === 100, JSON.stringify([res1.paper.scoreWritten, res1.paper.fullScore]))
  const jd = res1.items.find(i => i.studentAnswer === '✗')
  check('R2 判断题', '听力判断题判错：正确答案推出来是学生答案的反面（✗ → ✓）', jd?.verdict === 'wrong' && jd?.rightAnswer === '✓', JSON.stringify(jd && [jd.verdict, jd.rightAnswer, jd.aiAnswer]))
  const exReq = mock.requests.find(q => q.kind === 'explain')
  check('R3 讲解', '发给讲解的数据：✗ 说明是学生写的「错」，正确答案是推出来的 ✓', !!exReq && exReq.raw.includes('学生写的') && exReq.raw.includes('| ✓ |'))
  check('R3 讲解', '这道题的讲解不是「没写出来」', !/没写出来|还没确认/.test(jd?.explain ?? ''), jd?.explain)
  {
    const by = new Map()
    for (const i of res1.items.filter(i => i.box)) { const k = `${i.photo}/${i.page}/${i.box[0]}`; by.set(k, [...(by.get(k) ?? []), i.box]) }
    let ok = by.size > 0
    for (const bs of by.values()) { bs.sort((a, b) => a[1] - b[1]); for (let k = 1; k < bs.length; k++) if (bs[k][1] < bs[k - 1][3] - 1e-6) ok = false }
    check('R5 框', '同页同栏的题框互不重叠', ok, JSON.stringify([...by.values()][0]?.slice(0, 3)))
  }
  const gdir = path.join(ud, 'workbench-data', 'grading', p1.id)
  check('审核 2', '读完题后转换整图和横条小图都删了，只剩遮挡后的页面图和原图', !fs.existsSync(path.join(gdir, 'strips')) && fs.readdirSync(gdir).every(f => !/^conv-/.test(f)) && fs.readdirSync(gdir).some(f => /^page-0-0\.png$/.test(f)) && fs.readdirSync(gdir).some(f => /^src-0\./.test(f)), fs.readdirSync(gdir).join(','))
  check('审核 2', '没认出姓名栏时有白话提示（卷头已按惯例遮住）', !res1.notice || res1.notice.includes('卷头没认出姓名栏'), res1.notice ?? '（认出了姓名栏，无提示）')
  check('审核 8', '每组读完的结果落盘到 reads/', fs.existsSync(path.join(gdir, 'reads')) && fs.readdirSync(path.join(gdir, 'reads')).length >= 2, fs.existsSync(path.join(gdir, 'reads')) ? fs.readdirSync(path.join(gdir, 'reads')).join(',') : '没有')

  // ── 4 结果页
  await go(`#/students/${stu.id}`)
  await page.waitForSelector('[data-testid=grading-paper-row]')
  await page.click('[data-testid=grading-paper-row]')
  await page.waitForSelector('[data-testid=grading-result-page]')
  await page.waitForSelector('[data-testid=grading-count-right]')
  const num = async id => Number(((await page.locator(`[data-testid=${id}]`).innerText()).match(/\d+/) || [0])[0])
  check('结果页', '顶部对 / 错 / 拿不准计数和接口一致', (await num('grading-count-right')) === c1.right && (await num('grading-count-wrong')) === c1.wrong + c1.half && (await num('grading-count-unsure')) === Math.max(c1.pending, c1.unknown), `${await num('grading-count-right')}/${await num('grading-count-wrong')}/${await num('grading-count-unsure')}`)
  check('R4 分数', '结果页顶部显示读到的卷面分数 92 分、满分 100', (await page.locator('[data-testid=grading-score]').innerText()).includes('92') && (await page.locator('[data-testid=grading-score]').innerText()).includes('100'))
  check('结果页', '有拿不准的题：横条和「照读到的批改」入口都在', await page.locator('[data-testid=grading-review-banner]').isVisible() && await page.locator('[data-testid=grading-banner-bulk]').isVisible())
  check('结果页', '照片上画了框，三种状态都有（带 data-kind）', await page.locator('[data-testid=grading-box][data-kind=right]').count() > 0 && await page.locator('[data-testid=grading-box][data-kind=wrong]').count() > 0 && await page.locator('[data-testid=grading-box][data-kind=unsure]').count() > 0)
  check('结果页', '右边五个页签', (await page.locator('[data-testid=grading-right-pane] .ant-tabs-tab').count()) === 5)

  // ── 5 逐题确认
  const pendingItems = res1.items.filter(i => i.source === 'pending')
  const sug = pendingItems.filter(i => i.teacherMark === 'right' || i.teacherMark === 'wrong').length
  await page.click('[data-testid=grading-review-banner]')
  await page.waitForSelector('[data-testid=grading-review-skip]')
  check('确认', '弹窗显示白话原因，三个按钮都在', (await page.locator('[data-testid=grading-review-reason]').innerText()).includes('拿不准的原因') && await page.locator('[data-testid=grading-review-right]').isVisible() && await page.locator('[data-testid=grading-review-wrong]').isVisible() && await page.locator('[data-testid=grading-review-skip]').isVisible())
  const bulkBtn = page.locator('[data-testid=grading-review-bulk]')
  check('确认', '顶部有「剩下的都照读到的批改」，数字对', await bulkBtn.isVisible() && (await bulkBtn.innerText()).includes(`${sug} 道`), await bulkBtn.innerText().catch(() => ''))
  const suggestShown = await page.locator('.ewb-gr-bigbtn.is-suggest').count()
  const curMark = await page.locator('[data-testid=grading-review-progress]').innerText()
  check('确认', '读到批改的题，按钮高亮成建议', suggestShown === 1 || suggestShown === 0, `高亮 ${suggestShown} 个；${curMark}`)
  // 走到第一道有建议的题：不是建议题就点跳过
  for (let i = 0; i < pendingItems.length && await page.locator('.ewb-gr-bigbtn.is-suggest').count() === 0; i++) { await page.click('[data-testid=grading-review-skip]'); await sleep(150) }
  check('确认', '有建议的题上，回车键 = 照建议点（进入下一道）', await page.locator('.ewb-gr-bigbtn.is-suggest').count() === 1, '')
  const before = await page.locator('[data-testid=grading-review-progress]').innerText()
  await page.keyboard.press('Enter'); await sleep(400)
  const after = await page.locator('[data-testid=grading-review-progress]').innerText().catch(() => 'closed')
  check('确认', '按回车后进入下一道', after !== before, `${before} → ${after}`)
  // 「剩下的都照读到的批改」：二次确认
  await bulkBtn.click()
  await page.waitForSelector('[data-testid=grading-review-bulk-ok]')
  const confirmText = await page.locator('.ant-modal-confirm-content').innerText()
  check('确认', '二次确认里说清处理几道、剩几道自己看', /会把 \d+ 道题照老师读到的批改定下来/.test(confirmText) && /红笔看不清/.test(confirmText), confirmText.replace(/\n/g, ' '))
  await page.click('[data-testid=grading-review-bulk-ok]')
  await sleep(500)
  // 剩下红笔看不清的：自己点「对」，直到弹窗关闭并保存
  for (let i = 0; i < 40 && await page.locator('[data-testid=grading-review-skip]').isVisible().catch(() => false); i++) {
    if (await page.locator('[data-testid=grading-review-right]').isEnabled().catch(() => false)) await page.click('[data-testid=grading-review-right]').catch(() => {})
    await sleep(350)
  }
  const saved = await waitFor(async () => (await api('papers', stu.id)).find(p => p.id === p1.id)?.status === 'done', 60000, 600)
  check('确认', '全部点完后一次性提交，卷子变成「已分析完」', !!saved)
  const res2 = await api('result', p1.id)
  const c2 = res2.paper.counts
  check('确认', '计数更新：拿不准清零，对和错都变多', c2.pending === 0 && c2.right > c1.right && c2.wrong >= c1.wrong, JSON.stringify(c2))
  await sleep(800)
  check('确认', '结果页顶部计数跟着更新、提示横条消失', (await num('grading-count-unsure')) === 0 && !(await page.locator('[data-testid=grading-review-banner]').isVisible()))

  // ── 6 话术、复制
  await page.click('[data-testid=grading-tab-message]')
  await page.waitForSelector('[data-testid=grading-message-text]')
  const msg = await page.locator('[data-testid=grading-message-text]').inputValue()
  check('话术', '话术有内容，且代号已换回真名', msg.length > 10 && msg.includes(NAMES[0]) && !/学员A\d+/.test(msg), msg.slice(0, 40))
  await page.click('[data-testid=grading-copy-message]')
  await sleep(300)
  const clip = await page.evaluate(() => navigator.clipboard.readText().catch(() => null))
  check('话术', '一键复制：按钮变「已复制」，剪贴板里是话术', (await page.locator('[data-testid=grading-copy-message]').innerText()).includes('已复制') && (clip === null || clip === msg), clip === null ? '（读不到剪贴板，只看按钮）' : '')

  // ── 7 其余页签
  await page.click('[data-testid=grading-tab-wrong]')
  check('页签', '错题页签有题、有讲解', await page.locator('[data-testid=grading-wrong-item]').count() > 0 && await page.locator('[data-testid=grading-explain]').count() > 0)
  {
    const nWrong = await page.locator('[data-testid=grading-wrong-item]').count()
    const cnt = t => page.locator(`[data-testid=grading-explain-${t}]`).count()
    const labels = (await page.locator('[data-testid=grading-wrong-list]').innerText())
    check('讲解四段', '每道错题带小标题：错在哪儿 / 知识点考察 / 做题方法', labels.includes('错在哪儿') && labels.includes('知识点考察') && labels.includes('做题方法') && (await cnt('wrongAt')) === nWrong && (await cnt('kp')) > 0 && (await cnt('method')) > 0, `${nWrong} 道错题`)
    check('讲解四段', '口诀大招单独一个框；口诀留空的题不显示', (await cnt('trick')) > 0 && (await cnt('trick')) < nWrong && await page.locator('[data-testid=grading-wrong-item]:not(:has([data-testid=grading-explain-trick]))').count() > 0 && (await page.locator('[data-testid=grading-explain-trick]').first().innerText()).includes('★ 口诀大招'))
    check('讲解四段', '模型只给一段 text 时当作「错在哪儿」，不丢内容', (await page.locator('[data-testid=grading-explain-wrongAt]').allInnerTexts()).some(t => t.includes('She goes to school')))
    check('题目标题', '错题标题是「第一大题 · 第 n 题」，不是「一、选择 第 n 题」', /第一大题 · 第 \d+ 题/.test(await page.locator('.ewb-gr-wrong__top b').first().innerText()), await page.locator('.ewb-gr-wrong__top b').first().innerText())
  }
  await page.click('[data-testid=grading-tab-practice]')
  check('页签', '举一反三有题，可勾选、有答案开关', await page.locator('[data-testid=grading-practice-q]').count() > 0 && await page.locator('[data-testid=grading-practice-answers]').isVisible())
  await page.click('[data-testid=grading-tab-course]')
  check('页签', '课程对标有表格；没导入课程时给引导', await page.locator('[data-testid=grading-coursemap-row]').count() > 0 && await page.locator('[data-testid=grading-coursemap-guide]').isVisible())
  await page.click('[data-testid=grading-tab-overall]')
  check('页签', '整卷情况有统计', await page.locator('[data-testid=grading-overall]').isVisible())

  // ── 8 导出 Word
  const docx = path.join(work, '家长版.docx')
  await stubSave(docx)
  await page.click('[data-testid=grading-export-docx]')
  const got = await waitFor(() => fs.existsSync(docx) && fs.statSync(docx).size > 2000, 30000, 500)
  check('导出', '导出家长版（Word）生成了文件', !!got && fs.readFileSync(docx).subarray(0, 2).toString() === 'PK', got ? `${fs.statSync(docx).size} 字节` : '没生成')

  // ── 9 学员档案、总览
  await page.click('[data-testid=grading-back]')
  await page.waitForSelector('[data-testid=grading-student-page]')
  check('档案', '时间线有这份卷子；知识点三栏都在', await page.locator('[data-testid=grading-paper-row]').count() === 1 && await page.locator('[data-testid=grading-kp-fixed]').isVisible() && await page.locator('[data-testid=grading-kp-weak]').isVisible() && await page.locator('[data-testid=grading-kp-ok]').isVisible())
  check('档案', '知识点栏里有内容（还要加强）', await page.locator('[data-testid=grading-kp-weak] [data-testid=grading-kp-item]').count() > 0)
  await go('#/students/overview')
  await page.waitForSelector('[data-testid=grading-overview-page]')
  const ov = await waitFor(async () => (await page.locator('[data-testid=grading-overview-row]').count()) > 0, 15000)
  check('总览', '学情总览有知识点数据', !!ov, await page.locator('[data-testid=grading-overview-sum]').innerText().catch(() => ''))

  // ── 10 批量上传：两份、两个学员
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  await page.click('[data-testid=grading-upload-btn]')
  await page.waitForSelector('[data-testid=grading-upload-mode]')
  await page.click('[data-testid=grading-upload-mode] >> text=一次传很多份')
  await stubOpen([png2, png3])
  await page.click('[data-testid=grading-dropzone]')
  await page.waitForSelector('[data-testid=grading-batch-row]')
  await sleep(800)
  const rows = page.locator('[data-testid=grading-batch-row]')
  check('批量', '两张照片列成两行，各有一个「是谁的」下拉', await rows.count() === 2 && await page.locator('[data-testid=grading-batch-student]').count() === 2)
  await pickNew('[data-testid=grading-batch-row]:nth-child(1) [data-testid=grading-batch-student]', NAMES[1])
  await pickNew('[data-testid=grading-batch-row]:nth-child(2) [data-testid=grading-batch-student]', NAMES[2])
  check('批量', '不同学员不合并：合成 2 份', (await page.locator('[data-testid=grading-batch-summary]').innerText()).includes('合成 2 份'), await page.locator('[data-testid=grading-batch-summary]').innerText())
  await page.click('[data-testid=grading-upload-submit]')
  await waitFor(async () => !(await page.locator('[data-testid=grading-upload-mode]').isVisible()), 15000)
  const all = await waitPaper(ps => (ps.length >= 3 ? ps : null), 15000)
  const stus = await api('students')
  check('批量', '一次提交，两份卷子都进了队列，属于两个新学员', !!all && all.length === 3 && stus.length === 3 && stus.filter(s => NAMES.slice(1).includes(s.name)).length === 2, `${all?.length} 份，${stus.length} 位学员`)
  const done = await waitPaper(ps => (ps.length === 3 && ps.every(p => TERMINAL.includes(p.status)) ? ps : null), 180000)
  check('批量', '两份新卷子都分析出了结果（没卡住、没失败）', !!done && done.every(p => p.status !== 'failed'), done ? done.map(p => p.status).join(',') : '超时')

  // ── 10b 卷面分数读不到：不醒目显示「分数没读到」，给淡淡一句，可手填
  const noScore = done.find(p => p.id !== p1.id)
  check('R4 分数', '另两份卷子没读到分数：库里是空的', done.filter(p => p.id !== p1.id).every(p => !p.scoreWritten))
  await go(`#/students/${noScore.studentId}/papers/${noScore.id}`)
  await page.waitForSelector('[data-testid=grading-result-page]')
  await page.waitForSelector('[data-testid=grading-score-missing]')
  check('R4 分数', '读不到分数时不显示大号分数块，只有一行淡字提示手填', !(await page.locator('[data-testid=grading-score]').isVisible().catch(() => false)) && (await page.locator('[data-testid=grading-score-missing]').innerText()).includes('手动填'))
  await page.click('[data-testid=grading-edit]')
  await page.fill('[data-testid=grading-edit-score]', '88')
  await page.click('.ant-modal-footer .ant-btn-primary')
  await page.waitForSelector('[data-testid=grading-score]')
  check('R4 分数', '改名弹窗里手填卷面分数 88，保存后顶部显示', (await page.locator('[data-testid=grading-score]').innerText()).includes('88'))
  check('小问题', '日期校验真实性：2026-13-45 被拒绝', await api('paperUpdate', noScore.id, { examDate: '2026-13-45' }).then(() => false, () => true))

  // ── 10c 老师改对错：新变成错的题补讲解、补练习；返回 textsUpdated；重新分析两个选项
  const r3 = await api('result', noScore.id)
  const target = r3.items.find(i => i.verdict === 'right')
  const reqsBefore = mock.requests.length
  const rv = await api('review', [{ itemId: target.id, verdict: 'wrong' }])
  check('审核 3', '看一眼改成错：返回 textsUpdated = true，这道题补了讲解', rv.textsUpdated === true && !!rv.items.find(i => i.id === target.id)?.explain, rv.items.find(i => i.id === target.id)?.explain)
  check('审核 3', '补讲解只发这一道新错题（讲解请求里没有别的错题）', mock.requests.slice(reqsBefore).filter(q => q.kind === 'explain').length === 1)
  const pBefore = (await api('papers', noScore.studentId)).find(p => p.id === noScore.id)
  // 重新写讲解和话术：保留点过的对错
  await api('retry', noScore.id)
  const again = await waitPaper(ps => ps.find(p => p.id === noScore.id && TERMINAL.includes(p.status)), 120000)
  const r4 = await api('result', noScore.id)
  check('审核 4', '「重新写讲解和话术」保留你点过的对错，不重新读照片', again?.status !== 'failed' && r4.items.find(i => i.id === target.id)?.verdict === 'wrong' && r4.items.find(i => i.id === target.id)?.source === 'human', again?.status)
  const stripBefore = mock.requests.filter(q => q.kind === 'strip').length
  await api('retry', noScore.id, { reread: true })
  const again2 = await waitPaper(ps => ps.find(p => p.id === noScore.id && TERMINAL.includes(p.status) && p.status !== 'queued'), 150000)
  const r5 = await api('result', noScore.id)
  check('审核 4', '「重新读照片」清掉点过的对错、再读一遍图', again2?.status !== 'failed' && mock.requests.filter(q => q.kind === 'strip').length > stripBefore && r5.items.every(i => i.id !== target.id) && !r5.items.some(i => i.source === 'human'), `${again2?.status}`)
  void pBefore


  // ── 10d 按学科隔离：英语下的卷子，数学下看不到；数学下传的卷子，英语下看不到
  const pick = async id => {
    await page.locator('[data-testid=subject-switch]').click()
    await page.locator(`[data-testid=subject-opt-${id}]`).click()
    await waitFor(async () => (await page.locator('[data-testid=subject-switch]').getAttribute('data-subject')) === id, 8000)
    await sleep(500)
  }
  const enPapers = await api('papers', undefined, 'english')
  check('学科', '1.7.1 之前和默认上传的卷子都是英语：英语下 3 份，数学、语文下 0 份', enPapers.length === 3 && (await api('papers', undefined, 'math')).length === 0 && (await api('papers', undefined, 'chinese')).length === 0, String(enPapers.length))
  const sMath = await api('students', 'math')
  check('学科', '学员三科共用：数学下学员列表还是 3 位，但卷子数都是 0', sMath.length === 3 && sMath.every(x => x.paperCount === 0 && x.allPaperCount === 1 && x.lastExamDate === null), JSON.stringify(sMath.map(x => [x.paperCount, x.allPaperCount])))
  check('学科', '数学下看学员的知识点状态是空的', (await api('kpStates', stu.id, 'math')).length === 0 && (await api('kpStates', stu.id, 'english')).length > 0)
  const ovMath = await api('overview', { subject: 'math' })
  const ovEn = await api('overview', { subject: 'english' })
  check('学科', '学情总览按学科：数学 0 份卷子，英语 3 份', ovMath.paperCount === 0 && ovMath.kps.length === 0 && ovEn.paperCount === 3, `${ovMath.paperCount}/${ovEn.paperCount}`)
  await pick('math')
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  const cards = page.locator('[data-testid=grading-student-card]')
  check('学科', '数学下学员页：三位学员都在，每张卡片写着「数学还没有卷子」，不显示英语的数字', await cards.count() === 3 && await page.locator('[data-testid=grading-card-nopaper]').count() === 3 && (await page.locator('[data-testid=grading-card-nopaper]').first().innerText()).includes('数学还没有卷子') && !(await page.locator('[data-testid=grading-student-grid]').innerText()).includes('还要加强'))
  await go(`#/students/${stu.id}`)
  await page.waitForSelector('[data-testid=grading-student-page]')
  check('学科', '数学下学员档案：卷子列表和知识点都是空的', await page.locator('[data-testid=grading-paper-row]').count() === 0 && await page.locator('[data-testid=grading-kp-item]').count() === 0)
  await go('#/students/overview')
  await page.waitForSelector('[data-testid=grading-overview-page]')
  await sleep(800)
  check('学科', '数学下学情总览看不到英语卷子', await page.locator('[data-testid=grading-overview-row]').count() === 0 && (await page.locator('[data-testid=grading-overview-page]').innerText()).includes('数学卷子'))
  // 数学下上传一份
  await go(`#/students/${stu.id}`)
  await page.waitForSelector('[data-testid=grading-student-page]')
  await page.click('[data-testid=grading-upload-btn]')
  await page.waitForSelector('[data-testid=grading-upload-mode]')
  check('学科', '上传窗口写明这次传的是数学卷子', (await page.locator('[data-testid=grading-upload-subject]').innerText()).includes('数学'))
  const pngMath = await drawSubjectExam(path.join(work, 'math.png'), MATH_LINES)
  await stubOpen([pngMath])
  await page.click('[data-testid=grading-dropzone]')
  await page.waitForSelector('[data-testid=grading-upload-thumbs] li')
  await page.click('[data-testid=grading-upload-submit]')
  await waitFor(async () => !(await page.locator('[data-testid=grading-upload-mode]').isVisible()), 15000)
  const mp = await waitPaper(ps => ps.find(p => TERMINAL.includes(p.status)), 150000, 'math')
  check('学科', '数学下传的卷子存成数学，分析成功', mp?.subject === 'math' && mp.status !== 'failed', mp ? `${mp.subject} ${mp.status} ${mp.statusText}` : '超时')
  check('学科', '读图用的是数学版提示词，不是英语版', mock.requests.some(q => q.kind === 'strip' && q.sys.includes('小学数学老师的助手')) && mock.requests.filter(q => q.kind === 'strip').some(q => q.sys.includes('小学英语老师的助手')))
  const mres = await api('result', mp.id)
  check('学科', '数学卷子里没有题被标成听力', mres.items.length > 0 && mres.items.every(i => !i.isListening))
  check('学科', '数学下：这位学员 1 份卷子，英语那份不在', (await api('papers', stu.id, 'math')).length === 1 && (await api('papers', stu.id, 'english')).length === 1)
  await sleep(800)
  check('学科', '数学下档案的时间线只有数学那份', await page.locator('[data-testid=grading-paper-row]').count() === 1)
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  await sleep(500)
  check('学科', '数学下学员页：有数学卷子的学员排最前，其余两位写「数学还没有卷子」', (await page.locator('[data-testid=grading-student-card]').first().getAttribute('data-student-id')) === stu.id && await page.locator('[data-testid=grading-card-nopaper]').count() === 2)
  const ovMath2 = await api('overview', { subject: 'math' })
  check('学科', '数学学情总览：1 位学员、1 份卷子', ovMath2.paperCount === 1 && ovMath2.studentCount === 1, JSON.stringify([ovMath2.studentCount, ovMath2.paperCount]))
  // 正在看数学卷子的结果页，切到英语 → 回到学员档案
  await go(`#/students/${stu.id}/papers/${mp.id}`)
  await page.waitForSelector('[data-testid=grading-result-page]')
  await pick('english')
  const back = await waitFor(async () => (await page.evaluate(() => location.hash)) === `#/students/${stu.id}`, 8000)
  check('学科', '正在看数学卷子的结果页时切到英语：自动回到学员档案，不继续显示数学内容', !!back && !(await page.locator('[data-testid=grading-result-page]').isVisible().catch(() => false)))
  check('学科', '切回英语：档案里只有英语那份', await page.locator('[data-testid=grading-paper-row]').count() === 1 && (await api('papers', undefined, 'english')).every(p => p.id !== mp.id))
  // 改学科：把英语下的一份卷子改成语文
  const mv = enPapers.find(p => p.id !== p1.id)
  await go(`#/students/${mv.studentId}/papers/${mv.id}`)
  await page.waitForSelector('[data-testid=grading-result-page]')
  await page.click('[data-testid=grading-edit]')
  await page.click('[data-testid=grading-edit-subject]')
  await page.locator('.ant-select-item-option', { hasText: '语文卷子' }).click()
  await page.click('.ant-modal-footer .ant-btn-primary')
  await page.waitForSelector('[data-testid=grading-subject-ok]')
  const ctext = await page.locator('.ant-modal-confirm-content').innerText()
  check('学科', '改学科前弹确认：说明会重新识别、要几分钟、会出现在语文下', ctext.includes('重新识别') && ctext.includes('几分钟') && ctext.includes('语文'), ctext.replace(/\n/g, ' '))
  await page.click('[data-testid=grading-subject-ok]')
  const inCn = await waitFor(async () => (await api('papers', undefined, 'chinese')).find(p => p.id === mv.id && TERMINAL.includes(p.status)), 150000, 800)
  check('学科', '改成语文后，这份卷子出现在语文下、英语下没有了，并按语文重新识别完成', !!inCn && inCn.status !== 'failed' && (await api('papers', undefined, 'english')).every(p => p.id !== mv.id), inCn ? `${inCn.status} ${inCn.statusText}` : '超时')
  check('学科', '重新识别时读图用了语文版提示词', mock.requests.some(q => q.kind === 'strip' && q.sys.includes('小学语文老师的助手')))
  await pick('chinese')
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  await sleep(500)
  check('学科', '语文下学员页：改过来的那位排最前，其余写「语文还没有卷子」', (await page.locator('[data-testid=grading-student-card]').first().getAttribute('data-student-id')) === mv.studentId && await page.locator('[data-testid=grading-card-nopaper]').count() === 2)
  await pick('english')


  // ── 10e 自动认学科：数学下传了一张卷头写着「语文试卷」的卷子 → 自动放到语文，数学下有提示，老师手动改过学科的不再被改回
  const pngCn = await drawSubjectExam(path.join(work, 'chinese.png'), CN_LINES)
  await pick('math')
  await go(`#/students/${stu.id}`)
  await page.waitForSelector('[data-testid=grading-student-page]')
  await page.click('[data-testid=grading-upload-btn]')
  await page.waitForSelector('[data-testid=grading-upload-mode]')
  await stubOpen([pngCn])
  await page.click('[data-testid=grading-dropzone]')
  await page.waitForSelector('[data-testid=grading-upload-thumbs] li')
  await page.click('[data-testid=grading-upload-submit]')
  await waitFor(async () => !(await page.locator('[data-testid=grading-upload-mode]').isVisible()), 15000)
  const cnPaper = await waitFor(async () => (await api('papers', stu.id, 'chinese')).find(p => p.id !== mv.id && TERMINAL.includes(p.status)), 150000, 800)
  check('认学科', '数学下传的语文卷头卷子：最终在语文下出现，数学下没有它', !!cnPaper && cnPaper.status !== 'failed' && (await api('papers', stu.id, 'math')).every(p => p.id !== cnPaper.id), cnPaper ? `${cnPaper.subject} ${cnPaper.status} ${cnPaper.statusText}` : '超时')
  const cnRes = cnPaper ? await api('result', cnPaper.id) : null
  check('认学科', '结果里有一句提示：看起来是语文卷，已经放到语文里了', !!cnRes?.notice && cnRes.notice.includes('语文卷') && cnRes.notice.includes('已经放到语文里了'), cnRes?.notice)
  check('认学科', '读图用的是语文版提示词（认完学科才读图）', mock.requests.filter(q => q.kind === 'strip').some(q => q.sys.includes('小学语文老师的助手')) )
  await sleep(1000)
  const banner = page.locator('[data-testid=grading-moved-banner]')
  check('认学科', '数学下的学员档案顶部提示：有 1 份放到了语文，不是丢了', await banner.isVisible() && (await banner.innerText()).includes('语文') && (await banner.innerText()).includes('1'), await banner.innerText().catch(() => '看不到'))
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  check('认学科', '数学下的学员页也有同样的提示', await page.locator('[data-testid=grading-moved-banner]').isVisible())
  await page.click('[data-testid=grading-moved-go]')
  await waitFor(async () => (await page.locator('[data-testid=subject-switch]').getAttribute('data-subject')) === 'chinese', 8000)
  await sleep(600)
  check('认学科', '点「去语文看看」：切到语文，并停在这位学员的档案页', (await page.evaluate(() => location.hash)) === `#/students/${stu.id}` && await page.locator('[data-testid=grading-paper-row]').count() >= 1)
  await pick('math')
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  await page.click('[data-testid=grading-moved-dismiss]')
  await sleep(600)
  check('认学科', '点「知道了」后提示消失', !(await page.locator('[data-testid=grading-moved-banner]').isVisible().catch(() => false)))
  check('认学科', '老师手动改成语文的那份（图是英语卷）没有被自动改回英语', (await api('papers', undefined, 'chinese')).some(p => p.id === mv.id))
  await pick('english')

  // ── 11 隐私：模拟 AI 收到的所有请求里没有真名
  const leaked = mock.requests.filter(q => NAMES.some(n => q.raw.includes(n)))
  check('隐私', `模拟 AI 共收到 ${mock.requests.length} 个请求，正文里都不含学员真名`, mock.requests.length > 5 && leaked.length === 0, leaked.map(q => q.kind).join(','))
  check('隐私', '请求里用的是学员代号', mock.requests.some(q => /学员A\d+/.test(q.raw)))
}

main().then(async () => {
  try { await ctx.app?.close() } catch { /* 已关闭 */ }
  try { await ctx.mock?.stop() } catch { /* 已关闭 */ }
  process.exit(L.finish(path.join(__dirname, 'last-result-grading.json')) ? 1 : 0)
}, async e => {
  console.error('E2E 异常:', e)
  check('E2E', '测试脚本未异常退出', false, e.message)
  try { await ctx.page?.screenshot({ path: path.join(work, 'fail.png') }); console.log('失败截图：', path.join(work, 'fail.png')) } catch { /* 忽略 */ }
  try { await ctx.app?.close() } catch { /* 已关闭 */ }
  try { await ctx.mock?.stop() } catch { /* 已关闭 */ }
  process.exit(L.finish(path.join(__dirname, 'last-result-grading.json')) ? 1 : 1)
})
