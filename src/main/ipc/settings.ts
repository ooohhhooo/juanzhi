import { ipcMain, shell } from 'electron'
import { z } from 'zod'
import { getDb, getDataDir } from '../db'
import { getOcrStatus } from '../pipeline/ocr'
import { StatsFilterSchema } from '../stats/filter'
import { isSubjectId } from '../../shared/subject.ts'

// 通用设置接口的白名单（读和写都只认这些键）。AI 配置与密钥不在其中：
// 它们只能通过 ai:* 接口读写，而且密钥没有任何读回的接口。
// （数据目录的位置不在这里：它决定数据库放在哪，不能存在数据库里——见 datadir.ts / ewb-config.json）
// M4：onboarding_done = 首次启动引导是否已关闭；default_textbook = 引导里选的教材版本（AI 没读出教材时作默认值）
// 新增：show_internal_codes = 界面和报告里显示知识点 / 题型的内部代码（默认隐藏）；admin_open = 设置页的「管理员设置」是否展开；
// 语文数学：current_subject = 当前学科（侧栏顶部切换，CLI 不写 --subject 时也用它）；default_textbook.<学科> = 该学科的默认教材（英语沿用 default_textbook）
// role_guide_dismissed = 首页的「我是运营 / 我是辅导老师」引导是否已收起；role_guide_role = 上次选的角色
const ALLOWED_KEYS = new Set(['ui_theme', 'ui_language', 'ui_stats_filter', 'ui_stats_filter_stash', 'onboarding_done', 'default_textbook', 'show_internal_codes', 'admin_open', 'role_guide_dismissed', 'role_guide_role', 'beta_welcome_seen', 'start_page', 'current_subject', 'default_textbook.chinese', 'default_textbook.math', 'last_page'])

const SettingsKeySchema = z.string().refine(
  k => ALLOWED_KEYS.has(k),
  { message: '不允许修改此设置项' }
)

export function registerSettingsIpc(): void {
  ipcMain.handle('settings:get', async (_event, rawKey: unknown) => {
    const key = SettingsKeySchema.parse(rawKey)
    const db = getDb()
    const row = db.prepare('SELECT value_json FROM settings WHERE key = ?').get(key)
    return row ? JSON.parse(row.value_json) : null
  })

  ipcMain.handle('settings:set', async (_event, rawKey: unknown, value: unknown) => {
    const key = SettingsKeySchema.parse(rawKey)
    // 有结构的键单独校验（不只是大小）：全局筛选栏的状态必须是合法的筛选对象
    if (key === 'ui_stats_filter' || key === 'ui_stats_filter_stash') {
      const r = StatsFilterSchema.safeParse(value)
      if (!r.success) throw new Error('筛选条件格式不正确')
    }
    if (['onboarding_done', 'show_internal_codes', 'admin_open', 'role_guide_dismissed', 'beta_welcome_seen'].includes(key) && typeof value !== 'boolean') throw new Error('设置值必须是布尔值')
    if (key === 'role_guide_role' && !(value === null || value === 'ops' || value === 'tutor')) throw new Error('角色必须是 ops 或 tutor')
    if (key === 'start_page' && !(value === null || value === 'library' || value === 'assistant' || value === 'last')) throw new Error('打开卷知时先进入的页面必须是试卷库、助手或上次用的页面')
    if (key === 'last_page' && !(value === null || (typeof value === 'string' && value.startsWith('/') && value.length <= 100))) throw new Error('上次的页面必须是站内路径')
    if (key === 'current_subject' && !isSubjectId(value)) throw new Error('学科必须是 english、chinese 或 math')
    if (key.startsWith('default_textbook') && !(value === null || (typeof value === 'string' && value.length <= 100))) throw new Error('教材版本必须是不超过 100 字的文字')
    const json = JSON.stringify(value)
    if (json === undefined) throw new Error('设置值必须能序列化为 JSON')
    if (json.length > 100_000) throw new Error('设置值过大')
    getDb().prepare('INSERT OR REPLACE INTO settings (key, value_json) VALUES (?, ?)').run(key, json)
    return true
  })

  ipcMain.handle('ocr:status', async () => getOcrStatus())

  ipcMain.handle('settings:getDataDir', async () => {
    return getDataDir()
  })

  ipcMain.handle('settings:openDataDir', async () => {
    shell.openPath(getDataDir())
    return true
  })
}
