const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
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
