/**
 * 批改卷分析：渲染层调主进程的入口。
 * 默认走 window.api.grading（真接口）。只有开发模式（或 VITE_EWB_GRADING_MOCK=1 的预览构建）下，
 * 接口不存在时才动态加载 gradingMock.ts 的假数据；正式构建里这个条件是常量 false，假数据不会进安装包。
 */
type G = Window['api']['grading']

const USE_MOCK = import.meta.env.DEV || import.meta.env.VITE_EWB_GRADING_MOCK === '1'
let mockP: Promise<G> | null = null

async function impl(): Promise<G> {
  if (window.api?.grading) return window.api.grading
  if (USE_MOCK) {
    mockP ??= import('./gradingMock').then(m => m.mockGrading)
    return mockP
  }
  throw new Error('这个功能还没准备好，请更新卷知后再试')
}

function call<K extends keyof G>(k: K) {
  return ((...a: unknown[]) => impl().then(g => (g[k] as (...x: unknown[]) => unknown)(...a))) as G[K]
}

export const grading: G = {
  students: call('students'),
  studentSave: call('studentSave'),
  studentRemove: call('studentRemove'),
  upload: call('upload'),
  uploadBatch: call('uploadBatch'),
  nameHint: call('nameHint'),
  papers: call('papers'),
  result: call('result'),
  review: call('review'),
  paperUpdate: call('paperUpdate'),
  paperRemove: call('paperRemove'),
  retry: call('retry'),
  kpStates: call('kpStates'),
  pageImage: call('pageImage'),
  crop: call('crop'),
  exportParent: call('exportParent'),
  renewalReport: call('renewalReport'),
  moved: call('moved'),
  movedDismiss: call('movedDismiss'),
  progress: call('progress'),
  prefsGet: call('prefsGet'),
  prefsSet: call('prefsSet'),
  pastedImage: call('pastedImage'),
  discardPasted: call('discardPasted'),
  removeLater: call('removeLater'),
  undoRemove: call('undoRemove'),
  overview: call('overview')
}
