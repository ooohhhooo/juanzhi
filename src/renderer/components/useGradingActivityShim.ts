/**
 * 侧栏「批改中」小圈要的数据：现在有几份卷子在批、整体进度（0–1）。
 * 占位实现：永远返回 { running: 0, progress: 0 }（小圈不显示）。
 * 合并时换成 grading/useGrading 的 useGradingActivity（B 组导出，返回值形状相同）。
 */
export interface GradingActivity { running: number; progress: number }

export function useGradingActivity(): GradingActivity {
  return { running: 0, progress: 0 }
}
