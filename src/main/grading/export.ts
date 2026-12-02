/** 桩，C 会替换：导出家长版 / 续报报告 */
import type { GradeResult, Student, StudentKpState } from '../../shared/grading'

export async function exportParentDocx(_r: GradeResult, _file: string): Promise<void> { throw new Error('导出功能还没接上') }
export async function exportParentPng(_r: GradeResult, _file: string): Promise<void> { throw new Error('导出功能还没接上') }
export async function exportRenewalDocx(_student: Student, _results: GradeResult[], _states: StudentKpState[], _file: string): Promise<void> { throw new Error('导出功能还没接上') }
