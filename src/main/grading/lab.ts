/**
 * 批改卷识别的实验台（只在开发时用：设了环境变量 EWB_GRADE_LAB 才会跑，正式功能不走这里）。
 * EWB_GRADE_LAB=<任务 JSON 路径>，任务：{ "images": ["/abs/a.png", ...], "out": "/abs/输出目录", "repeat": 1, "model": "可选，默认用读图模型" }
 * 每张图调一次读图模型，结果写到 out/<图名>.json（含原始回复、用时、用量）。密钥由软件自己解密使用，不打印、不落盘。
 */
import fs from 'node:fs'
import path from 'node:path'
import { app, nativeImage } from 'electron'
import { chat } from '../ai/client'
import { loadConfig, visionCreds } from '../ai/config'
import { extractJson } from '../parse/schema'
import { runGradeDry } from './pipeline'
import { countItems } from './student-code'

interface LabGroup { name: string; images: string[]; labels: string[] }
interface LabJob { pipeline?: string[]; groups?: LabGroup[]; images: string[]; out: string; repeat?: number; model?: string; prompt?: string; minSide?: number }

function dataUrl(file: string, minLongSide: number): string {
  let img = nativeImage.createFromPath(file)
  const { width, height } = img.getSize()
  const long = Math.max(width, height)
  // 太小的图放大到长边 minLongSide（模型按块切图，太小的图分到的块少，细笔画会糊成一团）；太大的缩到 2000
  if (long > 0 && long < minLongSide) {
    const k = minLongSide / long
    img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' })
  } else if (long > 2000) {
    const k = 2000 / long
    img = img.resize({ width: Math.round(width * k), height: Math.round(height * k), quality: 'best' })
  }
  return `data:image/png;base64,${img.toPNG().toString('base64')}`
}

export async function runGradeLab(jobPath: string): Promise<void> {
  const job = JSON.parse(fs.readFileSync(jobPath, 'utf8')) as LabJob
  fs.mkdirSync(job.out, { recursive: true })
  if (job.pipeline?.length) {
    // 整份卷子跑完整流程（不写库、不做 AI 分析）：把读出的题和判定写成 JSON，方便用真实 AI 回归
    const t0 = Date.now()
    const r = await runGradeDry(job.pipeline, path.join(job.out, 'work'), { signal: new AbortController().signal, onProgress: () => undefined })
    fs.writeFileSync(path.join(job.out, 'pipeline.json'), JSON.stringify({ ms: Date.now() - t0, ...r, counts: countItems(r.items) }, null, 2))
    process.stdout.write(`[lab] 流程跑完：${r.items.length} 道题，用时 ${Date.now() - t0}ms\n`)
    return
  }
  const cfg = loadConfig()
  const creds = visionCreds(cfg)
  if (!creds.key) throw new Error('测试数据目录里没有密钥')
  const model = job.model || cfg.vision_model
  const promptFile = job.prompt || path.join(app.getAppPath(), 'src/main/ai/prompts/p8_grade_read.system.txt')
  const system = fs.readFileSync(promptFile, 'utf8')
  const repeat = job.repeat ?? 1
  const tasks: Array<() => Promise<void>> = []
  for (const file of job.images ?? []) {
    for (let r = 0; r < repeat; r++) {
      tasks.push(async () => {
        const name = (path.basename(path.dirname(file)) === '原样' ? '原样-' : '') + path.basename(file).replace(/\.\w+$/, '') + (repeat > 1 ? `#${r + 1}` : '')
        const t0 = Date.now()
        try {
          const res = await chat({
            baseUrl: creds.baseUrl, apiKey: creds.key!, model,
            messages: [
              { role: 'system', content: system },
              { role: 'user', content: [{ type: 'text', text: '这是一页批改过的试卷，请按要求输出 JSON。' }, { type: 'image_url', image_url: { url: dataUrl(file, job.minSide ?? 1400) } }] }
            ],
            temperature: 0, maxTokens: 32768, jsonMode: true, timeoutMs: 240_000, maxRetries: 2
          })
          const parsed = extractJson(res.content)
          fs.writeFileSync(path.join(job.out, name + '.json'), JSON.stringify({ file, model, ms: Date.now() - t0, usage: res.usage, ok: parsed.ok, result: parsed.ok ? parsed.value : null, raw: parsed.ok ? undefined : res.content }, null, 2))
          process.stdout.write(`[lab] ${name} ${Date.now() - t0}ms ${parsed.ok ? 'ok' : 'JSON 解析失败'}\n`)
        } catch (e) {
          fs.writeFileSync(path.join(job.out, name + '.json'), JSON.stringify({ file, model, ms: Date.now() - t0, error: String((e as Error).message) }, null, 2))
          process.stdout.write(`[lab] ${name} 失败：${(e as Error).message}\n`)
        }
      })
    }
  }
  // 一组多张小图一次问完（逐题截图）：每张图前面加一行「图k：标签」
  for (const g of job.groups ?? []) {
    tasks.push(async () => {
      const t0 = Date.now()
      try {
        const content: Array<{ type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } }> = [{ type: 'text', text: `下面依次是 ${g.images.length} 张小图，每张是同一份批改过的试卷上的一道题。请按要求输出 JSON。` }]
        g.images.forEach((f, k) => {
          content.push({ type: 'text', text: `图${k + 1}：${g.labels[k] ?? ''}` })
          content.push({ type: 'image_url', image_url: { url: dataUrl(f, job.minSide ?? 700) } })
        })
        const res = await chat({
          baseUrl: creds.baseUrl, apiKey: creds.key!, model,
          messages: [{ role: 'system', content: system }, { role: 'user', content }],
          temperature: 0, maxTokens: 32768, jsonMode: true, timeoutMs: 240_000, maxRetries: 2
        })
        const parsed = extractJson(res.content)
        fs.writeFileSync(path.join(job.out, g.name + '.json'), JSON.stringify({ group: g, model, ms: Date.now() - t0, usage: res.usage, ok: parsed.ok, result: parsed.ok ? parsed.value : null, raw: parsed.ok ? undefined : res.content }, null, 2))
        process.stdout.write(`[lab] ${g.name} ${Date.now() - t0}ms ${parsed.ok ? 'ok' : 'JSON 解析失败'}\n`)
      } catch (e) {
        fs.writeFileSync(path.join(job.out, g.name + '.json'), JSON.stringify({ group: g, model, ms: Date.now() - t0, error: String((e as Error).message) }, null, 2))
        process.stdout.write(`[lab] ${g.name} 失败：${(e as Error).message}\n`)
      }
    })
  }
  // 并发 3
  let next = 0
  await Promise.all(Array.from({ length: 3 }, async () => { while (next < tasks.length) await tasks[next++]() }))
}
