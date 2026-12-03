/**
 * 教研对照表里「为什么对上」的依据：程序内部的写法（命中词、课：…；题：已审核、题干）改成老师看得懂的话。
 * 只改显示，不改存库的内容和匹配逻辑（界面和 Excel 共用）。
 */
const basis = (b: string): string => {
  const hit = /^命中\s*(.+)$/.exec(b)
  if (hit) return `课里出现了 ${hit[1]}`
  const quote = /^原文[“"](.+)[”"]$/.exec(b)
  if (quote) return `课里写到“${quote[1]}”`
  if (/^课本原文/.test(b)) return '课本里也写到了'
  if (b === '老师确认') return '老师确认过'
  return b
}

export function plainEvidence(s: string | null | undefined): string {
  if (!s) return ''
  return s
    .replace(/（课：([^；）]*)；题：[^）]*）/g, (_m, b: string) => `（${basis(b.trim())}）`)
    .replace(/同知识点：/g, '同一个知识点：')
    .replace(/知识点相同：/g, '同一个知识点：')
    .replace(/命中词：/g, '课里出现了：')
    .replace(/对标教材：/g, '对照教材：')
    .replace(/^原文：/, '课里写到：')
    .replace(/题干/g, '题目')
}
