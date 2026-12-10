const { test } = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const vm = require('node:vm')
const ts = require('typescript')
const code = ts.transpileModule(fs.readFileSync('lib/api.ts', 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText
const context = { exports: {}, require: () => ({}), process: { env: {} }, TextDecoder }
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
  assert.equal(events[0].message, 'café')
  assert.equal(events[1].stage, 'done')
})
test('SSE propagates the actual backend error', async () => {
  await assert.rejects(consume(response('event: error\ndata: {"message":"Failed","detail":"Quota exceeded"}\n\n'), () => {}), /Quota exceeded/)
})
test('SSE rejects a disconnected stream without a result', async () => {
  await assert.rejects(consume(response(': keep-alive\n\n'), () => {}), /without emitting/)
})
