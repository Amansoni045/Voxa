import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'

const code = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const context = { exports: {}, require: () => ({}), process: { env: {} }, TextDecoder, URL, setTimeout, clearTimeout, AbortSignal, AbortController }
vm.runInNewContext(code, context)
const consume = context.exports.consumeSseStream
function response(text) {
  const bytes = new TextEncoder().encode(text)
  return new Response(new ReadableStream({
    start(controller) {
      for (const byte of bytes) controller.enqueue(Uint8Array.of(byte))
      controller.close()
    },
  }))
}
test('SSE preserves event names and UTF-8 across arbitrary network boundaries', async () => {
  const events = []
  const result = await consume(response(': keep-alive\n\nevent: progress\r\ndata: {"stage":"transcribing","message":"café"}\r\n\r\nevent: result\ndata: {"id":"ok"}\n\n'), event => events.push(event))
  assert.equal(result.id, 'ok')
  assert.equal(events.filter(event => !event.heartbeat)[0].message, 'café')
  assert.equal(events.filter(event => !event.heartbeat)[1].stage, 'done')
})
test('SSE propagates the actual backend error', async () => {
  await assert.rejects(consume(response('event: error\ndata: {"message":"Failed","detail":"Quota exceeded"}\n\n'), () => {}), /Quota exceeded/)
})
test('SSE rejects a disconnected stream without a result', async () => {
  await assert.rejects(consume(response(': keep-alive\n\n'), () => {}), /without emitting/)
})

test('SSE times out when a backend stops sending bytes', async () => {
  let cancelled = false
  const stalled = new Response(new ReadableStream({ cancel() { cancelled = true } }))
  await assert.rejects(consume(stalled, () => {}, { idleTimeoutMs: 20 }), /stopped sending updates/)
  assert.equal(cancelled, true)
})
test('SSE heartbeats confirm connectivity without advancing work', async () => {
  const events = []
  await consume(response('event: progress\ndata: {"stage":"transcribing","message":"Transcribing"}\n\n: keep-alive\n\nevent: result\ndata: {"id":"ok"}\n\n'), event => events.push(event))
  const beat = events.find(event => event.heartbeat)
  assert.equal(beat.stage, 'transcribing')
  assert.equal(beat.message, 'Transcribing')
})
test('SSE has a total deadline even when the stream is alive', async () => {
  const stalled = new Response(new ReadableStream({}))
  await assert.rejects(consume(stalled, () => {}, { idleTimeoutMs: 1000, totalTimeoutMs: 20 }), /time limit/)
})
test('readiness failure reports configuration errors without starting an upload', async () => {
  context.fetch = async () => new Response(JSON.stringify({status:'not_ready', errors:['GROQ_API_KEY is required']}), {status:503})
  const events = []
  await assert.rejects(context.exports.waitForBackend(event => events.push(event)), /GROQ_API_KEY/)
  assert.equal(events[0].stage, 'connecting')
})

test('wake-up checks retry a sleeping backend and confirm readiness', async () => {
  let attempts = 0
  const events = []
  const originalTimer = context.setTimeout
  context.setTimeout = (fn) => setTimeout(fn, 0)
  context.fetch = async () => {
    attempts++
    if (attempts === 1) throw new TypeError('Backend not responding yet')
    return new Response(JSON.stringify({status:'ready'}), {status:200})
  }
  try {
    await context.exports.waitForBackend(event => events.push(event))
    assert.equal(attempts, 2)
    assert.match(events[0].message, /wake-up request/)
    assert.match(events[0].detail, /Startup is not yet confirmed/)
    assert.ok(events.every(event => event.stage === 'connecting'))
  } finally { context.setTimeout = originalTimer }
})
test('wake-up attempts stop when the visitor leaves or cancels', async () => {
  const controller = new AbortController()
  controller.abort()
  let fetched = false
  context.fetch = async () => { fetched = true }
  await assert.rejects(context.exports.waitForBackend(() => {}, controller.signal), /aborted/)
  assert.equal(fetched, false)
})

test('hosted deployments reject missing, insecure, and loopback backend URLs', () => {
  const resolve = context.exports.getBackendApiUrl
  assert.throws(() => resolve(undefined, 'voxa-two-jade.vercel.app'), /no backend URL/)
  assert.throws(() => resolve('http://localhost:8000', 'voxa-two-jade.vercel.app'), /public HTTPS/)
  assert.throws(() => resolve('http://api.example.com', 'voxa-two-jade.vercel.app'), /public HTTPS/)
  assert.equal(resolve('https://api.example.com/', 'voxa-two-jade.vercel.app'), 'https://api.example.com')
  assert.equal(resolve(undefined, 'localhost'), 'http://localhost:8000')
})

test('wake-up waits through a hosting startup HTML page before readiness', async () => {
  let attempts = 0
  const originalTimer = context.setTimeout
  context.setTimeout = (fn) => setTimeout(fn, 0)
  context.fetch = async () => ++attempts === 1
    ? new Response('<html>Starting service</html>', {status:200})
    : new Response(JSON.stringify({status:'ready'}), {status:200})
  try {
    await context.exports.waitForBackend(() => {})
    assert.equal(attempts, 2)
  } finally { context.setTimeout = originalTimer }
})

test('readiness forwards youtubeProvider and live session steps match active pipeline', async () => {
  const events = []
  context.fetch = async () => new Response(JSON.stringify({ status: 'ready', youtube_provider: 'gemini' }), { status: 200 })
  await context.exports.waitForBackend(event => events.push(event))
  assert.equal(events.at(-1).youtubeProvider, 'gemini')

  const cardCode = ts.transpileModule(fs.readFileSync('components/processing/live-session-card.tsx', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.React },
  }).outputText
  const cardCtx = {
    exports: {},
    require: (id) => {
      if (id === 'react') return { useEffect: () => {}, useState: (v) => [v, () => {}] }
      if (id === 'framer-motion') return { motion: { div: 'div', span: 'span' } }
      if (id === 'react/jsx-runtime') return { jsx: () => null, jsxs: () => null }
      if (id === 'lucide-react') return { Check: () => null, Clock: () => null }
      if (id === '@/lib/content-helpers') return { getContentTypeBadge: (t) => t }
      return {}
    },
  }
  vm.runInNewContext(cardCode, cardCtx)
  const getSteps = cardCtx.exports.getProcessingSteps
  const formatDurationLabel = cardCtx.exports.formatDurationLabel

  assert.equal(formatDurationLabel(272), '4m 32s')
  assert.equal(formatDurationLabel(45), '45s')
  assert.equal(formatDurationLabel(undefined), 'Not reported')
  assert.equal(formatDurationLabel(undefined, true), 'Detecting...')

  const sseEvents = []
  await consume(response('event: progress\ndata: {"stage":"understanding","message":"Analyzing","metadata":{"duration_seconds":272,"title":"Demo"}}\n\nevent: result\ndata: {"id":"ok"}\n\n'), e => sseEvents.push(e))
  assert.equal(sseEvents[0].metadata.duration_seconds, 272)
  assert.equal(sseEvents[0].metadata.title, 'Demo')

  const geminiSteps = getSteps('youtube', 'gemini', 'understanding', ['connecting', 'uploading', 'understanding'])
  assert.deepEqual(Array.from(geminiSteps, s => s.id), ['connecting', 'uploading', 'understanding', 'generating_report'])

  const fallbackSteps = getSteps('youtube', null, 'understanding', ['connecting', 'uploading', 'understanding'])
  assert.deepEqual(Array.from(fallbackSteps, s => s.id), ['connecting', 'uploading', 'understanding', 'generating_report'])

  const downloadSteps = getSteps('youtube', 'download', 'preparing', ['connecting', 'uploading', 'preparing'])
  assert.deepEqual(Array.from(downloadSteps, s => s.id), ['connecting', 'uploading', 'preparing', 'transcribing', 'understanding', 'generating_report'])
})

test('parseActionItems handles single-newline lists and bulleted Task/Owner/Deadline fields', () => {
  const parserCode = ts.transpileModule(fs.readFileSync('lib/parsers.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const parserCtx = { exports: {} }
  vm.runInNewContext(parserCode, parserCtx)
  const parseActionItems = parserCtx.exports.parseActionItems

  const bulleted = parseActionItems('- Task: Publish notes\n- Owner: Maya\n- Deadline: Friday\n- Task: Share demo\n- Owner: Not specified')
  assert.equal(bulleted.length, 2)
  assert.deepEqual(
    JSON.parse(JSON.stringify(Array.from(bulleted, ({ task, owner, deadline }) => ({ task, owner: owner ?? null, deadline: deadline ?? null })))),
    [
      { task: 'Publish notes', owner: 'Maya', deadline: 'Friday' },
      { task: 'Share demo', owner: null, deadline: null },
    ]
  )

  const numbered = parseActionItems('1. Install dependencies\n2. Run the verification suite')
  assert.equal(numbered.length, 2)
  const taskId = id => parseActionItems('Task: Publish notes', id)[0].id
  assert.equal(taskId('one'), taskId('one'))
  assert.notEqual(taskId('one'), taskId('two'))
  assert.deepEqual(Array.from(numbered, i => i.task), ['Install dependencies', 'Run the verification suite'])
})

test('chat and section retry surface backend error details on screen', async () => {
  context.fetch = async () => new Response(JSON.stringify({ detail: 'The configured Groq model (old-model) is outdated, unsupported, or unavailable.' }), { status: 503 })
  await assert.rejects(context.exports.chatWithMeeting('id-1', 'Why?', 'transcript'), /old-model.*outdated/)
  await assert.rejects(context.exports.retryTranscriptSections('transcript'), /old-model.*outdated/)
})

test('SSE resolves immediately after receiving result even if stream stays open', async () => {
  let cancelled = false
  const openAfterResult = new Response(new ReadableStream({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: result\ndata: {"id":"done-1"}\n\n'))
    },
    cancel() {
      cancelled = true
    },
  }))
  const res = await consume(openAfterResult, () => {}, { idleTimeoutMs: 50, totalTimeoutMs: 100 })
  assert.equal(res.id, 'done-1')
  assert.equal(cancelled, true)
})

test('YouTube validation accepts supported video links and rejects other pages', () => {
  const code = ts.transpileModule(fs.readFileSync('lib/validation.ts', 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText
  const sandbox = { exports: {}, URL }
  vm.runInNewContext(code, sandbox)
  const { extractYoutubeId } = sandbox.exports
  for (const link of ['youtu.be/1aA1WGON49E?t=2', 'www.youtube.com/watch?v=1aA1WGON49E', 'm.youtube.com/shorts/1aA1WGON49E', 'youtube.com/live/1aA1WGON49E']) {
    assert.equal(extractYoutubeId('https://' + link), '1aA1WGON49E')
  }
  for (const link of ['https://youtube.com/', 'https://youtube.com.evil.test/watch?v=1aA1WGON49E', 'https://youtu.be/bad']) {
    assert.equal(extractYoutubeId(link), null)
  }
})
