import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createServer } from 'node:http'
import { test } from 'node:test'
import { deleteApp, initializeApp } from 'firebase/app'
import { getFirestore, terminate } from 'firebase/firestore'
import { connectFirestoreEmulator, doc, getFirestore as getWriteClient, setDoc } from 'firebase/firestore/lite'
import ts from 'typescript'
import { loadEnv } from 'vite'

test('the portal keeps Auth and Functions settings and targets Mumbai for Firestore reads and writes', async () => {
  const source = readFileSync(new URL('../src/services/firebase.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.env', 'env'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  })
  const modules = {
    'firebase/app': { initializeApp: (options) => initializeApp(options, 'portal-database-test') },
    'firebase/auth': { getAuth: (app) => ({ app }) },
    'firebase/firestore': { getFirestore },
    'firebase/functions': { getFunctions: (app, region) => ({ app, region }) },
  }
  const services = {}
  const env = loadEnv('test', process.cwd(), 'VITE_FIREBASE_')
  new Function('require', 'exports', 'env', outputText)((name) => modules[name], services, env)

  let commit
  const server = createServer(async (request, response) => {
    let body = ''
    for await (const chunk of request) body += chunk
    commit = { path: new URL(request.url, 'http://localhost').pathname, body: JSON.parse(body) }
    response.writeHead(200, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ writeResults: [{}] }))
  })

  try {
    const { projectId, database } = services.db.toJSON().databaseId
    assert.equal(projectId, 'my-first-flutter-app-26c8e')
    assert.equal(database, 'subberry-mumbai')
    assert.equal(services.auth.app, services.db.app)
    assert.equal(services.functions.app, services.db.app)
    assert.equal(services.functions.region, 'asia-south1')

    await new Promise((resolve, reject) => {
      server.once('error', reject)
      server.listen(0, '127.0.0.1', resolve)
    })
    const writeClient = getWriteClient(services.db.app, database)
    connectFirestoreEmulator(writeClient, '127.0.0.1', server.address().port)
    await setDoc(doc(writeClient, 'verification', 'routing-only'), { local: true })
    const resource = `projects/${projectId}/databases/${database}`
    assert.equal(commit.path, `/v1/${resource}/documents:commit`)
    assert.equal(commit.body.writes[0].update.name, `${resource}/documents/verification/routing-only`)
  } finally {
    server.closeAllConnections()
    await new Promise((resolve) => server.close(resolve))
    await terminate(services.db)
    await deleteApp(services.db.app)
  }
})
