/**
 * 批改卷自动认学科（纯函数，不依赖 electron，单测直接加载）。
 * 老师常常不留意侧栏停在哪个学科，所以本机文字识别出卷头和题目文字之后、读图之前，先判断一次：
 * 判断有把握、而且和上传时选的学科不同 → 自动改成识别出的学科；没把握 → 按上传时选的处理，不提示。
 * 判断依据复用试卷库导入用的 detectSubject（卷头写「语文 / 数学 / 英语」、拼音、算式、英文句子等）。
 */
import { detectSubject } from '../../shared/classify.ts'
import { subjectName } from '../../shared/subject.ts'
import type { SubjectId } from '../../shared/subject.ts'

export interface PaperSubjectPick {
  subject: SubjectId
  /** 自动改过（识别结果有把握、和上传时选的不同） */
  changed: boolean
  /** 给老师看的一句话（没改时为空） */
  notice: string
}

export function pickPaperSubject(ocrText: string, title: string | undefined, chosen: SubjectId): PaperSubjectPick {
  const r = detectSubject(ocrText, title ?? '')
  if (r.sure && r.subject && r.subject !== chosen) {
    const name = subjectName(r.subject)
    return { subject: r.subject, changed: true, notice: `这份看起来是${name}卷，已经放到${name}里了。放错了可以在“改名称、日期和学科”里改` }
  }
  return { subject: chosen, changed: false, notice: '' }
}

/** 识别出来的行按从上到下、从左到右拼成文字（卷头标题在最前面） */
export function ocrTextOf(lines: Array<{ text: string; x: number; y: number; h?: number }>): string {
  return [...lines].sort((a, b) => a.y - b.y || a.x - b.x).map(l => l.text).join('\n')
}
