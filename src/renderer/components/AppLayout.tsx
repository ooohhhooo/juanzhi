import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Download, Presentation, RotateCw, Search, Upload } from 'lucide-react'
import { Outlet, useNavigate, useLocation } from 'react-router-dom'
import { useQuery } from '@tanstack/react-query'
import FilterBar from '../stats/StatsFilter'
import { useImportFlow } from '../hooks/useImportFlow'
import { Btn, Contents, NAV_FOOTER, NAV_ITEMS, useTheme } from '../design'
import { Tooltip, Segmented } from 'antd'
import { navKeyForPath, tabGroupForPath } from '../design/navGroups'
import { updateNavView } from '../design/updateNav'
import { useUpdateState } from '../hooks/useUpdate'
import { asSubject } from '../../shared/subject'
import { useSubject } from '../subject/SubjectContext'
import SubjectSwitch from './SubjectSwitch'
import CommandPalette from './CommandPalette'
import ShortcutHelp, { MOD } from './ShortcutHelp'
import { PresentBar, PresentProvider, usePresent } from './present/PresentContext'
import { useGradingActivity } from './useGradingActivityShim'   // 合并时换成 '../pages/grading/useGrading' 的 useGradingActivity

/** React 19.3 的 <ViewTransition>（页面切换淡入）。当前类型包只在 experimental 里有，运行时没有就跳过 */
const ViewTransition = (React as unknown as { ViewTransition?: React.ComponentType<{ children: React.ReactNode; default?: string; enter?: string; exit?: string }> }).ViewTransition

/** 记住「上次的页面」时只记这些主页面（详情页、批改结果页的 id 可能已经不存在） */
const REMEMBER_PAGES = new Set(['/', '/overview', '/dashboard', '/students', '/students/overview', '/report', '/courses', '/courses/research', '/datasets', '/assistant', '/review', '/queue'])

/**
 * 应用外框（设计系统第二版）：浅灰底 + 窄图标侧栏（84px，图标 + 两字标签）+ 浮起的白色大画布。
 * 侧栏 6 项 + 设置；试卷 / 分析 / 课程三项里的各页用顶部标签切换（路由地址不变）。
 * 测试钩子：.ewb-sider；标签上的数字 data-testid=badge-queue / badge-review（只含数字）；侧栏试卷角标 badge-papers。
 * 侧栏恒为窄栏，不需要像旧版那样在审核页自动收起：原卷页面直接占满画布宽度。
 */
export default function AppLayout() {
  return <PresentProvider><Shell /></PresentProvider>
}

function Shell() {
  const navigate = useNavigate()
  const present = usePresent()
  const { setPref, pref } = useTheme()
  const grading = useGradingActivity()
  const [paletteOpen, setPaletteOpen] = useState(false)
  const [helpOpen, setHelpOpen] = useState(false)
  const location = useLocation()
  const { importPaths } = useImportFlow()
  const { subject } = useSubject()

  // 处理队列显示全部学科的卷子（每份标着学科）；审核的角标只数当前学科
  const { data: papers = [] } = useQuery({ queryKey: ['papers', 'list', 'all'], queryFn: () => window.api.papers.list({ allSubjects: true }) })
  const active = papers.filter(p => ['imported', 'extracting', 'parsing'].includes(p.status)).length
  const reviewing = papers.filter(p => p.status === 'reviewing' && asSubject(p.subject) === subject).length

  const { data: courseJobs = [] } = useQuery({
    queryKey: ['course', 'jobs'], queryFn: () => window.api.course.jobs(),
    refetchInterval: q => ((q.state.data ?? []).some(j => j.status === 'queued' || j.status === 'running') ? 1500 : false)
  })
  // 课程对照的待确认：只数当前学科的（任务带学科时按它分；没带的按不分学科全数）
  const courseReview = courseJobs.filter(j => j.status === 'ready' && (!(j as { subject?: string }).subject || (j as { subject?: string }).subject === subject)).length

  const upd = updateNavView(useUpdateState())
  const goUpdate = () => {
    if (upd?.download) void window.api.update.download()
    navigate('/settings?tab=about')
  }
  const updateEntry = upd && (
    <li key="sider-update">
      <Tooltip title={upd.label} placement="right" mouseEnterDelay={0.4}>
        <button type="button" className="ewb-contents__link" data-testid="sider-update" data-phase={upd.phase} aria-label={upd.label} onClick={goUpdate}>
          <span className="ewb-contents__icon">
            {upd.phase === 'downloading'
              ? <span className="ewb-contents__ring" style={{ ['--p' as string]: upd.percent }} data-testid="sider-update-percent"><span>{upd.percent}</span></span>
              : upd.phase === 'ready' ? <RotateCw size={22} strokeWidth={1.75} /> : <Download size={22} strokeWidth={1.75} />}
            {upd.phase === 'available' && <span className="ewb-contents__dot" data-testid="sider-update-dot" />}
          </span>
          <span className="ewb-contents__tag">{upd.tag}</span>
        </button>
      </Tooltip>
    </li>
  )

  // 侧栏底部：「批改中」小圈（有卷子在批时才出现，点一下去学员页）和常驻的「投屏」
  const activityEntry = grading.running > 0 && (
    <li key="sider-grading">
      <Tooltip title={`${grading.running} 份卷子正在批改`} placement="right" mouseEnterDelay={0.4}>
        <button type="button" className="ewb-contents__link" data-testid="sider-grading" aria-label={`${grading.running} 份卷子正在批改，去学员页`} onClick={() => navigate('/students')}>
          <span className="ewb-contents__icon"><span className="ewb-contents__ring" style={{ ['--p' as string]: Math.round(grading.progress * 100) }}><span>{grading.running}</span></span></span>
          <span className="ewb-contents__tag">批改中</span>
        </button>
      </Tooltip>
    </li>
  )
  const castEntry = (
    <li key="sider-present">
      <button type="button" className="ewb-contents__link ewb-contents__link--cast" data-testid="sider-present" aria-label="投屏模式（开会讲学情）" onClick={() => startPresentRef.current()}>
        <span className="ewb-contents__icon"><Presentation size={22} strokeWidth={1.75} /></span>
        <span className="ewb-contents__tag">投屏</span>
      </button>
    </li>
  )
  const searchEntry = (
    <button type="button" className="ewb-contents__search" data-testid="sider-search" aria-label={`搜索（${MOD} K）`} onClick={() => setPaletteOpen(true)}>
      <Search size={16} strokeWidth={1.9} aria-hidden />
      <span className="ewb-contents__search-t">搜索</span>
      <span className="ewb-contents__search-k">{MOD} K</span>
    </button>
  )

  const selectedKey = navKeyForPath(location.pathname)
  const tabGroup = tabGroupForPath(location.pathname)
  // 标签上的数字（只含数字）：处理中、待审核；0 不显示
  const tabLabel = (key: string, label: string) => {
    const n = key === '/queue' ? active : key === '/review' ? reviewing : 0
    const id = key === '/queue' ? 'badge-queue' : 'badge-review'
    return n > 0 ? <span>{label} <span className="ewb-tabcount" data-testid={id}>{n}</span></span> : label
  }

  const importFromOverview = async () => {
    const paths = await window.api.dialog.openFiles()
    if (paths.length) { navigate('/'); await importPaths(paths) }
  }
  // 打开软件时：设置里选了「上次用的页面」就回到那里；之后每换一页记一次（只在这台电脑上，用现有 settings 存）
  const restored = useRef(false)
  useEffect(() => {
    void (async () => {
      try {
        if (location.pathname === '/' && (await window.api.settings.get('start_page')) === 'last') {
          const last = await window.api.settings.get('last_page')
          if (typeof last === 'string' && last !== '/' && REMEMBER_PAGES.has(last) && location.pathname === '/') navigate(last, { replace: true })
        }
      } catch { /* 读不到就留在首页 */ }
      restored.current = true
    })()
  }, [])
  useEffect(() => {
    if (!restored.current || !REMEMBER_PAGES.has(location.pathname)) return
    void window.api.settings.set('last_page', location.pathname).catch(() => undefined)
  }, [location.pathname])

  // 投屏：不在支持的页面时，先去对应的总览
  const startPresent = useCallback(() => {
    if (present.active) { present.exit(); return }
    const p = location.pathname
    if (p !== '/overview' && p !== '/students/overview') navigate(p.startsWith('/students') ? '/students/overview' : '/overview')
    present.enter()
  }, [present, location.pathname, navigate])
  const startPresentRef = useRef(startPresent)
  startPresentRef.current = startPresent

  // 全局快捷键：⌘K 命令面板、? 快捷键帮助（⌘⇧P 在 PresentProvider 里处理，这里只接管「不在总览时先跳转」）
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey
      if (mod && !e.shiftKey && e.key.toLowerCase() === 'k') { e.preventDefault(); setPaletteOpen(o => !o); return }
      if (mod && e.shiftKey && e.key.toLowerCase() === 'p') { e.preventDefault(); e.stopImmediatePropagation(); startPresentRef.current(); return }
      const t = e.target as HTMLElement | null
      const typing = !!t && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName))
      if (e.key === '?' && !mod && !typing && !document.querySelector('.ant-modal-wrap:not([style*="display: none"])')) { e.preventDefault(); setHelpOpen(true) }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  const paletteActions = useMemo(() => ({
    go: (to: string) => navigate(to),
    importPapers: () => { void importFromOverview() },
    present: () => startPresentRef.current(),
    cycleTheme: () => setPref(pref === 'light' ? 'dark' : pref === 'dark' ? 'system' : 'light'),
    showHelp: () => setHelpOpen(true)
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [navigate, pref, setPref])

  const showFilter = location.pathname === '/overview' || location.pathname === '/dashboard' || location.pathname === '/report'

  return (
    <div className="ewb-shell" data-testid="app-shell">
      <div className="ewb-drag" aria-hidden />
      <aside className="ewb-sider">
        <Contents showThemeSwitch={false} items={NAV_ITEMS(active, reviewing, courseReview)} footerItems={NAV_FOOTER} footerExtra={<>{updateEntry}{activityEntry}{castEntry}</>} brandExtra={<SubjectSwitch />} topExtra={searchEntry} activeKey={selectedKey} onNavigate={navigate} />
      </aside>
      <main className="ewb-main" data-testid="app-main">
        {tabGroup && (
          <div className="ewb-page ewb-page--filter ewb-page--tabs" data-testid="nav-tabs">
            <Segmented value={location.pathname} onChange={v => navigate(String(v))}
              options={tabGroup.tabs.map(t => ({ value: t.key, label: tabLabel(t.key, t.label) }))} />
          </div>
        )}
        {showFilter && (
          <div className="ewb-page ewb-page--filter">
            <FilterBar actions={location.pathname === '/overview' ? <Btn tone="primary" icon={Upload} data-testid="overview-import" onClick={importFromOverview}>导入试卷</Btn> : undefined} />
          </div>
        )}
        {ViewTransition ? <ViewTransition key={location.pathname} default="none" enter="ewb-vt-enter"><Outlet /></ViewTransition> : <Outlet />}
      </main>
      <PresentBar />
      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} actions={paletteActions} />
      <ShortcutHelp open={helpOpen} onClose={() => setHelpOpen(false)} pathname={location.pathname} />
    </div>
  )
}
