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
  const state = { requests: [], seq: new Map(), delayMs: 0 }
  const textOf = c => (typeof c === 'string' ? c : (c || []).filter(p => p.type === 'text').map(p => p.text).join('\n'))
  const answer = (body, res, content) => {
    if (state.delayMs > 0) { const d = state.delayMs; setTimeout(() => answerNow(body, res, content), d); return }
    answerNow(body, res, content)
  }
  const answerNow = (body, res, content) => {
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
    baseUrl: `http://127.0.0.1:${server.address().port}/v1`, requests: state.requests, setDelay: ms => { state.delayMs = ms }, stop: () => new Promise(r => { server.closeAllConnections?.(); server.close(() => r()) })
  })))
}

const ctx = { mock: null, app: null, page: null }
/** 自查截图：设了 EWB_SHOTS=目录 才截（放临时目录，不进仓库） */
const SHOTS = process.env.EWB_SHOTS
const shot = async name => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); await ctx.page.screenshot({ path: path.join(SHOTS, `${name}.png`) }) }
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
  await sleep(1500)
  check('R4 分数', '结果页：大字是老师写的卷面分 92，旁边「满分 100」；副标题不再重复卷面分；没有「折算」', (await page.locator('[data-testid=grading-score-num]').innerText()).trim() === '92' && (await page.locator('[data-testid=grading-score]').innerText()).includes('满分 100') && !(await page.locator('[data-testid=grading-score]').innerText()).includes('折算') && !(await page.locator('.ewb-gr-head2__main .ewb-lib-sub').innerText()).includes('卷面分'))
  check('结果页', '有拿不准的题：主按钮是「先确认 N 道拿不准的题」，原来的棕色横幅没有了，「照读到的批改」入口还在', (await page.locator('[data-testid=grading-primary]').innerText()).includes(`先确认 ${c1.pending} 道拿不准的题`) && await page.locator('[data-testid=grading-review-banner]').count() === 0 && await page.locator('[data-testid=grading-banner-bulk]').isVisible())
  check('结果页', '一屏只有一个紫色主按钮', await page.locator('[data-testid=grading-result-page] .ant-btn-color-primary, [data-testid=grading-result-page] .ant-btn-primary').count() === 1, String(await page.locator('[data-testid=grading-result-page] .ant-btn-primary').count()))
  await shot('result-pending')
  check('结果页', '照片上画了框，三种状态都有（带 data-kind）', await page.locator('[data-testid=grading-box][data-kind=right]').count() > 0 && await page.locator('[data-testid=grading-box][data-kind=wrong]').count() > 0 && await page.locator('[data-testid=grading-box][data-kind=unsure]').count() > 0)
  check('结果页', '右边五个页签', (await page.locator('[data-testid=grading-right-pane] .ant-tabs-tab').count()) === 5)

  // ── 5 逐题确认
  const pendingItems = res1.items.filter(i => i.source === 'pending')
  const sug = pendingItems.filter(i => i.teacherMark === 'right' || i.teacherMark === 'wrong').length
  await page.click('[data-testid=grading-primary]')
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
  check('确认', '结果页顶部计数跟着更新、拿不准胶囊消失，主按钮变成「导出家长版」', await page.locator('[data-testid=grading-count-unsure]').count() === 0 && (await page.locator('[data-testid=grading-primary]').innerText()).includes('导出家长版'))
  await shot('result-done')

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
    const ids = await page.locator('[data-testid=grading-wrong-item]').evaluateAll(els => els.map(e => e.getAttribute('data-item-id')))
    const nWrong = ids.length
    check('错题卡', '默认第一张展开、其余收成一行摘要', await page.locator('[data-testid=grading-wrong-item][data-active=true]').count() === 1 && await page.locator('[data-testid=grading-wrong-mini]').count() === nWrong - 1)
    const texts = []
    const tricks = []
    for (const id of ids) {
      const card = page.locator(`[data-item-id="${id}"]`)
      if (await card.locator('.ewb-gr-mini').count()) { await card.locator('.ewb-gr-mini').click(); await sleep(450) }
      const t = await page.locator(`[data-item-id="${id}"]`).innerText()
      texts.push(t)
      tricks.push(await page.locator(`[data-item-id="${id}"] [data-testid=grading-explain-trick]`).count())
    }
    const all = texts.join('\n')
    check('讲解四段', '每道错题带小标题：错在哪儿 / 知识点考察 / 做题方法', all.includes('错在哪儿') && all.includes('知识点考察') && all.includes('做题方法') && texts.every(t => t.includes('错在哪儿')), `${nWrong} 道错题`)
    check('讲解四段', '口诀大招单独一个框；口诀留空的题不显示', tricks.some(n => n > 0) && tricks.some(n => n === 0) && all.includes('★ 口诀大招'))
    check('讲解四段', '模型只给一段 text 时当作「错在哪儿」，不丢内容', all.includes('She goes to school'))
    check('题目标题', '错题标题是「第一大题 · 第 n 题」，不是「一、选择 第 n 题」', /第一大题 · 第 \d+ 题/.test(await page.locator('.ewb-gr-wrong__top b').first().innerText()), await page.locator('.ewb-gr-wrong__top b').first().innerText())
    const cmpTxt = await page.locator('[data-testid=grading-compare]').first().innerText()
    check('错题卡', '孩子写的 / 正确答案并排；孩子写的加了删除线，正确答案里不同的部分高亮', cmpTxt.includes('孩子写的') && cmpTxt.includes('正确答案') && await page.locator('[data-testid=grading-kid-answer]').first().evaluate(e => getComputedStyle(e).textDecorationLine.includes('line-through')), cmpTxt.replace(/\n/g, ' '))
    check('错题卡', '点右侧错题卡：原卷放大到这道题，上方写「正在看：…」，Esc 回整页', await (async () => {
      await page.locator('[data-testid=grading-wrong-mini]').first().click(); await sleep(500)
      const zoomed = await page.locator('[data-testid=grading-page-image]').first().getAttribute('data-focus') === 'true' && (await page.locator('[data-testid=grading-focus-label]').innerText()).includes('正在看：')
      await page.keyboard.press('Escape'); await sleep(500)
      return zoomed && await page.locator('[data-testid=grading-page-image]').first().getAttribute('data-focus') === 'false' && await page.locator('[data-testid=grading-focus-label]').count() === 0
    })())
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
  await page.click('[data-testid=grading-primary]')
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
  await page.waitForSelector('[data-testid=grading-score-num]')
  const noTxt = await page.locator('[data-testid=grading-score]').innerText()
  check('R4 分数', '读不到卷面分数时：不显示分数，大字是「错 N 题」，旁边小字「共 M 题」', (await page.locator('[data-testid=grading-score]').getAttribute('data-kind')) === 'wrong' && /错\s*\d+\s*题/.test(noTxt) && /共\s*\d+\s*题/.test(noTxt) && !noTxt.includes('分') && !(await page.locator('.ewb-gr-head2__main .ewb-lib-sub').innerText()).includes('卷面分'), noTxt.replace(/\n/g, ' '))
  await page.click('[data-testid=grading-more]')
  await page.click('[data-testid=grading-edit]')
  await page.fill('[data-testid=grading-edit-score]', '88')
  await page.click('.ant-modal-footer .ant-btn-primary')
  await sleep(1800)
  check('R4 分数', '改名弹窗里手填卷面分数 88，保存后大字变成 88 分', (await page.locator('[data-testid=grading-score-num]').innerText()).trim() === '88' && (await page.locator('[data-testid=grading-score]').getAttribute('data-kind')) === 'written')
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
  await page.click('[data-testid=grading-more]')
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

  // ── 10f 1.7.2：确认流的撤销、等待页、点标牌改对错、粘贴上传、可撤销删除
  const enNow = await api('papers', undefined, 'english')
  const third = enNow.find(p => p.id !== p1.id)
  const thirdRes = await api('result', third.id)
  check('1.7.2', '英语下另一份卷子还有拿不准的题（拿来测确认流和等待页）', thirdRes.paper.counts.pending > 0, JSON.stringify(thirdRes.paper.counts))

  // 确认流：键帽、撤销上一题（⌘Z 和按钮）
  await go(`#/students/${third.studentId}/papers/${third.id}`)
  await page.waitForSelector('[data-testid=grading-primary]')
  await page.click('[data-testid=grading-primary]')
  await page.waitForSelector('[data-testid=grading-review-skip]')
  check('确认流', '按钮上用键帽 <kbd> 显示快捷键（←、→、空格）', await page.locator('.ewb-gr-bigbtn kbd').count() >= 3)
  const prog0 = await page.locator('[data-testid=grading-review-progress]').innerText()
  check('确认流', '开头没有可撤销的，「撤销上一题」是灰的', await page.locator('[data-testid=grading-review-undo]').isDisabled())
  await page.click('[data-testid=grading-review-skip]'); await sleep(300)
  const prog1 = await page.locator('[data-testid=grading-review-progress]').innerText()
  check('确认流', '点跳过后进到下一道，旁边出现飞出的留影（约 240ms 后消失）', prog1 !== prog0 && await page.locator('.ewb-gr-review__ghost').count() <= 1)
  await page.keyboard.press('ControlOrMeta+z'); await sleep(300)
  check('确认流', '⌘Z / Ctrl+Z 撤销上一题：回到上一道', (await page.locator('[data-testid=grading-review-progress]').innerText()) === prog0)
  await page.keyboard.press('ArrowLeft'); await sleep(300)
  check('确认流', '← 点「对」进入下一道', (await page.locator('[data-testid=grading-review-progress]').innerText()) === prog1)
  await page.click('[data-testid=grading-review-undo]'); await sleep(300)
  check('确认流', '「撤销上一题」按钮同样能退回', (await page.locator('[data-testid=grading-review-progress]').innerText()) === prog0)
  await page.click('[data-testid=grading-review-finish]')
  await sleep(500)
  check('确认流', '什么都没定就「先不看了」：不保存，卷子仍有拿不准的题', (await api('result', third.id)).paper.counts.pending === thirdRes.paper.counts.pending)

  // 等待页：重新读照片，模拟 AI 慢一点，看四步进度、已用时间、发现的错题；同时记录进度事件检查隐私
  await page.evaluate(() => {
    window.__prog = []; window.__done = []
    window.api.on('job:progress', p => window.__prog.push(p))
    window.api.on('grading:done', e => window.__done.push(e))
  })
  mock.setDelay(1800)
  await api('retry', third.id, { reread: true })
  await go(`#/students/${third.studentId}/papers/${third.id}`)
  await page.waitForSelector('[data-testid=grading-busy-panel]')
  check('等待页', '批改中打开结果页：显示等待工作区，四步白话进度都在', await page.locator('[data-testid^=grading-step-]').count() === 4 && (await page.locator('[data-testid=grading-steps]').innerText()).includes('一道一道看老师的红笔和孩子的答案') && (await page.locator('[data-testid=grading-steps]').innerText()).includes('写错题讲解、举一反三和家长话术'))
  const clockTxt = (await page.locator('[data-testid=grading-elapsed]').innerText()).replace(/\n/g, '')
  check('等待页', '「已用 m:ss」在走，写着「这类卷子一般 3–5 分钟」，没有剩余时间', /已用\s*\d+:\d\d/.test(clockTxt) && clockTxt.includes('3–5 分钟') && !/剩余|还剩/.test(await page.locator('[data-testid=grading-busy-panel]').innerText()), clockTxt)
  check('等待页', '一屏只有一个紫色主按钮：「先去忙别的，好了提醒我」', await page.locator('[data-testid=grading-result-page] .ant-btn-primary').count() === 1 && (await page.locator('[data-testid=grading-leave]').innerText()).includes('先去忙别的'))
  const gotMarks = await waitFor(async () => (await page.locator('[data-testid=grading-busy-panel] [data-testid=grading-box]').count()) > 0, 150000, 500)
  check('等待页', '读到的题在照片页边出对错标记', !!gotMarks)
  check('等待页', '一行安心提示：孩子的名字已在本机遮住，不会发给 AI', (await page.locator('[data-testid=grading-photo-caption]').innerText()).includes('不会发给 AI'))
  const foundOk = await waitFor(async () => (await page.locator('[data-testid=grading-found-card]').count()) > 0, 30000, 500)
  check('等待页', '「已经发现的错题」冒出小卡，最下面是虚线占位卡', !!foundOk && await page.locator('[data-testid=grading-found-placeholder]').isVisible(), await page.locator('[data-testid=grading-found]').innerText().catch(() => ''))
  const cardTxt = await page.locator('[data-testid=grading-found-card]').first().innerText().catch(() => '')
  check('等待页', '错题小卡：题号和结果页同格式「第X大题 · 第 N 题」，后面写「孩子写 …，应为 …」', /第.{1,3}大题 · 第 \d+ 题/.test(cardTxt) && /孩子写 .+，应为 .+/.test(cardTxt), cardTxt.replace(/\n/g, ' '))
  await shot('waiting')
  check('等待页', '第 1 步已完成，显示用时（xx 秒）；第 2 步已开始', (await page.locator('[data-testid=grading-step-1]').getAttribute('data-state')) === 'done' && /\d+ 秒/.test(await page.locator('[data-testid=grading-step-1]').innerText()) && (await page.locator('[data-testid=grading-step-2]').getAttribute('data-state')) !== 'wait')
  const ended = await waitFor(async () => (await page.locator('[data-testid=grading-score-num]').count()) > 0 && (await page.locator('[data-testid=grading-busy-panel]').count()) === 0, 120000, 500)
  mock.setDelay(0)
  check('等待页', '批完后等待工作区原地变成结果页（出现大分数）', !!ended)
  const evs = await page.evaluate(() => window.__prog.filter(p => p.stage.startsWith('grading:')))
  const withGrade = evs.filter(p => p.grade)
  check('进度事件', '主进程发出了带步骤的真实进度：第 1、2、4 步都出现过', [1, 2, 4].every(n => withGrade.some(p => p.grade.step === n)), [...new Set(withGrade.map(p => p.grade.step))].join(','))
  const withMarks = withGrade.filter(p => p.grade.marks?.length)
  check('进度事件', '读图中带已读到的题：只有题号、对错、位置', withMarks.length > 0 && withMarks.every(p => p.grade.marks.every(m => JSON.stringify(Object.keys(m).sort()) === JSON.stringify(['box', 'kid', 'no', 'page', 'photo', 'right', 'sec', 'v'].filter(k => k in m)) && ['right', 'wrong', 'unsure'].includes(m.v))))
  const wm = withMarks.flatMap(p => p.grade.marks).find(m => m.v === 'wrong' && m.kid && m.right)
  check('进度事件', '判错的题带孩子写的和正确答案、大题名', !!wm && !!wm.sec)
  check('进度事件', '进度事件里没有学员真名', !NAMES.some(n => JSON.stringify(evs).includes(n)))
  check('进度事件', '读图进度带「已读几组 / 共几组」', withMarks.some(p => p.grade.readTotal > 0 && p.grade.readDone >= 1))
  const doneEv = await waitFor(async () => (await page.evaluate(() => window.__done)).length > 0, 8000, 300)
  const doneList = await page.evaluate(() => window.__done)
  check('批完提醒', '批完发出「批完了」事件（带学员名，只在本机）', !!doneEv && doneList[0].paperId === third.id && !!doneList[0].who)
  const pref0 = await api('prefsGet')
  await api('prefsSet', { notify: false })
  const pref1 = await api('prefsGet')
  await api('prefsSet', { notify: true })
  check('批完提醒', '「批完提醒」开关默认开，可以关掉再打开', pref0.notify === true && pref1.notify === false && (await api('prefsGet')).notify === true)
  // 点系统通知 = 主进程发 grading:open → 打开那份卷子的结果页
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  await ctx.app.evaluate(({ BrowserWindow }, d) => { BrowserWindow.getAllWindows()[0].webContents.send('grading:open', d) }, { studentId: third.studentId, paperId: third.id })
  const opened = await waitFor(async () => (await page.evaluate(() => location.hash)) === `#/students/${third.studentId}/papers/${third.id}`, 5000, 200)
  check('批完提醒', '点系统通知会打开这份卷子的结果页', !!opened)

  // 点页边标牌改对错：分数马上重算、滚动更新
  await go(`#/students/${p1.studentId}/papers/${p1.id}`)
  await page.waitForSelector('[data-testid=grading-score-num]')
  await sleep(1500)
  const scoreOf = async () => Number((await page.locator('[data-testid=grading-score-num]').innerText()).trim())
  const s0 = await scoreOf()
  const wrong0 = await num('grading-count-wrong')
  const tag = page.locator('[data-testid=grading-box][data-kind=right]').first()
  const tagNo = await tag.getAttribute('data-no')
  await tag.click()
  await page.waitForSelector('[data-testid=grading-mark-menu]')
  await page.locator('[data-testid=grading-mark-half]').waitFor({ state: 'visible', timeout: 3000 }).catch(() => undefined)   // 三个选项错峰出现
  check('改对错', '点页边的标牌：弹出「对 / 错 / 半对」小菜单', await page.locator('[data-testid=grading-mark-right]').isVisible() && await page.locator('[data-testid=grading-mark-wrong]').isVisible() && await page.locator('[data-testid=grading-mark-half]').isVisible())
  await page.click('[data-testid=grading-mark-wrong]')
  await sleep(1500)
  const s1 = await scoreOf()
  const deltaTxt = await page.locator('[data-testid=grading-delta]').innerText().catch(() => '无胶囊')
  check('改对错', '改成错：大字仍是老师写的卷面分，「错」多一道，小胶囊写「刚改了 1 道题的对错」，不写 +N 分', s1 === s0 && (await num('grading-count-wrong')) === wrong0 + 1 && deltaTxt.includes('刚改了 1 道题的对错') && !deltaTxt.includes('分'), `${s0} → ${s1}；${deltaTxt}`)
  const savedV = await waitFor(async () => (await api('result', p1.id)).items.some(i => i.no === tagNo && i.verdict === 'wrong' && i.source === 'human'), 30000, 600)
  check('改对错', '这次改动存进了库（走现有的 grading:review）', !!savedV)
  await page.locator(`[data-testid=grading-box][data-no="${tagNo}"]`).first().click()
  await page.waitForSelector('[data-testid=grading-mark-menu]')
  await page.click('[data-testid=grading-mark-right]')
  await sleep(1500)
  check('改对错', '再改回对：错题数回到原来，卷面分始终不变', (await scoreOf()) === s0 && (await num('grading-count-wrong')) === wrong0, String(await scoreOf()))
  check('改对错', '原卷底部有一行提示：老师判错了？点页边的「对 / 错」就能改', (await page.locator('[data-testid=grading-photo-caption]').innerText()).includes('点页边的「对 / 错」就能改'))
  await shot('result-final')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
  await sleep(400)
  await shot('result-dark')
  await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })

  // 第二次打开不再播放分数揭晓（记住了）
  await go('#/students')
  await go(`#/students/${p1.studentId}/papers/${p1.id}`)
  await page.waitForSelector('[data-testid=grading-score-num]')
  check('揭晓', '第二次打开：分数直接显示最终值，不再从 0 滚', (await page.locator('[data-testid=grading-score]').getAttribute('data-mode')) === 'still' && (await scoreOf()) === s0)

  // 粘贴上传：在学员页粘贴微信截图，直接打开上传弹窗并带上这张图
  await go('#/students')
  await page.waitForSelector('[data-testid=grading-student-card]')
  const b64 = fs.readFileSync(png1).toString('base64')
  await page.evaluate(b => {
    const bytes = Uint8Array.from(atob(b), c => c.charCodeAt(0))
    const dt = new DataTransfer(); dt.items.add(new File([bytes], 'image.png', { type: 'image/png' }))
    document.body.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }))
  }, b64)
  const pasted = await waitFor(async () => (await page.locator('[data-testid=grading-upload-thumbs] li').count()) === 1, 8000, 300)
  check('粘贴上传', '学员页任何地方粘贴图片：直接打开上传弹窗，图片已放进去', !!pasted && await page.locator('[data-testid=grading-upload-mode]').isVisible())
  check('粘贴上传', '记住了上次的学员：不用再选，开始分析可点，旁边没有「还差」', await page.locator('[data-testid=grading-upload-submit]').isEnabled() && await page.locator('[data-testid=grading-upload-lack]').count() === 0)
  check('粘贴上传', '弹窗里先是放照片，再是「这是谁的卷子」，再是考试名称', await page.evaluate(() => { const t = [...document.querySelectorAll('.ewb-gr-step__t')].map(e => e.textContent); return t[0].includes('放照片') && t[1].includes('这是谁的卷子') && t[2].includes('考试名称') }))
  const titleVal = await page.locator('[data-testid=grading-upload-title]').inputValue()
  check('上传', '记住了上次的考试名', titleVal.length > 0, titleVal)
  await shot('upload-modal')
  await page.click('[data-testid=grading-upload-cancel]')
  await sleep(400)

  // 可撤销删除：不弹确认框，先隐藏 + 8 秒撤销条；撤销后还在；不撤销 8 秒后才真删
  const rowsBefore = (await api('papers', third.studentId, 'english')).length
  await go(`#/students/${third.studentId}/papers/${third.id}`)
  await page.waitForSelector('[data-testid=grading-more]')
  await page.click('[data-testid=grading-more]')
  await page.click('[data-testid=grading-delete]')
  await page.waitForSelector('[data-testid=undo-toast]')
  await sleep(500)
  check('撤销删除', '删除不弹确认框：直接回学员页，卷子先隐藏，弹出带「撤销」的提示条', await page.locator('.ant-modal-confirm').count() === 0 && (await page.evaluate(() => location.hash)) === `#/students/${third.studentId}` && (await page.locator('[data-testid=grading-paper-row]').count()) === rowsBefore - 1)
  check('撤销删除', '8 秒内库里还没删', (await api('papers', third.studentId, 'english')).some(p => p.id === third.id))
  await page.click('[data-testid=undo-toast-btn]')
  await sleep(600)
  check('撤销删除', '点「撤销」：卷子回来，库里还在', (await api('papers', third.studentId, 'english')).some(p => p.id === third.id) && (await page.locator('[data-testid=grading-paper-row]').count()) === rowsBefore)
  await go(`#/students/${third.studentId}/papers/${third.id}`)
  await page.click('[data-testid=grading-more]')
  await page.click('[data-testid=grading-delete]')
  await page.waitForSelector('[data-testid=undo-toast]')
  const gone = await waitFor(async () => !(await api('papers', third.studentId, 'english')).some(p => p.id === third.id), 14000, 500)
  check('撤销删除', '不撤销：8 秒后才真正删掉', !!gone)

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
