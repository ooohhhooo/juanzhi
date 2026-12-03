interface CardTemplateInfo { id: string; name: string; scene: string; accent: string }
interface ElectronAPI {
  getPathForFile(file: File): string
  /** 窗口外观：mac 毛玻璃 / win11 Mica / plain 纯色（preload 从主进程参数读） */
  windowChrome: 'mac' | 'win11' | 'win11-solid' | 'plain'
  setWindowTheme(pref: 'light' | 'dark' | 'system'): void
  papers: {
    /** subject：导入到哪个学科（不写 = 英语） */
    import(paths: string[], opts?: { allowDuplicates?: string[]; subject?: import('../shared/subject').SubjectId }): Promise<ImportResult[]>
    expandPaths(paths: string[]): Promise<{ files: string[]; folders: number; skipped: Array<{ name: string; reason: string }>; skippedMore: number; truncated: boolean }>
    assets(paperId: string): Promise<PaperAsset[]>
    reprocess(id: string): Promise<boolean>
    /** 提醒里选了学科（放到X / 保持X）：设学科、清 subject_hint，然后照常解析（尊重「自动解析」设置） */
    resolveSubject(id: string, subject: import('../shared/subject').SubjectId): Promise<boolean>
    /** 改学科：删旧题目、按新学科重新识别。已审核的先返回 needConfirm，带 confirmLoseReview:true 再调一次才真改；处理中的会抛错 */
    setSubject(id: string, subject: import('../shared/subject').SubjectId, opts?: { confirmLoseReview?: boolean }): Promise<{ needConfirm: true; reviewed: number } | { needConfirm: false; changed: boolean; reparse: boolean }>
    /** 疑似重复的卷子，老师选「确实是新卷，计入统计」 */
    acceptSimilar(id: string): Promise<boolean>
    /** 整库重新检查疑似重复卷（老卷也扫一遍） */
    scanSimilar(): Promise<{ checked: number; suspects: number }>
    /** 扫描进度（刷新页面后恢复「检查中」）；进度事件见 window.api.on('similar:progress') */
    scanSimilarStatus(): Promise<{ running: boolean; done: number; total: number; suspects: number | null }>
    list(filter?: Record<string, unknown>): Promise<Paper[]>
    /** 每页的识别方式与原因、有多少道题还没在原卷上框出位置（试卷详情、审核页用） */
    diag(id: string): Promise<PaperDiag>
    get(id: string): Promise<Paper | null>
    update(id: string, meta: Record<string, unknown>): Promise<Paper>
    remove(id: string): Promise<boolean>
    /** 批量：一次调用、主进程逐份处理，返回每份的结果（ok，或跳过 / 失败的白话原因） */
    batchUpdate(ids: string[], meta: Record<string, unknown>): Promise<BatchItemResult[]>
    batchRemove(ids: string[]): Promise<BatchItemResult[]>
    pages(paperId: string): Promise<PageRecord[]>
  }
  settings: {
    get(key: string): Promise<unknown>
    set(key: string, value: unknown): Promise<boolean>
    getDataDir(): Promise<string>
    openDataDir(): Promise<boolean>
  }
  ai: {
    presets(): Promise<ProviderPreset[]>
    modelProfile(model: string): Promise<ModelProfile>
    getConfig(): Promise<AiConfigView>
    /** apiKey / visionKey：省略 = 不改，null = 清除。visionKey 是视觉模型自己的密钥（没填就沿用文本模型的） */
    saveConfig(cfg: AiConfig, apiKey?: string | null, visionKey?: string | null): Promise<AiConfigView>
    test(req: { kind: 'text' | 'vision'; cfg?: Partial<AiConfig>; apiKey?: string; visionKey?: string }): Promise<AiTestItem>
    /** 「测试全部」：依次测拆题模型、写报告模型、视觉模型 */
    testAll(req: { cfg?: Partial<AiConfig>; apiKey?: string; visionKey?: string }): Promise<{ items: Array<AiTestItem & { kind: 'parse' | 'report' | 'vision'; label: string }> }>
    /** 拆题模型反复写不完时的建议（只提示，不自动切换） */
    modelHint(): Promise<ModelHint>
    dismissModelHint(): Promise<boolean>
    prompts(): Promise<{ defaultVersion: string; items: PromptView[] }>
    savePrompt(id: string, part: string, text: string): Promise<boolean>
    resetPrompt(id: string, part: string): Promise<boolean>
    usage(paperId?: string): Promise<UsageRow[]>
    balance(force?: boolean): Promise<{ providerName: string; text: AiBalance; vision: AiBalance | null }>
    openConsole(which?: 'text' | 'vision'): Promise<boolean>
    getCustomBalance(): Promise<AiCustomBalance>
    setCustomBalance(c: AiCustomBalance): Promise<AiCustomBalance>
    diagnose(a: { message?: string; task?: string }): Promise<AiDiagnosis>
    getPrices(): Promise<{ models: AiModelPrice[] }>
    setPrices(p: Array<Omit<AiModelPrice, 'roles' | 'other'>>): Promise<boolean>
    costEstimate(a: { task: 'course-match' | 'course-organize' | 'report'; calls: number; fallbackTokens?: number }): Promise<AiCostEstimate>
    lastSpend(): Promise<Array<{ task: string; label: string; amount: number; currency: string; at: string }>>
    usageByKind(): Promise<{ rows: Array<{ kind: string; model: string; label: string; calls: number; prompt: number; completion: number; cached: number; money: number | null }>; total: number; unpriced: boolean }>
    compareAnalysis(scope: CompareScope): Promise<AnalysisState>
    analyzeCompare(scope: CompareScope, requestId: string): Promise<AnalysisResult>
    /** 看板抽屉里「只讲这一个考点」的 AI 分析：kpAnalysis 只读状态（不花钱），analyzeKp 流式生成（ai:chunk，ai.cancel 取消） */
    kpAnalysis(scope: KpScope): Promise<KpAnalysisState>
    analyzeKp(scope: KpScope, requestId: string): Promise<AnalysisResult>
    cancel(requestId: string): Promise<boolean>
  }
  stats: {
    overview(filter?: StatsFilter): Promise<OverviewResult>
    distribution(filter?: StatsFilter): Promise<Distribution>
    matrix(filter: StatsFilter | undefined, level: number): Promise<MatrixResult>
    kpPapers(filter: StatsFilter | undefined, codes: string[], mode: 'all' | 'any'): Promise<import('../main/stats/kp-compare').PaperHits[]>
    kpCompare(filter: StatsFilter | undefined, codes: string[], mode: 'all' | 'any', level?: number): Promise<import('../main/stats/kp-compare').KpCompareResult>
    hot(filter: StatsFilter | undefined, level: number): Promise<HotResult>
    compare(filter: StatsFilter | undefined, target: number, base: 'before' | number, level?: number, align?: boolean): Promise<CompareResult>
    notes(filter?: StatsFilter): Promise<ScopeNotes>
    questions(filter: StatsFilter | undefined, side: QuestionSide, code: string, limit?: number): Promise<QuestionCard[]>
    filterOptions(filter?: StatsFilter): Promise<{ years: number[]; textbooks: string[]; regions: string[] }>
    exportMatrix(filter: StatsFilter | undefined, level: number): Promise<{ saved: boolean; path?: string; bytes?: number }>
  }
  analysisReport: {
    /** 弹保存对话框，把看板导出成 Excel / 网页 / Word；取消返回 { saved: false } */
    export(spec: unknown, format: 'xlsx' | 'html' | 'docx'): Promise<{ saved: boolean; path?: string; bytes?: number }>
    exportTable(columns: Array<{ key: string; label: string; format?: 'text' | 'percent' | 'number' | 'score' }>, rows: Array<Record<string, string | number | null>>, sheetName?: string): Promise<{ saved: boolean; path?: string; bytes?: number }>
  }
  report: {
    /** 只列这个学科的报告（不写 = 英语） */
    list(subject?: import('../shared/subject').SubjectId): Promise<ReportItem[]>
    get(id: string): Promise<ReportDetail | null>
    preview(filter?: StatsFilter, reader?: ReportReader): Promise<ReportPreview>
    generate(filter: StatsFilter | undefined, requestId: string, reader?: ReportReader, options?: ReportOptions): Promise<AnalysisResult & { reportId?: string }>
    /** 只重新生成报告里的一个附加段（其余段和主文不动）；进度走 ai:chunk 的 part 事件 */
    retryPart(id: string, part: string, requestId: string): Promise<{ ok: boolean; message?: string }>
    /** 逐题勾「我核对过」：勾了的变形题才会放进答题卡；返回更新后的报告 */
    variantTick(id: string, variantId: string, ok: boolean): Promise<ReportDetail>
    /** 把卡片存成 / 复制成 2 倍清晰度的图片（kind = trick 口诀卡 / answercard 答题卡；index 是第几张同类卡片，从 0 起） */
    cardImage(id: string, kind: 'trick' | 'answercard', index: number, mode: 'save' | 'copy', templateId?: string): Promise<{ saved: boolean; path?: string; width?: number; height?: number; templateId?: string; notes?: string[] }>
    /** 分享卡片模板清单（学生 / 家长），带当前默认 */
    cardTemplates(): Promise<{ student: CardTemplateRow[]; parent: CardTemplateRow[] }>
    /** 家长卡片会放哪些话（太长时只放前几句完整的话，notes 里说明） */
    parentCardPlan(id: string): Promise<{ ok: true; notes: string[] } | { ok: false; message: string }>
    /** 家长版 → 「绘本来信」家长卡片，存成 / 复制成图片 */
    parentCard(id: string, mode: 'save' | 'copy', templateId?: string): Promise<{ saved: boolean; path?: string; width?: number; height?: number; templateId?: string; notes?: string[] }>
    delete(id: string): Promise<boolean>
    export(id: string, fmt: 'md' | 'pdf' | 'docx'): Promise<{ saved: boolean; path?: string; dir?: string | null; images?: number; missingImages?: number; bytes?: number }>
    /** 老师点「我已核对」。家长版必须带 acknowledged = 勾了「已确认无误」的未核实句子原文（每句未核实的话要么已删掉、要么在这里），有矛盾句或内容太少一律拒绝（白话 message）；其他版本可省略 */
    confirm(id: string, acknowledged?: string[]): Promise<boolean>
    /** 老师版「可发给家长的话」复制给家长：要先点「我已核对」，且报告没过期 */
    copyCourseAdvice(id: string): Promise<{ text: string; chars: number }>
    /** 复制到微信：纯文本写进系统剪贴板，同时返回文本 */
    copyWechat(id: string): Promise<{ text: string; chars: number }>
    /** 在文件管理器里显示刚导出的文件 */
    reveal(path: string): Promise<boolean>
    /** 把报告里一句未核实 / 矛盾的话删掉（只有还没核对的报告能删）；返回更新后的报告 */
    removeSentence(id: string, sentence: string): Promise<ReportDetail>
  }
  data: {
    info(): Promise<DataInfo>
    /** withCourse 默认 true：数据包里带上课程大纲；取消勾选传 false */
    exportOptions(subject?: string, paperIds?: string[]): Promise<{ papers: number; questions: number; reports: number; courses: number; chats: number; datasets: number; documents: number; skills: number; roles: number; datasetsAll: number }>
    exportPack(opts?: { withCourse?: boolean; subject?: string; paperIds?: string[]; papers?: boolean; reports?: boolean; course?: boolean; datasets?: boolean; documents?: boolean; assets?: boolean; chats?: boolean }): Promise<{ saved: boolean; path?: string; bytes?: number; entries?: number; manifest?: PackManifest }>
    pickPack(): Promise<{ picked: false } | { picked: true; token: string; fileName: string; manifest: PackManifest; info: { originalVersion: number; migrated: boolean; papers: number; questions: number; pages: number; samplePapers: number; kpTextFolded: number }; summary: PackSummary }>
    importPack(token: string, mode: 'merge' | 'overwrite', opts?: { updateCourses?: boolean }): Promise<ImportReport>
    discardPack(token: string): Promise<boolean>
    deleteBackup(name: string): Promise<boolean>
    openBackup(name: string): Promise<boolean>
    chooseDir(): Promise<{ picked: false } | { picked: true; token?: string; path: string; ok: boolean; kind?: 'empty' | 'existing-data'; reason?: string; existing?: { papers: number; version: number } }>
    changeDir(token: string, mode: 'move' | 'use'): Promise<{ restartRequired: boolean; mode: string; target: string; oldDir: string; files?: number; bytes?: number; backupFiles?: number; backupBytes?: number }>
    resetDir(): Promise<{ restartRequired: boolean; target: string; hasData: boolean }>
    sampleStatus(): Promise<{ loaded: boolean; papers: number; questions: number }>
    loadSample(): Promise<{ papers: number; questions: number; alreadyLoaded: boolean }>
    clearSample(): Promise<{ papers: number; reports: number }>
  }
  /** 数据集（数据页）：Excel / CSV 导入成本机的 SQLite，供分析 Agent 查询。类型定义见 src/main/analysis/types.ts */
  files: {
    /** 统一导入入口：表格进数据；图片进试卷库；pdf / docx 看文字，像试卷进试卷库、不像进文档资料（认学科）。试卷按 currentSubject 登记，提取后再核对学科（写 subject_hint） */
    importAuto(paths: string[], currentSubject: import('../shared/subject').SubjectId): Promise<ImportAutoResult>
  }
  datasets: {
    pick(): Promise<string[]>
    import(paths: string[]): Promise<Array<{ file: string; ok: boolean; id?: string; error?: string; kind?: 'dataset' | 'document' }>>
    list(): Promise<DatasetMetaView[]>
    documents(): Promise<Array<{ id: string; name: string; kind: 'image' | 'pdf' | 'docx' | 'text'; chars: number; importedAt: string; note: string; subject: ContentSubject }>>
    documentText(id: string): Promise<string>
    removeDocument(id: string): Promise<boolean>
    setDocumentSubject(id: string, subject: ContentSubject): Promise<boolean>
    setDatasetSubject(id: string, subject: ContentSubject): Promise<boolean>
    sources(): Promise<{ papers: number; outlines: number; reports: number }>
    profile(id: string): Promise<DatasetMetaView>
    profileText(id: string, table?: string): Promise<string>
    preview(id: string, table: string): Promise<{ columns: Array<{ name: string; label: string; type: string; sensitive: boolean }>; rows: unknown[][]; total: number }>
    remove(id: string): Promise<boolean>
    setSensitive(id: string, table: string, column: string, sensitive: boolean): Promise<boolean>
    rename(id: string, name: string): Promise<boolean>
    setNote(id: string, note: string): Promise<boolean>
  }
  /** 课程对照（设置 → 课程大纲；看板「课程对照」页签） */
  /** 教材书库（整本教材 PDF 的逐页原文，只在本机） */
  books: {
    list(): Promise<BookLibRow[]>
    status(): Promise<BookBuildState[]>
    units(id: string): Promise<Array<{ seq: number; key: string; title: string; pageStart: number; pageEnd: number; printedStart: number | null }>>
    remove(id: string): Promise<boolean>
  }
  course: {
    /** 只列这个学科的课程体系（不写 = 英语） */
    list(subject?: import('../shared/subject').SubjectId): Promise<CourseOutlineCard[]>
    get(id: string): Promise<CourseOutlineDetail | null>
    maps(id: string): Promise<CourseMapRow[]>
    search(outlineIds: string[], q: string): Promise<CourseLessonRow[]>
    setActive(id: string, active: boolean): Promise<boolean>
    rename(id: string, name: string): Promise<boolean>
    /** 草稿（命令行导入）确认后才参与对照 */
    confirmDraft(id: string): Promise<boolean>
    remove(id: string): Promise<boolean>
    /** 弹出选择对话框并读取；取消返回 null */
    pickFile(opts?: CourseReadOpts): Promise<{ sources: CourseSource[]; errors: string[] } | null>
    /** 拖入的文件（路径必须由 getPathForFile 登记过） */
    readFile(path: string, opts?: CourseReadOpts): Promise<CourseSource>
    /** 教材整理好之后：每个单元的页码、小节标题和 AI 挑的知识点；看原书某一页；用软件内置的这一册目录 */
    textbookUnits(sessionId: string): Promise<{ units: CourseTextbookUnit[]; via: 'toc' | 'heading' | 'blocks' | null; builtin: boolean }>
    textbookPage(sessionId: string, page: number): Promise<{ text: string; image: string | null }>
    useBuiltinCatalog(sessionId: string): Promise<{ items: Record<string, CourseSuggestItem>; model: string; source?: CourseSource }>
    readText(text: string): Promise<CourseSource>
    /** mode：ai = 让 AI 认列（课程内容会发给用户配置的 AI 服务）；guess = 只按表头文字猜；manual = 全部留空 */
    suggest(req: { sessionId: string; mode: 'ai' | 'guess' | 'manual' }): Promise<{ items: Record<string, CourseSuggestItem>; model: string; source?: CourseSource }>
    /** 后台整理：开始（每个文件一个任务）、列表、取出待核对的结果、取消 / 移除 / 重试 */
    jobStart(items: Array<{ sessionId: string; name: string; scene: string; termNote: string; mode: 'ai' | 'manual'; replaceId?: string }>): Promise<CourseJob[]>
    jobs(): Promise<CourseJob[]>
    jobTake(id: string): Promise<{ job: CourseJob; source: CourseSource; items: Record<string, CourseSuggestItem>; model: string; organised: boolean }>
    jobCancel(id: string): Promise<boolean>
    jobRemove(id: string): Promise<boolean>
    jobRetry(id: string): Promise<boolean>
    /** 取消正在进行的“让 AI 认列”（关闭向导时调用） */
    suggestCancel(sessionId: string): Promise<boolean>
    preview(req: { sessionId: string; mappings: Record<string, CourseSheetMapping | null> }): Promise<CourseParsed>
    /** 改过格子才带 levels；没改过只带 sessionId + mappings */
    diff(req: { id: string; sessionId?: string; mappings?: Record<string, CourseSheetMapping | null>; levels?: CourseLevelDraft[] }): Promise<{ added: number; changed: number; removed: number; affectedMaps: number; lockedLost: number; lockedRecheck: number }>
    save(req: CourseSaveRequest): Promise<{ id: string; replaced: boolean; added?: number; changed?: number; removed?: number; affectedMaps?: number }>
    template(kind: 'blank' | 'sample', subject?: import('../shared/subject').SubjectId): Promise<{ saved: boolean; path?: string }>
    matchEstimate(id: string, onlyNew: boolean): Promise<{ lessons: number; kps: number; batches: number; tokens: number; needsConfirm: boolean; ruleLessons: number; aiLessons: number; aiAvailable: boolean }>
    matchProgress(id: string): Promise<CourseMatchProgress | null>
    matchCancel(id: string): Promise<boolean>
    match(id: string, onlyNew: boolean): Promise<{ ok: boolean; cancelled?: boolean; code?: string; message?: string; detail?: string; done: number; total: number; matched: number; none: number; dropped: number; byRule?: number; aiLessons?: number; aiSkipped?: boolean }>
    mapEdit(edit: CourseMapEdit): Promise<boolean>
    dashboard(scope: CourseScope): Promise<CourseDashboard>
    exportGaps(scope: CourseScope): Promise<{ saved: boolean; path?: string; rows?: number }>
    catalog(subject?: import('../shared/subject').SubjectId): Promise<CourseCatalogEdition[]>
    addBuiltin(req: { editionId: string; books: string[] }): Promise<{ id: string; lessons: number; maps: number }>
    refreshBuiltin(id: string, confirm: boolean): Promise<{ lessons: number; maps: number }>
    compare(scope: CourseCompareScope): Promise<CourseCompareResult>
    compareCopy(scope: CourseCompareScope): Promise<{ text: string; chars: number }>
    compareExport(scope: CourseCompareScope): Promise<{ saved: boolean; path?: string; rows?: number }>
    /** 教研对照表：A（+B）× 教材 × 校内试卷。AI 小结要单独点按钮（researchAdvice），导出时带 aiAdvice 回来，不再调 AI */
    researchTable(scope: ResearchScope): Promise<{ table: import('../main/course/research-table').ResearchTable; aiNote: string; filterDesc: string }>
    researchAdviceCount(scope: ResearchScope): Promise<{ calls: number; total: number; configured: boolean; ready: boolean }>
    researchAdvice(scope: ResearchScope, requestId: string): Promise<{ summaries: Record<string, string>; done: number; failed: number; cancelled: boolean; model: string; note: string }>
    researchAdviceCancel(requestId: string): Promise<boolean>
    researchExport(scope: ResearchScope): Promise<{ saved: boolean; path?: string; rows?: number }>
    coursewareList(outlineId: string): Promise<Array<{ id: string; name: string; key: string; chars: number; addedAt: string }>>
    coursewareAdd(req: { outlineId: string; levelName: string; seq: number }): Promise<{ added: Array<{ id: string; name: string; chars: number }>; errors: string[] } | null>
    coursewareRemove(outlineId: string, id: string): Promise<boolean>
    adviceState(scope: CourseScope): Promise<CourseAdviceState>
    adviceGenerate(scope: CourseScope, requestId: string): Promise<AnalysisResult>
    /** 「我已核对」：acknowledged = 逐句确认无误的“未核实”句子；矛盾句必须重新生成 */
    adviceConfirm(scope: CourseScope, acknowledged?: string[]): Promise<{ ok: boolean; message?: string }>
    adviceCopy(scope: CourseScope): Promise<{ text: string; chars: number }>
  }
  app: {
    info(): Promise<AppInfo>
    restart(): Promise<boolean>
    /** 启动时数据库恢复的提示（上次导入中途崩溃）：只给一次，取走后主进程清掉；没有就是 null */
    takeStartupNotice(): Promise<StartupNotice | null>
  }
  parse: {
    start(paperId: string, stage?: 'extract' | 'ai' | 'locate'): Promise<boolean>
    batchStart(ids: string[]): Promise<BatchItemResult[]>
    cancel(paperId: string): Promise<boolean>
  }
  queue: {
    state(): Promise<QueueState>
    pause(): Promise<boolean>
    resume(): Promise<boolean>
  }
  questions: {
    list(paperId: string): Promise<QuestionList>
    summary(): Promise<Array<{ paper_id: string; total: number; reviewed: number; auto: number; attention: number }>>
    update(id: string, patch: QuestionPatch): Promise<QuestionView | null>
    remove(id: string): Promise<boolean>
    split(id: string, body: { first: { stem: string; options: string[] }; second: { no_label: string; stem: string; options: string[] } }): Promise<string>
    merge(id: string): Promise<boolean>
    confirmPaper(paperId: string, markAll: boolean): Promise<boolean>
    reopen(paperId: string): Promise<boolean>
  }
  taxonomy: {
    /** subject：只取这个学科的知识点树和题型（不写 = 英语） */
    tree(opts?: { includeDeprecated?: boolean; subject?: import('../shared/subject').SubjectId }): Promise<{ kps: KpNode[]; qtypes: QtypeRow[] }>
    save(ops: TaxonomyOpInput[]): Promise<{ ops: number; touched: string[] }>
    approveSuggestion(questionId: string, body: { parent_code: string | null; name: string }): Promise<string>
    rejectSuggestion(questionId: string): Promise<boolean>
  }
  os: {
    /** 打开 Windows 语言设置（只在 Windows 上有效，地址固定） */
    openLanguageSettings(): Promise<boolean>
    /** 打开「怎么安装中文识别」的完整教程（固定网址） */
    openOcrTutorial(): Promise<boolean>
  }
  ocr: {
    status(): Promise<{ available: boolean; detail: string; lang?: string }>
  }
  connectors: {
    types(): Promise<Array<{ id: string; name: string; description: string }>>
    list(): Promise<ConnectorView[]>
    save(req: { id?: string; type: string; name: string; config: Record<string, unknown> }): Promise<ConnectorView>
    remove(id: string): Promise<boolean>
    test(id: string): Promise<{ ok: boolean; message: string; connectors: ConnectorView[] }>
    setAllowed(id: string, names: string[]): Promise<ConnectorView>
    openShimo(): Promise<boolean>
    openDocs(presetId: string): Promise<boolean>
    /** 选一个要发出去的文件（系统对话框）；选中的文件记一次性发送许可 */
    pickSendFile(): Promise<string | null>
  }
  cli: {
    status(): Promise<{ supported: boolean; packaged: boolean; portable: boolean; installed: boolean; path: string; dir: string; exePath: string }>
    install(): Promise<{ ok: boolean; platform: string; path: string; dir: string; onPath: boolean; hint: string; warnings: string[] }>
  }
  update: {
    state(): Promise<UpdateStateView>
    check(silent?: boolean): Promise<UpdateStateView>
    download(): Promise<UpdateStateView>
    cancel(): Promise<boolean>
    /** 有 AI 解析 / 提取 / 报告在跑时返回 { ok:false, busy:原因 }；force = 放弃这些任务继续 */
    install(force?: boolean): Promise<{ ok: boolean; busy?: string; hard?: boolean; message?: string }>
    skip(version: string): Promise<boolean>
    openReleasePage(): Promise<boolean>
  }
  dialog: {
    openFiles(): Promise<string[]>
    openFolder(): Promise<string[]>
  }
  diagnostics: {
    preview(): Promise<{ entries: Array<{ name: string; desc: string; bytes: number }>; totalBytes: number; neverIncluded: string[] }>
    export(): Promise<{ saved: boolean; path?: string; dir?: string; bytes?: number; files?: number }>
    short(copy?: boolean): Promise<string>
  }
  agentOutputs: {
    list(sessionId: string): Promise<import('../shared/agent-outputs').OutputEntry[]>
    read(sessionId: string, id: string): Promise<import('../shared/agent-outputs').OutputContent>
    board(sessionId: string): Promise<any | null>
    export(sessionId: string, id: string, format: import('../shared/agent-outputs').OutputExportFormat): Promise<{ saved: boolean; path?: string; format?: string; bytes?: number; fellBackTo?: 'csv' }>
    reveal(sessionId: string, id: string): Promise<boolean>
    copyImage(sessionId: string, id: string): Promise<boolean>
    rerenderCard(sessionId: string, id: string, templateId: string): Promise<{ templateId: string; templateName: string }>
    saveImage(sessionId: string, id: string): Promise<{ saved: boolean; path?: string }>
  }
  cards: {
    templates(): Promise<{ student: CardTemplateInfo[]; parent: CardTemplateInfo[]; settings: { defaults: { student: string; parent: string }; childName: 'first' | 'none' } }>
    preview(id: string, thumb: boolean, kind?: string, subject?: import('../shared/subject').SubjectId): Promise<string>
    setDefault(audience: 'student' | 'parent', id: string): Promise<any>
    setChildName(mode: 'first' | 'none'): Promise<any>
  }
  feedback: {
    url(): Promise<string>
    open(): Promise<boolean>
  }
  logError(msg: string): void
  on(channel: string, callback: (...args: any[]) => void): () => void
}

/** 文档 / 数据集的学科：三个学科之一，或 general（通用） */
type ContentSubject = import('../shared/subject').SubjectId | 'general'
interface ImportAutoResult {
  /** hinted 在登记时还不知道（提取完才判断学科）；界面以 papers.list 里的 subject_hint 为准。重复的 code='duplicate'，带 path/duplicateOf，可用 papers.import(allowDuplicates) 重导 */
  papers: Array<{ file: string; path: string; paperId?: string; subject: import('../shared/subject').SubjectId; hinted?: import('../shared/subject').SubjectId; error?: string; code?: string; duplicateOf?: { id: string; title: string; parseFailed?: boolean } }>
  datasets: Array<{ file: string; id?: string; error?: string }>
  documents: Array<{ file: string; id?: string; subject: ContentSubject; error?: string }>
  notes: string[]
}

interface Paper {
  id: string
  title: string
  /** 学科：english / chinese / math */
  subject?: string
  /** 提取后发现内容像别的学科、等用户确认的建议学科；有值时先不解析 */
  subject_hint?: string | null
  grade: string | null
  semester: string | null
  school_year_start: number | null
  exam_type: string | null
  textbook: string | null
  region: string | null
  school: string | null
  total_score: number | null
  file_name: string
  file_hash: string
  status: string
  error: string | null
  page_count: number
  ai_model: string | null
  created_at: string
  extracted_at: string | null
  warning: string | null
  duplicate_of: string | null
  prompt_version: string | null
  ai_meta_json: string | null
  parse_stage: string | null
  error_stage: string | null
  parsed_at: string | null
  /** 示例数据：1 = 内置的合成示例卷，不参与真实数据的统计 */
  is_sample?: number
  /** 失败的技术详情（给管理员看，界面收在「查看详情」里） */
  error_detail?: string | null
  /** 有几页本机识别不好、又没改用 AI 读图（试卷库显示「识别可能不完整」） */
  rec_low?: number
  /** 疑似重复 / 部分重复：suspect = 默认不计入统计；accepted = 老师确认是新卷 */
  similar_state?: 'suspect' | 'accepted' | null
  similar_to?: string | null
  similar_ratio?: number | null
  /** 像是哪份卷子的一部分（标题） */
  similar_title?: string | null
}

interface PageRecord {
  id: number
  paper_id: string
  idx: number
  image_rel: string
  width: number
  height: number
  text_source: string
  lines_json: string
  text: string | null
  ocr_conf: number | null
  ocr_error: string | null
  text_layer_chars: number | null
}

interface ImportResult {
  path: string
  fileName: string
  paperId?: string
  error?: string
  code?: 'duplicate'
  duplicateOf?: { id: string; title: string; parseFailed?: boolean }
}

interface PaperAsset {
  id: number
  paper_id: string
  page_idx: number
  seq: number
  rel_path: string
  mime: string
  bytes: number
}

interface JobProgress {
  paperId: string
  stage: string
  progress: number
  message: string
  grade?: import('../shared/grading-ui').GradeProgressInfo
}

interface OcrLine {
  text: string
  x: number
  y: number
  w: number
  h: number
  conf: number
}

/** 应用内更新的状态（和主进程 update/service.ts 的 UpdateState 一致） */
interface UpdateStateView {
  phase: 'idle' | 'checking' | 'uptodate' | 'available' | 'downloading' | 'ready' | 'installing' | 'error'
  mode: 'mac-zip' | 'win-nsis' | 'win-portable' | 'manual'
  currentVersion: string
  latestVersion?: string
  notes?: string
  progress?: { percent: number; transferred: number; total: number }
  error?: { message: string; manual: boolean }
  blocker?: { code: string; message: string }
  announce?: boolean
}

interface DatasetColumnView {
  name: string; label: string; type: string; sensitive: boolean; sensitiveAuto: boolean; derived?: boolean
  profile: { nonNull: number; nullRate: number; distinct: number; min?: number | string; max?: number | string; mean?: number; p50?: number; top?: Array<{ value: string; count: number; share: number }>; examples: string[]; hints: string[] }
}
interface DatasetMetaView {
  id: string; name: string; sourceFile: string; importedAt: string; note: string; sizeBytes: number
  /** 学科或 general（通用），缺省 general */
  subject?: ContentSubject
  tables: Array<{ name: string; sheet: string; rows: number; notes: string[]; views: Array<{ column: string; view: string }>; columns: DatasetColumnView[] }>
}

/** 内置助手 */
interface AgentPlanItem { content: string; status: 'todo' | 'doing' | 'done' }
interface AgentSessionView { id: string; role: string; title: string; scene: string; status: string; dataRev: number | null; tokensIn: number; tokensOut: number; createdAt: string; updatedAt: string; stale: boolean }
type AgentStepKind = 'user' | 'assistant' | 'tool_call' | 'tool_result' | 'plan' | 'ask' | 'answer' | 'error'
interface AgentStepRow { sessionId: string; seq: number; parentId: number | null; branchId: string; kind: AgentStepKind; payload: any; tokens: number; ms: number; createdAt: string }
interface AgentStatus { configured: boolean; model: string; toolSupport: 'yes' | 'no' | 'unknown'; reason: string }
interface AgentCite { kind: 'query' | 'q' | 'lesson' | 'stu'; id: string; ok: boolean; label: string; paperId?: string | null; outlineId?: string }
interface AgentQueryRecord { n: number; name: string; ok: boolean; sql: string | null; args: Record<string, unknown>; summary: string; text: string; truncated: boolean }
/** agent:event 通道推来的事件（sessionId 标明属于哪个对话） */
type AgentMode = 'direct' | 'plan' | 'auto'
/** 助手附件（图片 / PDF / Word / 文本）读出文字后的概况 */
interface AgentAttachInfo { id: string; name: string; kind: 'image' | 'pdf' | 'docx' | 'text'; chars: number; truncated: boolean }
type AgentApproval = 'ask-all' | 'ask-external'
type AgentEffort = 'auto' | 'off' | 'low' | 'medium' | 'high'
interface AgentModelInfo { model: string; roles: string[]; toolSupport: 'yes' | 'no' | 'unknown'; efforts: AgentEffort[]; effortSupport: 'yes' | 'no' | 'unknown'; canTurnOff: boolean }
interface AgentCustomRole { id: string; name: string; description: string; tools: string[]; suggestions: string[]; defaultPlaybook?: string; notes: string }
type AgentEventMsg =
  | { sessionId: string; type: 'step'; seq: number; parentId: number | null; branchId: string; kind: AgentStepKind; payload: any; tokens: number; ms: number }
  | { sessionId: string; type: 'step-update'; seq: number; payload: any }
  | { sessionId: string; type: 'delta'; text: string }
  | { sessionId: string; type: 'reset' }
  | { sessionId: string; type: 'status'; text: string }
  | { sessionId: string; type: 'progress'; rounds: number; tokensIn: number; tokensOut: number; money: number | null; limitTokens: number; model?: string; effort?: string }
  | { sessionId: string; type: 'approval'; id: string; name: string; args: unknown; summary: string; preview?: { target: string; content: string; privacyWarning?: string }; canSession?: boolean }
  | { sessionId: string; type: 'tool-progress'; id: string; done: number; total: number }
  | { sessionId: string; type: 'done'; status: string; rounds?: number; error?: { code: string; message: string } | null }

interface ElectronAPI {
  skills: {
    turnInfo(sid: string, seq: number): Promise<{ rating: number | null; exported: boolean; create: { kind: 'create'; count: number; label: string } | null; updates: Array<{ kind: 'update'; name: string; count: number; hint: string }>; skills: string[] }>
    rate(sid: string, seq: number, rating: 1 | -1 | null): Promise<boolean>
    dismissCreate(sid: string, seq: number): Promise<boolean>
    dismissUpdate(name: string): Promise<boolean>
    draft(reqId: string, sid: string, seq: number): Promise<any>
    draftUpdate(reqId: string, name: string): Promise<any>
    cancel(reqId: string): Promise<boolean>
    tryRun(p: Record<string, unknown>): Promise<{ newAnswer: string; originalAnswer: string; request: string; toolsUsed: string[]; blocked: string[]; stop: string }>
    save(p: Record<string, unknown>): Promise<{ name: string; warnings: string[]; version: number }>
    meta(): Promise<Array<{ name: string; version: number; sampleCount: number; thin: boolean; update: { count: number; hint: string } | null }>>
    versions(name: string): Promise<Array<{ version: number; at: string; current: boolean }>>
    versionText(name: string, v: number): Promise<string | null>
    restore(name: string, v: number): Promise<{ name: string; warnings: string[]; version: number }>
  }
  pack: {
    list(): Promise<{ roles: Array<{ key: string; title: string }>; skills: Array<{ key: string; title: string }>; prompts: Array<{ key: string; title: string }>; connectors: Array<{ key: string; title: string }> }>
    export(sel: { roles: string[]; skills: string[]; prompts: string[]; connectors: string[] }): Promise<{ saved: boolean; path?: string; count: number; warnings: string[] }>
    importPick(): Promise<any>
    importApply(id: string, keys: string[]): Promise<{ added: number; replaced: number; skipped: number; notes: string[]; needSecrets: string[] }>
  }
  agent: {
    roles(): Promise<{ scene: 'org' | 'school'; prefs: { mode: AgentMode; approval: AgentApproval; byRole: Record<string, { model: string; effort: AgentEffort }> }; roles: Array<{ id: string; name: string; suggestions: string[]; custom: boolean }> }>
    status(model?: string): Promise<AgentStatus>
    models(): Promise<AgentModelInfo[]>
    modelInfo(model: string): Promise<AgentModelInfo>
    tools(): Promise<Array<{ name: string; label: string; level: 'read' | 'write' }>>
    customRoles(): Promise<AgentCustomRole[]>
    settings(): Promise<{ orgContext: string; orgContextMax: number; clipped: boolean; contextLimit: number | null; contextLimitEffective: number; contextLimitDefault: number }>
    saveSettings(p: { orgContext?: string; contextLimit?: number | null }): Promise<unknown>
    saveRole(r: Partial<AgentCustomRole> & { name: string }): Promise<AgentCustomRole>
    roleDraft(reqId: string, answers: { job: string; tasks: string[]; reportTo: string; style: string; extra: string }): Promise<{ name: string; description: string; tools: string[]; suggestions: string[]; defaultPlaybook?: string; notes: string }>
    roleDraftCancel(reqId: string): Promise<boolean>
    deleteRole(id: string): Promise<boolean>
    importRole(): Promise<{ picked: false } | { picked: true; ok: true; role: AgentCustomRole; droppedTools: number } | { picked: true; ok: false; error: string }>
    exportRole(id: string): Promise<{ saved: boolean; path?: string }>
    checkEffort(model: string): Promise<AgentModelInfo>
    playbooks(): Promise<{ dir: string; items: Array<{ name: string; description: string; roles: string[]; when: string; source: 'builtin' | 'user'; origin?: 'imported' }> }>
    playbookGet(name: string): Promise<{ name: string; description: string; roles: string[]; when: string; body: string; source: 'builtin' | 'user' } | null>
    playbookSave(p: { name: string; description: string; roles: string[]; when: string; body: string; originalName?: string }): Promise<{ name: string; warnings: string[] }>
    playbookDelete(name: string): Promise<boolean>
    playbookImport(kind: 'file' | 'folder'): Promise<{ picked: false } | { picked: true; ok: true; name: string; warnings: string[]; note?: string } | { picked: true; ok: false; error: string }>
    playbookExport(name: string): Promise<{ saved: boolean; path?: string }>
    playbookOpenDir(): Promise<string>
    /** 只列这个学科的会话（不写 = 英语）；新会话的学科放在 run 的参数 subject 里 */
    sessions(subject?: import('../shared/subject').SubjectId): Promise<AgentSessionView[]>
    session(id: string): Promise<{ session: AgentSessionView; steps: AgentStepRow[]; running: boolean } | null>
    cites(refs: Array<{ kind: string; id: string }>): Promise<AgentCite[]>
    queryRecord(sessionId: string, n: number): Promise<AgentQueryRecord | null>
    setScene(scene: 'org' | 'school'): Promise<'org' | 'school'>
    /** 发一次很小的请求，检测当前模型支不支持工具调用（结果缓存） */
    checkTools(model?: string): Promise<AgentStatus>
    run(a: { sessionId?: string; role: string; text: string; mode?: AgentMode; approval?: AgentApproval; model?: string; effort?: AgentEffort; branchFrom?: number; branchId?: string; datasets?: string[]; playbooks?: string[]; attachments?: string[] }): Promise<{ sessionId: string; branchId: string }>
    pickAttachments(): Promise<string[]>
    readAttachment(path: string): Promise<AgentAttachInfo>
    readPastedImage(name: string, bytes: Uint8Array): Promise<AgentAttachInfo>
    deleteSession(id: string): Promise<boolean>
    stop(sessionId: string): Promise<boolean>
    answer(sessionId: string, askId: string, answer: string): Promise<boolean>
    approve(sessionId: string, id: string, ok: boolean | 'session'): Promise<boolean>
  }
  /** 1.7 批改卷分析（主进程 src/main/ipc/grading.ts） */
  grading: {
    students(subject?: string): Promise<import('../shared/grading').Student[]>
    studentSave(s: Partial<import('../shared/grading').Student> & { name?: string; code?: string }): Promise<import('../shared/grading').Student>
    studentRemove(id: string): Promise<boolean>
    upload(req: import('../shared/grading').GradeUploadReq): Promise<{ paperId: string }>
    uploadBatch(req: import('../shared/grading').GradeBatchReq): Promise<{ paperIds: string[]; errors: string[] }>
    nameHint(photoPath: string): Promise<{ nameHint: string }>
    papers(studentId?: string, subject?: string): Promise<import('../shared/grading').GradePaper[]>
    result(paperId: string): Promise<import('../shared/grading').GradeResult>
    review(reqs: import('../shared/grading').GradeReviewReq[]): Promise<import('../shared/grading').GradeReviewResult>
    paperUpdate(id: string, patch: { title?: string; examDate?: string; grade?: number | null; semester?: '上' | '下' | null; scoreWritten?: string | null; fullScore?: number | null; subject?: string }): Promise<import('../shared/grading').GradePaper>
    paperRemove(id: string): Promise<boolean>
    retry(id: string, opts?: import('../shared/grading').GradeRetryOpts): Promise<boolean>
    kpStates(studentId: string, subject?: string): Promise<import('../shared/grading').StudentKpState[]>
    pageImage(paperId: string, photo: number, page: number): Promise<string | null>
    crop(itemId: number): Promise<string>
    exportParent(paperId: string, format: 'docx' | 'png'): Promise<{ saved: boolean; path?: string }>
    renewalReport(studentId: string, subject?: string): Promise<{ saved: boolean; path?: string }>
    moved(subject?: string): Promise<Array<{ paperId: string; studentId: string; from: string; to: string }>>
    movedDismiss(paperIds: string[]): Promise<boolean>
    progress(): Promise<JobProgress[]>
    prefsGet(): Promise<{ notify: boolean; lastTitle: string; lastStudentId: string }>
    prefsSet(p: { notify?: boolean; lastTitle?: string; lastStudentId?: string }): Promise<boolean>
    pastedImage(bytes: Uint8Array): Promise<{ path: string; name: string }>
    discardPasted(paths: string[]): Promise<number>
    removeLater(id: string): Promise<boolean>
    undoRemove(id: string): Promise<boolean>
    overview(req: import('../shared/grading').OverviewReq): Promise<import('../shared/grading').OverviewResult>
  }
}

interface Window {
  api: ElectronAPI
}


interface AiTestItem {
  ok: boolean
  message: string
  latencyMs: number
  model: string
  status?: 'ok' | 'warn' | 'fail' | 'skip'
  steps?: string[]
  detail?: string
}

interface ModelHint {
  suggest: boolean
  total: number
  retried: number
  medianMs: number | null
  reason: 'retries' | 'slow' | null
  model: string
  reasoning: boolean
  recommend: string | null
}

/** 一份卷子的识别方式与截图位置（主进程 ipc/recognition.ts 的 PaperDiag） */
interface PaperDiag {
  paperId: string
  platform: string
  pages: Array<{ idx: number; recognizer: string | null; ocrLang: string | null; reason: string | null; low: boolean; hasImage: boolean }>
  incomplete: boolean
  needsZhPack: boolean
  locate: { total: number; located: number; missing: Array<{ id: string; no: string; page: number | null }>; noImage: boolean }
}

interface AiConfig {
  provider: string
  base_url: string
  /** 写报告 / 做分析用的模型 */
  model: string
  /** 拆题用的模型；空 = 与 model 相同 */
  parse_model: string
  vision_model: string
  /** 视觉模型自己的服务地址；空 = 与文本模型相同 */
  vision_base_url: string
  /** auto = 识别不好的页才读图；images_always = 图片和扫描件一律读图；never = 从不读图 */
  vision_policy: 'auto' | 'images_always' | 'never'
  concurrency: number
  auto_parse: boolean
  /** 新解析出的题：AI 和规则认的知识点一致时自动通过审核（默认开） */
  auto_approve: boolean
  batch_pages: number
  timeout_sec: number
  max_tokens: number
  /** 输出上限「自动」（默认）：按所选模型取默认值，换模型自动跟着变 */
  max_tokens_auto: boolean
}

interface AiConfigView extends AiConfig {
  hasKey: boolean
  hasVisionKey: boolean
  keyStorage: 'encrypted' | 'memory' | 'none'
}

interface ProviderPreset {
  id: string
  name: string
  baseUrl: string
  model: string
  /** 推荐的拆题模型（快速、不带深度思考的）；空 = 查不到可靠的就不猜 */
  parseModel?: string
  visionModel: string
  keyHint: string
  models: string[]
  /** 每个模型的档案：是不是推理模型、默认输出上限、天花板 */
  profiles: Record<string, ModelProfile>
}
interface ModelProfile { reasoning: boolean; defaultMaxTokens: number; ceiling: number }
type ReportReader = 'parent' | 'teacher' | 'full'

interface PromptView {
  id: string
  part: 'system' | 'user'
  title: string
  text: string
  defaultText: string
  isCustom: boolean
  unknownPlaceholders: string[]
  usedInM2: boolean
  /** 内置默认版的版本号（老师版 v3.0 等） */
  version: string
  /** 用户自定义过、而内置默认版之后升级了：标「默认版已更新，可对比」 */
  defaultUpdated: boolean
}

interface AiCustomBalance { url: string; balancePath: string; totalPath: string; unit: string }
interface AiDiagnosis { cause: string; reasons: Array<{ text: string; fix: string }>; raw: string; balanceRelated: boolean }
interface AiModelPrice { model: string; roles: string[]; other: boolean; inPer1M: number | null; outPer1M: number | null; cachedInPer1M: number | null }
type AiBalance =
  | { status: 'ok'; providerName: string; amount: number | null; currency: string; unlimited?: boolean; text: string; note?: string; available: boolean; consoleUrl: string | null }
  | { status: 'unsupported' | 'error'; providerName: string; consoleUrl: string | null; message: string }
  | { status: 'nokey'; providerName: string; message: string }
interface AiCostEstimate { calls: number; fromHistory: boolean; tokensIn: number; tokensOut: number; tokens: number; low: number | null; high: number | null; label: string; last: { amount: number; currency: string; at: string } | null }
interface UsageRow {
  model: string
  calls: number
  prompt: number
  completion: number
  cached: number
  failed?: number
}

interface QueueState {
  paused: boolean
  concurrency: number
  /** 服务商限速时被自动压低后的并发（throttled = 正在放慢） */
  throttle: { throttled: boolean; effective: number; configured: number }
  /** 正在阻止电脑因空闲而睡眠 */
  power: boolean
  aiReady: boolean
  extract: { waiting: string[]; running: string | null }
  parse: {
    waiting: Array<{ paperId: string; fromStage: string | null }>
    running: Array<{ paperId: string; fromStage: string | null; stage: string; progress: number; message: string }>
  }
}

interface QuestionView {
  id: string
  paper_id: string
  ord: number
  no: string
  section: string
  section_title: string
  qtype: string
  material_id: string | null
  stem: string
  options: string[]
  answer: string
  score: number | null
  difficulty: number
  error_prone: boolean
  error_reason: string
  page_idx: number | null
  bbox: number[] | null
  bbox_source: string
  confidence: number
  reviewed: boolean
  kp_suggestion: string
  kp_suggestion_status: string | null
  flags: string[]
  edited: boolean
  kp_main: string | null
  kp_secondary: string[]
  /** 只在 questions.update 的返回值里有：这次修改带来的、要明确告诉老师的变化 */
  notices?: { reopened: boolean; droppedSecondary: string[]; /** 和 droppedSecondary 一一对应的白话名称（永远不含内部代码）：提示里只写它 */ droppedSecondaryNames: string[] }
}

interface QuestionPatch {
  no_label?: string
  section?: string
  qtype?: string
  stem?: string
  options?: string[]
  answer?: string
  score?: number | null
  difficulty?: number
  error_prone?: boolean
  error_reason?: string
  bbox?: number[] | null
  page_idx?: number
  kp_main?: string | null
  kp_secondary?: string[]
  reviewed?: boolean
}

interface QuestionList {
  questions: QuestionView[]
  /** 同类题标注不一致的提示（题目 id → 一句话）：标「需要核对」，不计入「需关注」 */
  hints: Record<string, string>
  materials: Array<{ mid: string; section: string; kind: string; text: string; page_idx: number }>
  notes: string[]
  lowConfidence: number
  run: { id: number; prompt_version: string | null; model: string | null; vision_model: string | null; status: string; finished_at: string | null } | null
}

interface KpNode {
  code: string
  parent_code: string | null
  name: string
  level: number
  intro_grade: number | null
  sort: number
  deprecated: number
  merged_into?: string | null
  note: string | null
  builtin: number
  /** 白话释义（一句话说清考什么）、例句（英文里用 ** 标出关键词）、中文意思、例词 */
  plain?: string | null
  example_en?: string | null
  example_zh?: string | null
  hint_words?: string | null
}

interface KpPlainInput { plain?: string | null; example_en?: string | null; example_zh?: string | null; hint_words?: string | null }
type TaxonomyOpInput =
  | ({ op: 'add'; parent_code: string | null; name: string; note?: string; intro_grade?: number | null } & KpPlainInput)
  | ({ op: 'update'; code: string; name?: string; note?: string | null; intro_grade?: number | null } & KpPlainInput)
  | { op: 'move'; code: string; parent_code: string | null }
  | { op: 'merge'; code: string; into: string }
  | { op: 'deprecate'; code: string; deprecated: boolean }
  | { op: 'delete'; code: string }

interface QtypeRow {
  code: string
  name: string
  group: string
  note: string | null
}

// ── M3：统计 ──（类型直接取自主进程的统计模块，避免两边各写一份）
type BatchItemResult = import('../main/types').BatchItemResult
type StatsFilter = import('../main/stats/filter').StatsFilter
type Distribution = import('../main/stats/core').Distribution
type DistNode = import('../main/stats/core').DistNode
type MatrixResult = import('../main/stats/core').MatrixResult
type HotResult = import('../main/stats/core').HotResult
type CourseOutlineCard = import('../main/course/store').OutlineCard
type CourseCatalogEdition = import('../main/course/textbook-builtin').CatalogInfo
type CourseCompareResult = import('../main/course/compare').CompareResult
interface CourseCompareScope { filter: StatsFilter; courseId: string; textbookIds: string[] }
interface ResearchScope { grades?: string[]; filter: StatsFilter; courseId: string; courseBId?: string; textbookIds: string[]; perKp: number; aiAdvice?: Record<string, string> }
type CourseOutlineDetail = import('../main/course/store').OutlineDetail
type CourseLessonRow = import('../main/course/store').LessonRow
type CourseMapEdit = import('../main/course/store').MapEdit
type CourseSheetMapping = import('../main/course/map').SheetMapping
type CourseParsed = import('../main/course/map').ParsedOutline
type CourseLevelDraft = import('../main/course/map').ParsedLevel
type CourseDashboard = import('../main/course/stats').CourseDashboard
type CourseRow = import('../main/course/stats').CourseRow
type CourseLessonRef = import('../main/course/stats').LessonRef
interface CourseJob { id: string; sessionId: string; fileName: string; status: 'queued' | 'running' | 'ready' | 'failed'; error: string; name: string; scene: string; termNote: string; replaceId: string | null; mode: 'ai' | 'manual'; /** 学科（整理任务开始时锁定） */ subject?: import('../shared/subject').SubjectId; progress?: { done: number; total: number; unit: string; note?: string } | null }
/** 读文件的选项：课程表 / 教材课本、页码范围（如 1-60）、学科 */
interface CourseReadOpts { kind?: 'course' | 'textbook'; pageRange?: string; subject?: import('../shared/subject').SubjectId }
interface CourseTextbookUnit { id: number; title: string; pageStart: number; pageEnd: number; headings: string[]; kps: Array<{ code: string; confidence: string; quote: string; reason: string }>; needsReview: boolean }
interface CourseUnitKpSave { seq: number; kps: Array<{ code: string; confidence: string; quote: string; reason: string; confirmed: boolean; manual: boolean }> }
type CourseSource = import('../main/course/service').SourceInfo
type CourseSuggestItem = import('../main/course/service').SuggestItem
type CourseMatchProgress = import('../main/course/service').MatchProgress
type CourseAdviceState = import('../main/course/service').AdviceState
interface CourseScope { filter: StatsFilter; outlineIds: string[] }
interface CourseAdviceScope { kind: 'course_advice'; filter: StatsFilter; outlineIds: string[] }
interface CourseMapRow { kp: string; kpName: string; lessonId: number; confidence: string; reason: string; quote: string; source: string; state: string; locked: boolean; score: number; role: 'main' | 'side' | 'weak' | 'rejected'; evidence: string }
interface CourseSaveRequest {
  sessionId?: string
  /** 学科（新建时；整理会话里已锁定的优先） */
  subject?: import('../shared/subject').SubjectId
  name: string
  scene: 'org' | 'school' | 'family' | 'other'
  termNote?: string
  replaceId?: string
  levels?: CourseLevelDraft[]
  confirmLockedLoss?: boolean
  warnings?: Array<{ kind: string; sheet: string; row: number; text: string }>
  mappings?: Record<string, CourseSheetMapping | null>
  aiModel?: string
  kind?: 'course' | 'textbook'
  /** 教材：每个单元（课次 = 单元序号）的知识点 */
  unitKps?: CourseUnitKpSave[]
}
type HotRow = import('../main/stats/core').HotRow
type CompareResult = import('../main/stats/core').CompareResult
type CompareItem = import('../main/stats/core').CompareItem
type OverviewResult = import('../main/stats/core').OverviewResult
type QuestionCard = import('../main/stats/core').QuestionCard
type ScopeNotes = import('../main/stats/core').ScopeNotes
type CitationRef = import('../shared/citation').CitationRef
type QuestionSide = { kind: 'year'; year: number } | { kind: 'base'; target: number; base: 'before' | number; align?: boolean } | { kind: 'filter' }

interface CompareScope {
  filter: StatsFilter
  target: number
  base: 'before' | number
  level: number
  /** 按学期对齐（基线只取目标学年出现过的学期），默认 true */
  align?: boolean
}

/** 单个考点的分析范围：从同比页打开时带 target / base，否则只讲筛选范围里的情况 */
interface KpScope {
  filter: StatsFilter
  code: string
  target?: number | null
  base?: 'before' | number | null
  align?: boolean
}

/** 单个考点分析的状态（ai.kpAnalysis）：和同比分析一样，多一个白话考点名 */
interface KpAnalysisState extends Omit<AnalysisState, 'promptVersion'> { name: string }

interface AnalysisState {
  status: 'none' | 'fresh' | 'stale'
  markdown: string
  refs: Array<CitationRef & { missing?: boolean }>
  model: string | null
  createdAt: string | null
  staleReasons: Array<'data' | 'prompt' | 'model'>
  warnings: string[]
  /** 事实核对里没对上证据的句子（正文里已标「未核实」） */
  unverified: UnverifiedItem[]
  /** 上次生成失败留下的「未完成草稿」：可以看，不是有效结果 */
  draft: { markdown: string; refs: Array<CitationRef & { missing?: boolean }>; message: string; detail: string; createdAt: string } | null
  /** AI 生成的内容统一带「AI 草稿 · 请老师核对」：恒为 true */
  aiDraft: true
  blocked: string | null
  aiReady: boolean
  promptVersion: string
}
interface UnverifiedItem { sentence: string; kind: 'unverified' | 'conflict'; reason: string; /** 老师在核对框里勾过「已确认无误」（留痕；没勾的不带这个字段） */ acknowledged?: boolean }

interface AnalysisResult {
  ok: boolean
  cancelled?: boolean
  code?: string
  message?: string
  /** 技术详情（给管理员看，收在「查看详情」里） */
  detail?: string
  partial?: string
  markdown?: string
  refs?: CitationRef[]
  warnings?: string[]
}

type ChunkEvent =
  | { id: string; type: 'start'; scopeKey: string; refs: CitationRef[] }
  | { id: string; type: 'delta'; text: string }
  | { id: string; type: 'reset' }
  /** 推理模型正在「思考」（还没开始写正文）：seconds = 本次请求已用秒数，chars = 已思考的字数 */
  | { id: string; type: 'thinking'; seconds: number; chars: number }
  /** 写不完，已把上限加大自动重试（不需要用户操作） */
  | { id: string; type: 'retry'; reason: 'length' }
  | { id: string; type: 'done'; markdown: string; refs: CitationRef[]; warnings: string[]; reportId?: string; unverified?: UnverifiedItem[] }
  | { id: string; type: 'error'; code: string; message: string; detail?: string; partial: string }
  | { id: string; type: 'cancelled'; partial: string; reportId?: string }
  /** 报告分段生成：主文写完后，每个附加段开始 / 成功 / 失败各发一次（index 从 1 起，total 是这次要跑的附加段数） */
  | { id: string; type: 'part'; part: string; label: string; state: 'start' | 'ok' | 'failed'; index: number; total: number; message?: string }

/** 生成报告时的可选项（存进 reports.options_json，参与缓存键）；课程对照等附加段读取它 */
interface ReportOptions {
  course?: { outlineIds: string[] }
  parentHint?: boolean
}

// ── M4：报告与数据 ──
interface ReportItem {
  id: string
  /** 生成时勾了「加入课程对照」 */
  hasCourse: boolean
  title: string
  createdAt: string
  model: string | null
  filter: StatsFilter
  filterDesc: string
  /** 读者版本：parent 家长版 / teacher 老师版 / full 完整数据版 */
  reader: ReportReader
  readerLabel: string
  /** 恒为 true：AI 生成的内容统一带「AI 草稿 · 请老师核对」；老师点「我已核对」后 confirmedAt 有值 */
  aiDraft: true
  confirmedAt: string | null
  /** 家长版必须先核对才能导出 / 复制 */
  needsConfirm: boolean
  unverifiedCount: number
  /** 非空 = 现在不能导出 / 复制 / 确认的原因（家长版内容太少、还有矛盾句），界面置灰并显示这句话 */
  blockReason: string | null
  status: 'fresh' | 'stale'
  staleReasons: Array<'data' | 'prompt' | 'model'>
  warnings: string[]
  sampleWarning: string | null
  promptVersion: string | null
  chars: number
}
/** 报告的一个分段（老师版：易错题集 / 口诀 / 变形题……；没有分段的旧报告 parts 为空数组） */
interface ReportPartView {
  part: string
  label: string
  status: 'ok' | 'failed' | 'skipped' | 'running'
  /** 失败 / 跳过的白话原因 */
  message: string | null
  /** 失败的技术详情（给管理员看） */
  detail: string | null
  model: string | null
  /** 能不能单独重试（报告已核对、数据已变化、程序拼的段都不能） */
  canRetry: boolean
  retryBlock: string | null
}
/** 一道 AI 变形题（老师版）：逐题勾「我核对过」后才能进答题卡 */
interface ReportVariantView {
  id: string
  seq: number
  qtype: 'choice' | 'blank'
  stem: string
  options: string[]
  answer: string
  explanation: string
  changed: string
  /** checked 两次作答一致 / flagged 第二次解答与出题答案不一致 / dropped 被程序剔除 */
  status: 'checked' | 'flagged' | 'dropped'
  teacherOk: boolean
  kpName: string
  /** 程序校验提示（超纲词、被剔除的原因） */
  notes: string[]
  secondAnswer: string | null
}
interface CardTemplateRow { id: string; name: string; scene: string; isDefault: boolean }
interface ReportDetail extends ReportItem {
  markdown: string
  refs: Array<CitationRef & { missing?: boolean }>
  unverified: UnverifiedItem[]
  parts: ReportPartView[]
  variants: ReportVariantView[]
  /** 老师版「可发给家长的话」；没有课程对照为 null */
  courseAdvice: string | null
}
interface ReportPreview {
  filterDesc: string
  papers: number
  questions: number
  blocked: string | null
  aiReady: boolean
  busy: boolean
  reader: ReportReader
  /** 上次生成失败时留下的「未完成草稿」（这个筛选、这个版本）：可以看，不是有效结果 */
  draft: { markdown: string; refs: Array<CitationRef & { missing?: boolean }>; message: string; detail: string; createdAt: string } | null
}
interface PackManifest {
  format: string
  formatVersion: number
  schemaVersion: number
  appVersion: string
  exportedAt: string
  paperCount: number
  questionCount: number
  pageCount?: number
  fileCount?: number
  platform?: string
  courseCount?: number
  courseIncluded?: boolean
  contents?: Partial<Record<'papers' | 'reports' | 'course' | 'datasets' | 'documents' | 'assets' | 'chats', boolean>>
  scope?: { subject?: string; selectedPapers?: boolean }
  counts?: Partial<Record<'reports' | 'datasets' | 'documents' | 'skills' | 'roles' | 'chats', number>>
}
interface PackSummary {
  coursesInPack?: number
  coursesNew?: number
  coursesNewer?: number
  papersInPack: number
  questionsInPack: number
  pagesInPack: number
  papersNew: number
  papersExisting: number
  sameFileAsExisting: number
  customKps: number
  samplesIgnored: number
  missingPageImages: number
  livePapers: number
}
interface ImportReport {
  mode: 'merge' | 'overwrite'
  papersAdded: number
  papersSkipped: number
  sameFileAsExisting: number
  questionsAdded: number
  kpsAdded: number
  kpsRemapped: number
  reportsAdded: number
  coursesAdded?: number
  coursesUpdated?: number
  missingPageImages: number
  promptsImported: number
  promptsKeptLocal: number
  chatsAdded?: number
  extras?: { datasetsAdded: number; datasetsSkipped: number; documentsAdded: number; documentsSkipped: number; skillsAdded: number; skillsSkipped: number; rolesAdded: number; rolesSkipped: number }
  warnings: string[]
  backup?: { dir: string; dbFile: string; filesDir: string; bytes: number }
}
interface DataInfo {
  dataDir: string
  defaultDir: string
  custom: boolean
  restartPending: boolean
  dbBytes: number
  filesBytes: number
  papers: number
  backups: Array<{ name: string; dir: string; createdAt: string; bytes: number }>
}
interface AppInfo {
  version: string
  electron: string
  chrome: string
  node: string
  platform: string
  arch: string
  schema: number
  dataDir: string
  restartPending: boolean
  restartTarget: string
  restartOldDir: string
}
interface StartupNotice { kind: 'recovered' | 'completed' | 'failed'; message: string }

declare module '*?raw' {
  const content: string
  export default content
}

interface ConnectorView { id: string; type: string; name: string; summary: string; secretSet: boolean; tools?: Array<{ name: string; description: string; readOnly?: boolean }>; allowed?: string[]; transport?: 'stdio' | 'http'; preset?: string; lastTest?: { ok: boolean; message: string; at: number } }

/** 书库里的一本书（outlineId = 上传整本教材时生成的那份课程体系） */
interface BookLibRow { id: string; name: string; subject: string | null; edition: string | null; totalPages: number; unitVia: string | null; outlineId: string | null; builtAt: string; summary: { units: number; words: number; sentences: number; chars: number; writeChars: number; phrases: number; pages: number; emptyPages: number[]; ocrPages: number; line: string } | null }
interface BookBuildState { hash: string; name: string; outlineId?: string | null; state: 'queued' | 'running' | 'done' | 'skipped' | 'error'; done: number; total: number; what: string; error?: string; summary?: BookLibRow['summary'] }
