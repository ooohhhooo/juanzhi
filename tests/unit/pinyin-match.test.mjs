// 命令面板拼音搜索：全拼 / 首字母 / 混打 / 多音字 / 英文 / 排序。
import assert from 'node:assert/strict'
import { pinyinMatch as m } from '../../src/shared/pinyin-match.ts'
import { PINYIN_TABLE } from '../../src/shared/pinyin-table.ts'

// 学员
assert.equal(m('学员', 'xue'), 2)
assert.equal(m('学员', 'xueyuan'), 2)
assert.equal(m('学员', 'xuey'), 2)          // 混打
assert.equal(m('学员', 'xy'), 1)
assert.equal(m('学员', 'XY'), 1)            // 不分大小写
assert.equal(m('学员', 'yuan'), 2)          // 从任意一个字开始
assert.equal(m('学员', 'xyuan'), 2)         // 混打：x + yuan
assert.equal(m('学员', 'xz'), 0)
assert.equal(m('学员', 'xueyuanx'), 0)
// 张小雨
assert.equal(m('张小雨', 'zxy'), 1)
assert.equal(m('张小雨', 'zhangxiaoyu'), 2)
assert.equal(m('张小雨', 'xiaoyu'), 2)
assert.equal(m('张小雨', 'zhxy'), 0)
// 多音字补充读音
assert.ok(m('曾小明', 'zeng') >= 2)
assert.ok(m('曾小明', 'ceng') >= 2)         // 系统默认读音也保留
assert.ok(m('单老师', 'shan') >= 2)
assert.ok(m('解老师', 'xie') >= 2)
assert.ok(m('乐乐', 'yue') >= 2 && m('乐乐', 'le') >= 2)
assert.ok(m('查老师', 'zha') >= 2 && m('朴老师', 'piao') >= 2 && m('仇老师', 'qiu') >= 2 && m('区老师', 'ou') >= 2)
// ü
assert.ok(m('吕老师', 'lv') >= 2 && m('吕老师', 'lu') >= 2)
// 上传批改卷
assert.equal(m('上传批改卷', 'scpg'), 1)
assert.equal(m('上传批改卷', 'pgj'), 1)
assert.equal(m('上传批改卷', 'shangchuanpigaijuan'), 2)
assert.equal(m('上传批改卷', 'pigai'), 2)
// 英文 / 数字 / 夹杂
assert.equal(m('Import Papers', 'import'), 3)
assert.equal(m('Import Papers', 'zzz'), 0)
assert.equal(m('AI 报告', 'baogao'), 2)
assert.equal(m('AI 报告', 'ai'), 3)
assert.equal(m('第5套试卷', '5tao'), 2)
assert.equal(m('第5套试卷', '5tsj'), 1)
// 原文
assert.equal(m('学员', '学'), 3)
assert.equal(m('学员', ''), 3)
assert.equal(m('学员', '学x'), 0)
// 排序优先级：原文 > 全拼 > 首字母
assert.ok(m('xue 学习', 'xue') === 3 && m('学员', 'xue') === 2 && m('学业成员', 'xyc') === 1)
assert.ok(3 > 2 && m('学员', 'xueyuan') > m('学员', 'xy'))
// 表规模
const total = Object.values(PINYIN_TABLE).reduce((n, s) => n + [...s].length, 0)
assert.ok(total >= 6700, `表里只有 ${total} 字`)
console.log('pinyin-match ok')
