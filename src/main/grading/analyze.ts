/** 桩，C 会替换：知识点标注、白话讲解、举一反三、家长话术、总结 */
import type { GradeItem, GradeResult } from '../../shared/grading'

export interface AnalyzeInput { paperId: string; subject: string; grade: number | null; studentCode: string; items: GradeItem[] }
export interface AnalyzeOutput { items: Array<{ id: number; kpMain: string; kpSecondary: string[]; qtype: string; explain: string }>; weakKps: GradeResult['weakKps']; practice: GradeResult['practice']; parentMessage: string; summary: string }

export async function analyzePaper(_input: AnalyzeInput, _ctx: { signal: AbortSignal; onProgress: (msg: string) => void }): Promise<AnalyzeOutput> {
  return { items: [], weakKps: [], practice: [], parentMessage: '', summary: '' }
}

export async function refreshTexts(_input: AnalyzeInput, prev: AnalyzeOutput, _ctx: { signal: AbortSignal }): Promise<Pick<AnalyzeOutput, 'weakKps' | 'parentMessage' | 'summary'>> {
  return { weakKps: prev.weakKps, parentMessage: prev.parentMessage, summary: prev.summary }
}
