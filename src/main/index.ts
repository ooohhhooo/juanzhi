import { app, BrowserWindow, dialog, ipcMain, Menu, nativeTheme, protocol, session } from 'electron'
import os from 'node:os'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import fs from 'node:fs'
import { initDatabase, closeDatabase, configuredDir, defaultDir, setDataDir, takeUpgradeScan } from './db'
import { startSimilarScan } from './similar-runner'
import { refineAllOnce } from './parse/refine-run'
import { writeConfig } from './datadir'
import { registerProtocol } from './protocol'
import { registerPaperIpc } from './ipc/papers'
import { registerRecognitionIpc } from './ipc/recognition'
import { registerSettingsIpc } from './ipc/settings'
import { registerAiIpc } from './ipc/ai'
import { registerCostIpc } from './ipc/cost'
import { registerParseIpc } from './ipc/parse'
import { registerQuestionIpc } from './ipc/questions'
import { registerStatsIpc } from './ipc/stats'
import { registerReportIpc } from './ipc/report'
import { registerAnalysisReportIpc } from './ipc/analysis-report'
import { registerDataIpc } from './ipc/data'
import { installIpcGuards } from './restart'
import { registerTaxonomyIpc } from './ipc/taxonomy'
import { registerCliIpc } from './ipc/cli'
import { registerUpdateIpc } from './ipc/update'
import { startAutoCheck, sweepStaleStages, checkForUpdate } from './update/service'
import { destroyPdfRenderer } from './pipeline/pdf-renderer'
import { recoverInterruptedPapers } from './pipeline/queue'
import { getMainWindow, setMainWindow } from './window'
import { cancelCourseJobs } from './course/service'
import { APP_ID, PRODUCT_NAME, WINDOW_TITLE } from './brand'
import { buildMacMenuTemplate } from './menu-template'
import { chromeKind, hasOverlay } from './window-chrome'
import { cliArgvOf } from './cli/args'
import { initLogging } from './log'
import { installAiObservers } from './ai/observe'
import { registerDiagnosticsIpc } from './ipc/diagnostics'
import { registerConnectorsIpc } from './ipc/connectors'
import { closeAllMcp } from './connectors/mcp-client'
import { registerCourseIpc } from './ipc/course'
import { registerBookIndexIpc } from './ipc/bookindex'
import { syncPendingOutlines } from './bookindex/service'
import { registerDatasetsIpc } from './ipc/datasets'
import { registerAgentOutputsIpc } from './ipc/agent-outputs'
import { registerCardsIpc } from './ipc/cards'
import { setCardRoot } from './cards/templates'
import { registerAgentIpc } from './ipc/agent'
import { registerGradingIpc } from './ipc/grading'
import { recoverInterruptedGrading, flushPendingRemovals } from './grading/queue'
import { sweepPasteDirs } from './grading/paste-temp'
import { startCliMode } from './cli/run'
import { busyReason } from './busy'
import { agentBusy } from './agent/service'
import { getExporting } from './restart'
import { acquireRunLock, clearLockFile, inspectRunLock, keepTryingRunLock, processLooksLikeJuanzhi } from './cli/lock'

// 数据目录固定为 <appData>/english-exam-workbench，与启动方式、productName 无关。
// EWB_USER_DATA_DIR 仅供自动化测试隔离数据，正常使用不要设置。
const userDataDir = process.env.EWB_USER_DATA_DIR
  || path.join(app.getPath('appData'), 'english-exam-workbench')
app.setName('english-exam-workbench')
app.setPath('userData', userDataDir)
// Windows：任务栏分组标识要和安装器写进快捷方式里的 appId 一致，否则「固定到任务栏」后再启动会出现两个图标
if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
// 老师看到的名字用 PRODUCT_NAME（app.name 是内部名 english-exam-workbench，只用来固定数据目录）
if (process.platform === 'darwin') app.setAboutPanelOptions({ applicationName: PRODUCT_NAME, applicationVersion: app.getVersion() })

// 自动化测试用：只打印解析出的数据目录就退出，不初始化数据库、不占单实例锁
if (process.env.EWB_PRINT_USERDATA === '1') {
  process.stdout.write(`EWB_USERDATA=${app.getPath('userData')}\n`)
  app.exit(0)
}

// 运行日志：尽早开始（含命令行模式）；AI 调用结果同时喂给自适应降速
initLogging({ crashDialog: !cliArgvOf(process.argv, app.isPackaged) })
installAiObservers()

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'ewb',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true
    }
  }
])

const devServerUrl = process.env.ELECTRON_RENDERER_URL
const entryUrl = devServerUrl ?? pathToFileURL(path.join(__dirname, '../renderer/index.html')).href

/** 只有应用自己的入口页（忽略 hash/query）才允许被导航到；其余一律拦截，包括任意 file:// */
function isOwnEntry(target: string): boolean {
  try {
    const t = new URL(target)
    const e = new URL(entryUrl)
    if (t.origin !== e.origin) return false
    const norm = (u: URL) => (u.pathname === '/' ? '/index.html' : u.pathname)
    return devServerUrl ? norm(t) === norm(e) : t.pathname === e.pathname
  } catch {
    return false
  }
}

/**
 * 窗口外观三种：
 *  - mac：隐藏标题栏（交通灯放在左侧栏顶部）+ vibrancy 'sidebar' 毛玻璃，中间白画布由页面自己画成不透明；
 *  - win11：titleBarStyle 'hidden' + titleBarOverlay（窗口控制按钮叠在右上角，颜色跟随主题）+ Mica 材质（要 Windows 11 22H2）；
 *  - win11-solid：Windows 11 21H2，同样融合标题栏，但没有 Mica，用不透明纯色背景；
 *  - plain：Windows 10 及更早、Linux：系统标题栏，纯色底，不用透明材质（Win10 不支持 Mica）。
 * 页面通过 preload 里的 --ewb-chrome 参数知道是哪一种（html[data-chrome]），据此留出拖动区和让位。
 */
const TITLE_BAR_H = 40
function overlayFor(dark: boolean): { color: string; symbolColor: string; height: number } {
  return { color: '#00000000', symbolColor: dark ? '#ECEBF7' : '#1C1B2E', height: TITLE_BAR_H }
}

const plainBg = (dark: boolean): string => (dark ? '#141427' : '#ECECF1')

function createWindow(): void {
  const kind = chromeKind(process.platform, os.release())
  const dark = nativeTheme.shouldUseDarkColors
  const chromeOpts: Electron.BrowserWindowConstructorOptions =
    kind === 'mac' ? { titleBarStyle: 'hiddenInset', trafficLightPosition: { x: 20, y: 18 }, vibrancy: 'sidebar', visualEffectState: 'followWindow', backgroundColor: '#00000000' }
    : kind === 'win11' ? { titleBarStyle: 'hidden', titleBarOverlay: overlayFor(dark), backgroundMaterial: 'mica', backgroundColor: '#00000000' }
    : kind === 'win11-solid' ? { titleBarStyle: 'hidden', titleBarOverlay: overlayFor(dark), backgroundColor: plainBg(dark) }
    : { backgroundColor: plainBg(dark) }
  const win = new BrowserWindow({
    width: 1200,
    height: 800,
    minWidth: 900,
    minHeight: 600,
    title: WINDOW_TITLE,
    ...chromeOpts,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
      additionalArguments: [`--ewb-chrome=${kind}`]
    }
  })
  // 页面里选了浅色 / 深色 / 跟随系统：毛玻璃材质和 Windows 控制按钮颜色要一起换（ipcMain.on，不走 handle，不进 IPC 分类表）
  const applyTheme = (): void => {
    if (win.isDestroyed()) return
    const d = nativeTheme.shouldUseDarkColors
    try {
      if (hasOverlay(kind)) win.setTitleBarOverlay(overlayFor(d))
      if (kind === 'win11-solid' || kind === 'plain') win.setBackgroundColor(plainBg(d))
    } catch { /* 窗口刚关闭 */ }
  }
  let themePref: 'light' | 'dark' | 'system' = nativeTheme.themeSource
  const onThemeMsg = (_e: unknown, pref: unknown): void => {
    if (pref !== 'light' && pref !== 'dark' && pref !== 'system') return
    themePref = pref
    nativeTheme.themeSource = pref
    applyTheme()
  }
  // 跟随系统时，系统在深浅色之间切换，标题栏按钮颜色（和纯色背景）要跟着换
  const onNativeUpdated = (): void => { if (themePref === 'system') applyTheme() }
  ipcMain.on('window:theme', onThemeMsg)
  nativeTheme.on('updated', onNativeUpdated)
  setMainWindow(win)

  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', (event, url) => {
    if (!isOwnEntry(url)) event.preventDefault()
  })

  if (devServerUrl) {
    win.loadURL(devServerUrl)
  } else {
    win.loadFile(path.join(__dirname, '../renderer/index.html'))
  }

  win.on('closed', () => {
    ipcMain.removeListener('window:theme', onThemeMsg)
    nativeTheme.removeListener('updated', onNativeUpdated)
    setMainWindow(null)
    // 隐藏的 PDF 渲染窗口会让 Windows/Linux 的 window-all-closed 永远不触发，主窗口关闭时必须一起销毁
    destroyPdfRenderer()
    cancelCourseJobs()   // 后台整理的课程大纲任务只放内存，窗口关了就取消清空
  })
}

// 命令行模式（`<程序> cli <命令>`）：不创建窗口、不占 Electron 单实例锁（以免打扰正在运行的窗口），见 cli/run.ts
const cliArgs = cliArgvOf(process.argv, app.isPackaged)
let releaseRunLock: (() => void) | null = null

/**
 * 命令行（用户在终端里按了 Enter）请窗口体面地退出，好让命令行接手数据。只有完全空闲才答应：
 * 有试卷在提取 / 解析、AI 分析 / 报告 / 课程任务、助手对话在跑、正在导出数据包、数据库还没准备好，一律回 busy，什么都不做。
 * 答应后走 app.quit()（和用户按 Cmd+Q 一样：before-quit 里关数据库、释放运行锁），不强杀。
 */
function handleLockRequest(cmd: string): { result: string } {
  if (cmd !== 'quit') return { result: 'unsupported' }
  let busy = true
  try { busy = !!busyReason() || agentBusy() || getExporting() } catch { busy = true }   // 查不出来（比如数据库还没打开）就当作忙
  if (busy) return { result: 'busy' }
  setTimeout(() => app.quit(), 80)   // 先让回复发出去
  return { result: 'quitting' }
}

if (process.env.EWB_GRADE_LAB && !app.isPackaged) {
  // 批改卷识别实验台（只在开发时用，见 grading/lab.ts）：不开窗口、不抢单实例锁，跑完就退出
  app.whenReady().then(async () => {
    try {
      await initDatabase()
      const { runGradeLab } = await import('./grading/lab')
      await runGradeLab(process.env.EWB_GRADE_LAB!)
    } catch (e) { process.stderr.write(`[lab] ${(e as Error).message}\n`) }
    app.exit(0)
  })
} else if (cliArgs) {
  startCliMode(cliArgs)
} else if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = getMainWindow()
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })

  app.whenReady().then(async () => {
    // 运行锁：命令行正在使用数据时，窗口不能同时打开（两边同时写同一份数据会损坏）。锁是「持有者活着才持有」，不会有陈旧锁挡住窗口
    // 锁子系统本身出故障（目录只读、抢锁超时……）不能让窗口打不开：写日志后照常打开
    try {
      const userDataDir = app.getPath('userData')
      let lock = await acquireRunLock(userDataDir, 'gui', process.pid, { onRequest: handleLockRequest })
      if (!lock.ok) {
        const h = lock.holder
        const who = h?.pid ? `进程 ${h.pid}${h.startedAt ? `，开始于 ${h.startedAt}` : ''}` : '进程未知'
        const msg = !h ? '卷知（窗口或命令行）正在使用数据，请等它结束后再打开窗口' : h.mode === 'cli' ? '卷知命令行正在使用数据，请等它结束后再打开窗口' : '卷知已经在运行（锁被另一个窗口进程持有）'
        if (process.env.EWB_NO_DIALOG === '1') { process.stderr.write(`[卷知] ${msg}（${who}）\n`); app.exit(3); return }
        const canKill = !!h?.pid && h.mode === 'cli'
        // 「仍要打开」只在持有者未知（判断不了是谁）时给；持有者明确是活着的命令行时只有「好」和更安全的「结束命令行任务并打开」
        const labels = canKill ? ['好', '结束命令行任务并打开'] : !h ? ['好', '仍要打开（有风险）'] : ['好']
        const pick = labels[dialog.showMessageBoxSync({
          type: 'warning', title: PRODUCT_NAME, message: msg,
          detail: `${who}。命令行任务（比如导入试卷、生成报告）做完后会自动释放，稍等片刻再打开卷知即可。\n\n`
            + (canKill ? `如果它卡住了（比如在等钥匙串授权），可以点「结束命令行任务并打开」，或在任务管理器 / 活动监视器里结束进程${h?.pid ? ` ${h.pid}` : ''}。\n\n` : '')
            + (!h ? '无法确认是谁在使用数据。如果你确定现在没有命令行在运行，可以点「仍要打开」。风险：要是命令行其实还在运行，它正在做的导入或解析会被打断，相关试卷会被标成失败，需要重新导入；窗口打开期间，命令行在它结束之前不会被挡住，卷知会在它结束后自动恢复保护。' : ''),
          buttons: labels, defaultId: 0, cancelId: 0
        })]
        if (pick === '仍要打开（有风险）') {
          // 用户确认没有命令行在运行：清掉可能陈旧的锁文件再抢一次；还是抢不到（持有者真的活着）就不带锁打开，命令行互斥暂时不可用
          clearLockFile(userDataDir)
          lock = await acquireRunLock(userDataDir, 'gui')
          if (!lock.ok) {
            console.warn('[lock] 用户选择「仍要打开」：运行锁仍被占用，窗口先不带锁打开，并在后台继续尝试拿锁（拿到之后命令行才会被挡住）')
            keepTryingRunLock(userDataDir, 'gui', rel => { releaseRunLock = rel })
          } else releaseRunLock = lock.release
        } else if (pick === '结束命令行任务并打开' && canKill) {
          // 弹框期间那个进程可能已经结束、pid 被别的程序复用：杀之前重新确认持有者还是同一个（pid + 启动时间一致），并且进程名确实是卷知
          const now = await inspectRunLock(userDataDir)
          const same = !!now && now.pid === h!.pid && now.startedAt === h!.startedAt
          if (!now) { /* 命令行已经结束：下面直接再抢一次锁 */ }
          else if (!same || !processLooksLikeJuanzhi(h!.pid)) {
            dialog.showMessageBoxSync({ type: 'info', title: PRODUCT_NAME, message: '没有结束任何进程', detail: `持有者已经变了，或者进程 ${h!.pid} 看起来不是卷知的命令行。为了不误伤别的程序，卷知没有结束它。请稍后再试，或手动处理。`, buttons: ['好'] })
            app.exit(3); return
          } else {
            for (const sig of ['SIGTERM', 'SIGKILL'] as const) {
              try { process.kill(h!.pid, sig) } catch { /* 已经结束了 */ }
              for (let i = 0; i < 25; i++) { await new Promise(r => setTimeout(r, 200)); lock = await acquireRunLock(userDataDir, 'gui', process.pid, { onRequest: handleLockRequest }); if (lock.ok) break }
              if (lock.ok) break
            }
          }
          if (!lock.ok) lock = await acquireRunLock(userDataDir, 'gui')
        }
        if (!lock.ok && pick !== '仍要打开（有风险）') { app.exit(3); return }
      }
      if (lock.ok) releaseRunLock = lock.release
    } catch (e) {
      console.warn(`[lock] 运行锁出错，照常打开窗口，并在后台继续尝试拿锁（拿到之前命令行互斥不可用）：${(e as Error).message}`)
      keepTryingRunLock(app.getPath('userData'), 'gui', rel => { releaseRunLock = rel })
    }
    // macOS：中文应用菜单（关于 / 隐藏 / 退出 都用产品名）；Windows / Linux 沿用默认菜单
    if (process.platform === 'darwin') {
      // 「检查更新…」：跳到「设置 → 关于」并立刻检查一次（结果显示在那里的「软件更新」一行）
      const tpl = buildMacMenuTemplate({ dev: !app.isPackaged }) as Electron.MenuItemConstructorOptions[]
      const item = tpl[0].submenu && (tpl[0].submenu as Electron.MenuItemConstructorOptions[]).find(i => i.id === 'check-update')
      if (item) item.click = () => {
        const win = getMainWindow()
        if (win) { if (win.isMinimized()) win.restore(); win.focus(); win.webContents.send('menu:navigate', '/settings?focus=about') }
        checkForUpdate({ silent: false }).catch(e => console.warn(`[update] 菜单检查更新失败：${(e as Error).message}`))
      }
      Menu.setApplicationMenu(Menu.buildFromTemplate(tpl))
    }
    registerProtocol()

    // 指定的数据目录不可用（比如放在移动硬盘上、没插）：不能悄悄用默认位置建一个空库——让老师选
    const custom = configuredDir()
    if (custom && !fs.existsSync(path.join(custom, 'db.sqlite'))) {
      for (;;) {
        const r = dialog.showMessageBoxSync({
          type: 'warning', title: '找不到数据目录', buttons: ['重试', '改用默认位置', '退出'], defaultId: 0, cancelId: 2,
          message: '找不到之前设置的数据目录',
          detail: `${custom}\n\n如果它在移动硬盘或网络位置上，请先连接好再点「重试」。\n选「改用默认位置」会改用应用自己的默认目录（${defaultDir()}）——那里可能是一个空的库；原来目录里的数据不会被删除。`
        })
        if (r === 2) { app.quit(); return }
        if (r === 1) { writeConfig(app.getPath('userData'), {}); setDataDir(defaultDir()); break }
        if (fs.existsSync(path.join(custom, 'db.sqlite'))) break
      }
    }

    try {
      await initDatabase()
    } catch (err) {
      dialog.showErrorBox(
        '数据库初始化失败',
        `无法启动应用：${(err as Error).message}\n\n请检查磁盘空间和数据目录权限。`
      )
      app.quit()
      return
    }

    recoverInterruptedPapers()
    recoverInterruptedGrading()
    sweepPasteDirs()   // 清掉上次遗留的粘贴截图临时目录（超过 1 小时的）

    session.defaultSession.setPermissionRequestHandler((_wc, _perm, callback) => callback(false))
    session.defaultSession.setPermissionCheckHandler(() => false)

    installIpcGuards()   // 必须在注册任何 IPC 之前：写入类请求在「需要重启」/「导出中」时由主进程直接拒绝
    registerPaperIpc()
    registerRecognitionIpc()
    registerSettingsIpc()
    registerAiIpc()
    registerCostIpc()
    registerParseIpc()
    registerQuestionIpc()
    registerStatsIpc()
    registerReportIpc()
    registerAnalysisReportIpc()
    registerDataIpc()
    registerTaxonomyIpc()
    registerCliIpc()
    registerUpdateIpc()
    registerDiagnosticsIpc()
    registerCourseIpc()
    registerBookIndexIpc()
    registerDatasetsIpc()
    registerConnectorsIpc()
    registerAgentOutputsIpc()
    setCardRoot(path.join(app.getAppPath(), 'resources', 'card-templates'))
    registerCardsIpc()
    registerAgentIpc()
    registerGradingIpc()
    createWindow()
    sweepStaleStages()
    // 升级前上传、已经建好书库的教材：课次换成书库切出的单元（只做需要的，失败只写日志）
    setTimeout(() => syncPendingOutlines(), 1500)
    startAutoCheck()   // 启动时静默查一次（间隔至少 1 小时），开着时每 4 小时再查；命令行模式不走这里，测试（自定义数据目录）默认不查
    // 升级后给库里已有的卷子补扫一遍重复卷：后台分片跑，不挡窗口（失败只写日志）
    if (takeUpgradeScan()) startSimilarScan().then(r => console.log(`[db] 升级后扫描重复试卷：检查 ${r.checked} 份，疑似重复 ${r.suspects} 份`), e => console.warn(`[db] 升级后扫描重复试卷失败: ${(e as Error).message}`))

    // 旧数据里的题目截图框用页面墨迹修一遍（只做一次，后台分片，失败只写日志）
    refineAllOnce().then(n => { if (n) console.log(`[crop] 已修正 ${n} 道题的截图框`) }, e => console.warn(`[crop] 修正截图框失败: ${(e as Error).message}`))

    app.on('activate', () => {
      if (!getMainWindow()) createWindow()
    })
  })

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') app.quit()
  })

  app.on('before-quit', () => {
    try { flushPendingRemovals() } catch { /* 退出前尽力而为 */ }   // 还在「可撤销」几秒里的删除，退出前立刻做完
    closeAllMcp()
    destroyPdfRenderer()
    closeDatabase()
    releaseRunLock?.()
  })
  process.on('exit', () => releaseRunLock?.())
}
