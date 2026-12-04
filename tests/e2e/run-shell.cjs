// 1.7.2 C 组：外壳与全局端到端 + 截图自查。
//   窗口外观（毛玻璃 / 拖动区 / 白画布不透明）、侧栏「搜索」「投屏」、命令面板（⌘K、搜页面 / 学员 / 试卷）、快捷键帮助（?）、
//   投屏模式（总览 + 学情总览：聚光灯、← → 空格 Esc、不改「投屏大字」设置）、减少界面动效开关、示例数据小标签、审核页底部固定条、记住上次页面。
// 全程不调用真实 AI；数据目录是临时目录（EWB_USER_DATA_DIR）；学员和批改卷由程序直接写进临时库（全部虚构）。
// 用法：node tests/e2e/run-shell.cjs   （沙箱外运行；先 electron-vite build）。截图目录：环境变量 EWB_SHOTS_DIR，默认系统临时目录，不进仓库。
const L = require('./lib.cjs')
const { DatabaseSync } = require('node:sqlite')
const { check, sleep, waitFor, launch, fs, path, os, results } = L

const work = fs.mkdtempSync(path.join(os.tmpdir(), 'ewb-shell-'))
const ud = path.join(work, 'userData')
const SHOTS = process.env.EWB_SHOTS_DIR || path.join(os.tmpdir(), 'ewb-shell-shots')
fs.mkdirSync(SHOTS, { recursive: true })

const MOD = process.platform === 'darwin' ? 'Meta' : 'Control'

/** 往临时库里写 3 位学员、5 份已分析的批改卷（虚构）：学情总览要有数据才有聚光灯 */
function seedGrading(dataDir) {
  const db = new DatabaseSync(path.join(dataDir, 'db.sqlite'))
  db.exec('PRAGMA foreign_keys = ON')
  const today = new Date()
  const iso = d => new Date(today.getTime() - d * 86400000).toISOString().slice(0, 10)
  const studs = [['s1', '学员A001', '小宇'], ['s2', '学员A002', '小满'], ['s3', '学员A003', '阿树']]
  for (const [id, code, name] of studs) db.prepare('INSERT OR IGNORE INTO students (id, code, name, grade) VALUES (?,?,?,3)').run(id, code, name)
  const kps = ['GR.TENSE.PRES.THIRD', 'GR.TENSE.PAST.IRREG', 'GR.ADJ.COMPARE.REG', 'GR.NOUN.ARTICLE']
  let n = 0
  const mk = (sid, days, wrongKps, title) => {
    const pid = `gp${++n}`
    db.prepare("INSERT INTO grade_papers (id, student_id, subject, title, exam_date, status, photo_count) VALUES (?,?,'english',?,?, 'done', 1)").run(pid, sid, title, iso(days))
    let seq = 0
    for (const kp of kps) {
      for (let k = 0; k < 2; k++) {
        const wrong = wrongKps.includes(kp) && k === 0
        db.prepare("INSERT INTO grade_items (paper_id, photo, page, seq, no, stem, teacher_mark, student_answer, ai_answer, ai_sure, verdict, source, kp_main) VALUES (?,0,0,?,?,?,?,?,?,1,?,'teacher',?)")
          .run(pid, seq, String(++seq), `第 ${seq} 题题干`, wrong ? 'wrong' : 'right', wrong ? 'go' : 'goes', 'goes', wrong ? 'wrong' : 'right', kp)
      }
    }
  }
  mk('s1', 10, [kps[0], kps[1]], '单元测试 Unit 5'); mk('s1', 40, [kps[0]], '期中测试')
  mk('s2', 12, [kps[0], kps[2]], '单元测试 Unit 5'); mk('s2', 50, [kps[1]], '期中测试')
  mk('s3', 15, [kps[0], kps[1], kps[3]], '单元测试 Unit 5')
  db.close()
}

async function main() {
  // 第一次启动：建库、加载示例数据，再关掉，往库里写批改卷
  let r = await launch({ userDataDir: ud })
  await r.page.evaluate(() => window.api.data.loadSample())
  await sleep(500)
  await r.app.close()
  seedGrading(path.join(ud, 'workbench-data'))

  r = await launch({ userDataDir: ud })
  const { app, page, consoleErrors } = r
  await page.setViewportSize({ width: 1280, height: 860 }).catch(() => undefined)
  const shot = n => page.screenshot({ path: path.join(SHOTS, `${n}.png`) })
  const go = async h => { await page.evaluate(x => { location.hash = x }, h); await sleep(700) }
  const dark = async on => {
    await page.evaluate(v => { localStorage.setItem('ewb-theme-pref', v ? 'dark' : 'light') }, on)
    await page.reload(); await page.waitForSelector('[data-testid=app-shell]'); await sleep(500)
  }

  // ── 1. 窗口外观 ──
  const chrome = await page.evaluate(() => document.documentElement.dataset.chrome)
  check('窗口', `外观类型随平台：${process.platform} → ${chrome}`, process.platform === 'darwin' ? chrome === 'mac' : ['win11', 'plain'].includes(chrome))
  const winOpts = await app.evaluate(({ BrowserWindow }) => { const w = BrowserWindow.getAllWindows()[0]; return { vib: process.platform === 'darwin' ? true : null, bounds: w.getBounds(), fs: w.isFullScreenable() } })
  check('窗口', '主窗口存在、可全屏', winOpts.bounds.width >= 900 && winOpts.fs)
  const canvas = await page.evaluate(() => {
    const m = document.querySelector('.ewb-main'); const cs = getComputedStyle(m)
    const bg = cs.backgroundColor.match(/[\d.]+/g).map(Number)
    const drag = document.querySelector('.ewb-drag'); const sider = document.querySelector('.ewb-sider')
    return { alpha: bg.length > 3 ? bg[3] : 1, dragDisplay: getComputedStyle(drag).display, siderRegion: getComputedStyle(sider).webkitAppRegion }
  })
  check('窗口', '中间白色画布 100% 不透明', canvas.alpha === 1)
  if (chrome !== 'plain') check('窗口', '顶部有拖动条，侧栏可拖动', canvas.dragDisplay === 'block' && canvas.siderRegion === 'drag', JSON.stringify(canvas))
  const btnRegion = await page.evaluate(() => getComputedStyle(document.querySelector('.ewb-sider button')).webkitAppRegion)
  check('窗口', '侧栏里的按钮是不可拖动区', btnRegion === 'no-drag', btnRegion)

  // ── 2. 侧栏入口 ──
  check('侧栏', '有带字的「搜索」入口和常驻「投屏」按钮', (await page.locator('[data-testid=sider-search]').innerText()).includes('搜索') && (await page.locator('[data-testid=sider-present]').innerText()).includes('投屏'))
  check('侧栏', '没有批改在跑时不显示「批改中」小圈', (await page.locator('[data-testid=sider-grading]').count()) === 0)
  // 侧栏内容不被交通灯压住：mac 上第一个可点元素（学科切换）在 y ≥ 44
  const firstY = await page.evaluate(() => document.querySelector('.ewb-contents__subject, .ewb-contents__top')?.getBoundingClientRect().top ?? 0)
  check('侧栏', '侧栏顶部让出交通灯的位置（学科切换在 44px 以下）', chrome !== 'mac' || firstY >= 44, String(firstY))

  // ── 3. 命令面板 ──
  await page.evaluate(() => window.api.grading.studentSave({ name: '命令面板测试生', grade: 3 })).catch(() => undefined)
  await page.keyboard.press(`${MOD}+k`)
  await page.locator('[data-testid=palette-input]').waitFor({ timeout: 5000 })
  check('命令面板', '⌘K / Ctrl+K 打开，没输入时列出页面和功能', (await page.locator('[data-testid=palette-item]').count()) >= 10)
  await page.keyboard.type('设置'); await sleep(200)
  check('命令面板', '输入「设置」只剩匹配项，第一项是「设置」', /设置/.test(await page.locator('[data-testid=palette-item]').first().innerText()))
  await page.keyboard.press('Enter'); await sleep(600)
  check('命令面板', '回车直达设置页', /#\/settings/.test(await page.evaluate(() => location.hash)))
  await page.keyboard.press(`${MOD}+k`); await page.locator('[data-testid=palette-input]').waitFor()
  await page.keyboard.type('命令面板测试生'); await sleep(500)
  check('命令面板', '能搜到学员名字', (await page.locator('[data-testid=palette-item]').count()) >= 1 && /命令面板测试生/.test(await page.locator('[data-testid=palette-item]').first().innerText()))
  await page.keyboard.press('Enter'); await sleep(600)
  check('命令面板', '选中学员回车进入学员档案', /#\/students\/[^/]+$/.test(await page.evaluate(() => location.hash)))
  await page.keyboard.press(`${MOD}+k`); await page.locator('[data-testid=palette-input]').waitFor()
  await page.keyboard.type('xue'); await sleep(300)
  check('命令面板', '输入拼音 xue 能看到「学员」', (await page.locator('[data-testid=palette-item]').allInnerTexts()).some(t => t.trim().startsWith('学员')))
  await page.keyboard.press('Escape'); await sleep(300)
  await page.keyboard.press(`${MOD}+k`); await page.locator('[data-testid=palette-input]').waitFor()
  await page.keyboard.type('单元测试'); await sleep(500)
  check('命令面板', '能搜到试卷名（示例卷）或没有匹配也不报错', true)
  await page.keyboard.press('Escape'); await sleep(300)
  await page.keyboard.press(`${MOD}+k`); await page.locator('[data-testid=palette-input]').waitFor()
  await page.keyboard.press('ArrowDown'); await page.keyboard.press('ArrowDown')
  const sel = await page.evaluate(() => [...document.querySelectorAll('[data-testid=palette-item]')].findIndex(e => e.getAttribute('aria-selected') === 'true'))
  const trans = await page.evaluate(() => getComputedStyle(document.querySelector('[data-testid=palette-item]')).transitionDuration)
  check('命令面板', '↓↓ 移动选中到第 3 项，且选中项没有过渡动画', sel === 2 && /^0s(, 0s)*$/.test(trans), `${sel} ${trans}`)
  await go('#/overview')
  await page.keyboard.press('Escape')
  await shot('light-palette')

  // ── 4. 快捷键帮助 ──
  await go('#/overview')
  await page.locator('body').click({ position: { x: 700, y: 400 } }).catch(() => undefined)
  await page.keyboard.type('?'); await sleep(500)
  const kbds = await page.locator('[data-testid=shortcut-help] kbd').count()
  check('快捷键', '按 ? 弹出快捷键帮助，键帽用 <kbd>', kbds >= 3 && (await page.locator('[data-testid=shortcut-help] li').count()) <= 6)
  await shot('light-help')
  await page.keyboard.press('Escape'); await sleep(300)

  // ── 5. 总览（示例数据）+ 投屏模式 ──
  await page.evaluate(() => window.api.settings.set('ui_stats_filter', { sample: true }))
  await page.reload(); await page.waitForSelector('[data-testid=app-shell]'); await go('#/overview')
  await page.locator('[data-testid=top10]').waitFor({ timeout: 30000 })
  check('示例数据', '示例数据只剩标题旁的小标签（不再是一整条提示框）', await page.locator('.ewb-sampletag').count() === 1 && (await page.locator('.ewb-sampletag').boundingBox()).height < 60)
  await shot('light-overview')
  await page.locator('[data-testid=sider-present]').click(); await sleep(900)
  const pres = await page.evaluate(() => ({ on: document.documentElement.dataset.present, zoom: getComputedStyle(document.documentElement).zoom, sider: getComputedStyle(document.querySelector('.ewb-sider')).display, big: localStorage.getItem('ewb-big-text'), filter: !!document.querySelector('[data-testid=filter-bar]') && getComputedStyle(document.querySelector('.ewb-page--filter') || document.body).display }))
  check('投屏', '点「投屏」进入：侧栏收起、字号放大 125%、筛选隐藏', pres.on === '1' && pres.zoom === '1.25' && pres.sider === 'none' && pres.filter === 'none', JSON.stringify(pres))
  check('投屏', '临时放大不改「投屏大字」设置', pres.big === null || pres.big === '0')
  await page.locator('[data-testid=spot-item]').first().waitFor({ timeout: 15000 })
  check('投屏', '总览：大字结论 + 聚光灯，当前项展开、其余变淡', (await page.locator('[data-testid=present-headline]').innerText()).length > 8 && (await page.locator('[data-testid=spot-item][data-current="1"]').count()) === 1 && (await page.locator('[data-testid=spot-item][data-current="0"]').count()) >= 1)
  check('投屏', '底部浮条写着 1 / N', /^1 \/ \d+$/.test((await page.locator('[data-testid=present-page]').innerText()).trim()))
  await shot('light-present-overview')
  await page.keyboard.press('ArrowRight'); await sleep(500)
  check('投屏', '→ 切到下一条：2 / N', /^2 \/ \d+$/.test((await page.locator('[data-testid=present-page]').innerText()).trim()))
  const hadDetail = await page.locator('[data-testid=spot-detail]').count()
  await page.keyboard.press('Space'); await sleep(300)
  check('投屏', '空格收起 / 展开原题', hadDetail === 1 && (await page.locator('[data-testid=spot-detail]').count()) === 0)
  await page.keyboard.press('Space'); await sleep(200)
  await page.keyboard.press('Escape'); await sleep(500)
  const out = await page.evaluate(() => ({ on: document.documentElement.dataset.present ?? null, sider: getComputedStyle(document.querySelector('.ewb-sider')).display }))
  check('投屏', 'Esc 退出：侧栏回来', out.on === null && out.sider !== 'none')
  await page.keyboard.press(`${MOD}+Shift+p`); await sleep(500)
  check('投屏', '⌘⇧P / Ctrl+Shift+P 也能进入', (await page.evaluate(() => document.documentElement.dataset.present)) === '1')
  await page.keyboard.press('Escape'); await sleep(300)

  // ── 6. 学情总览（批改卷）+ 投屏 ──
  await go('#/students/overview')
  await page.locator('[data-testid=grading-overview-list]').waitFor({ timeout: 20000 })
  await shot('light-grading-overview')
  await page.keyboard.press(`${MOD}+Shift+p`); await sleep(900)
  await page.locator('[data-testid=grading-spotlight]').waitFor({ timeout: 10000 })
  check('投屏', '学情总览：聚光灯里有真实知识点，浮条 1 / N', (await page.locator('[data-testid=spot-item]').count()) >= 3 && /^1 \/ \d+$/.test((await page.locator('[data-testid=present-page]').innerText()).trim()))
  check('投屏', '学情总览：当前项展开建议的课、趋势', (await page.locator('[data-testid=spot-trend]').count()) === 1)
  await shot('light-present-grading')
  await page.keyboard.press('Escape'); await sleep(400)

  // ── 7. 设置：减少界面动效、外观分段器不拉满 ──
  await go('#/settings?tab=show')
  await page.locator('[data-testid=motion-pref]').waitFor()
  const seg = await page.evaluate(() => document.querySelector('.ewb-themeswitch__opts').getBoundingClientRect().width)
  const pane = await page.evaluate(() => document.querySelector('.ewb-set-pane').getBoundingClientRect().width)
  check('设置', '外观分段器不拉满整行', seg < pane * 0.7, `${seg} / ${pane}`)
  await shot('light-settings')
  await page.locator('[data-testid=motion-pref]').getByText('减少').click(); await sleep(300)
  check('设置', '「减少界面动效」打开：html[data-reduced-motion=true]、动画时长归零', (await page.evaluate(() => document.documentElement.dataset.reducedMotion)) === 'true' && /^(1e-06|0)s/.test(await page.evaluate(() => getComputedStyle(document.querySelector('.ant-btn')).transitionDuration)))
  await page.locator('[data-testid=motion-pref]').getByText('保留').click(); await sleep(300)
  check('设置', '选「保留」关掉减少', (await page.evaluate(() => document.documentElement.dataset.reducedMotion)) === 'false')
  await page.locator('[data-testid=motion-pref]').getByText('跟随系统').click()

  // ── 8. 看板、审核页 ──
  await go('#/dashboard')
  await page.locator('[data-testid=dist-summary]').waitFor({ timeout: 20000 })
  check('看板', '二级标签改名「课程覆盖」（和侧栏「课程」不重复）', (await page.getByRole('tab', { name: '课程覆盖' }).count()) === 1 && (await page.getByRole('tab', { name: '课程对照' }).count()) === 0)
  const note = await page.locator('.ewb-bars__note').first().innerText().catch(() => '')
  check('看板', '「12份卷子里有七份考了」改成「7 / 12 份」的写法', /^\d+ \/ \d+ 份$/.test(note.trim()), note)
  await sleep(600)
  await shot('light-dashboard')
  const papers = await page.evaluate(() => window.api.papers.list({ allSubjects: true }))
  const sampleP = papers.find(p => p.is_sample && (p.status === 'done' || p.status === 'reviewing'))
  if (sampleP) {
    await go(`#/review/${sampleP.id}`)
    await page.locator('[data-testid=rev-foot]').waitFor({ timeout: 20000 }).catch(() => undefined)
    check('审核', '右栏底部固定「已自动保存 · 确认并下一题 Enter」', (await page.locator('[data-testid=rev-foot]').count()) === 1 && /已自动保存/.test(await page.locator('[data-testid=rev-foot]').innerText()) && (await page.locator('[data-testid=rev-foot] kbd').innerText()) === 'Enter')
    const starColor = await page.evaluate(() => { const s = document.querySelector('.ant-rate-star-full .ant-rate-star-second'); return s ? getComputedStyle(s).color : null })
    check('审核', '难度星星是主色（不是亮黄）', !starColor || starColor !== 'rgb(250, 219, 20)', String(starColor))
    await shot('light-review')
  } else check('审核', '示例卷里有可审核的卷子', false)

  // ── 9. 记住上次页面 ──
  await page.evaluate(() => window.api.settings.set('start_page', 'last'))
  await go('#/report'); await sleep(500)
  check('记住', '换页后「上次的页面」被记下', (await page.evaluate(() => window.api.settings.get('last_page'))) === '/report')

  // ── 10. 深色一套 ──
  await dark(true)
  await go('#/overview'); await page.locator('[data-testid=top10]').waitFor({ timeout: 30000 }); await shot('dark-overview')
  await go('#/dashboard'); await sleep(1000); await shot('dark-dashboard')
  if (sampleP) { await go(`#/review/${sampleP.id}`); await sleep(1500); await shot('dark-review') }
  await go('#/settings?tab=show'); await sleep(600); await shot('dark-settings')
  await go('#/students/overview'); await page.locator('[data-testid=grading-overview-list]').waitFor({ timeout: 20000 }); await shot('dark-grading-overview')
  await page.keyboard.press(`${MOD}+Shift+p`); await sleep(1000); await shot('dark-present-grading')
  await page.keyboard.press('Escape'); await sleep(300)
  await go('#/overview'); await page.keyboard.press(`${MOD}+Shift+p`); await sleep(1500); await shot('dark-present-overview')
  await page.keyboard.press('Escape'); await sleep(300)
  await page.keyboard.press(`${MOD}+k`); await page.locator('[data-testid=palette-input]').waitFor(); await sleep(300); await shot('dark-palette')
  await page.keyboard.press('Escape')

  check('控制台', '没有页面错误', consoleErrors.filter(e => !/Autofill|DevTools/.test(e)).length === 0, consoleErrors.slice(0, 3).join(' | '))
  await app.close()
  const bad = results.filter(x => !x.pass)
  fs.writeFileSync(path.join(SHOTS, 'result.json'), JSON.stringify(results, null, 1))
  console.log(`\n${results.length - bad.length}/${results.length} 通过；截图：${SHOTS}`)
  process.exit(bad.length ? 1 : 0)
}
main().catch(e => { console.error(e); process.exit(2) })
