import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

test('live records time out without exposing cached data and recover on server confirmation', () => {
  const source = readFileSync(new URL('../src/services/liveRecords.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
  let receive, timeout
  const modules = {
    'firebase/firestore': {
      collection() {}, query() {},
      onSnapshot(_query, _options, next) {
        receive = next
        return () => {}
      },
    },
    './firebase': {},
    './businessApplications': {},
  }
  const service = {}
  new Function('require', 'exports', 'setTimeout', 'clearTimeout', outputText)(
    name => modules[name], service, fn => { timeout = fn }, () => { timeout = undefined })
  const results = []
  const stop = service.watchRecords('businesses', [], feed => results.push(feed))
  receive({ metadata: { fromCache: true }, docs: [] })
  assert.equal(results.length, 0)
  timeout()
  assert.match(results[0].error, /Retrying/)
  receive({ metadata: { fromCache: false }, docs: [{ id: 'one', data: () => ({}) }] })
  assert.deepEqual(results[1], { records: [{ id: 'one' }] })
  assert.equal(timeout, undefined)
  stop()
  service.watchRecords('businesses', [], () => {})()
  assert.equal(timeout, undefined)
})
