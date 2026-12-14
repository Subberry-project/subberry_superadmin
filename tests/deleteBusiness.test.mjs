import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/services/deleteBusiness.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
})

function harness({ active = true, changed = false, mismatch = false, denied = false } = {}) {
  const db = {}
  const auth = { currentUser: { getIdTokenResult: async () => ({ claims: { role: 'Super Admin', isActive: active } }) } }
  const ref = (parent, ...parts) => ({ path: [parent.path, ...parts].filter(Boolean).join('/') })
  const selected = { id: 'selected', ref: ref(db, 'businesses', 'selected') }
  const committed = []
  const firestore = {
    doc: ref, collection: ref,
    snapshotEqual: (left, right) => !changed && left.ref.path === right.ref.path,
    getDocsFromServer: async (plans) => ({ docs: ['one', 'two'].map((key) => ({ ref: ref(plans, key) })) }),
    runTransaction: async (database, execute) => {
      assert.equal(database, db)
      const changes = []
      await execute({
        get: async (ref) => ({
          ref, exists: () => true,
          get: () => mismatch && ref.path.startsWith('bankdetails/') ? 'other' : selected.id,
        }),
        delete: (ref) => changes.push(ref.path),
      })
      if (denied) throw new Error('permission-denied')
      committed.push(...changes)
    },
  }
  const services = {}
  const modules = { './firebase': { auth, db }, 'firebase/firestore': firestore }
  new Function('require', 'exports', outputText)((key) => modules[key], services)
  return { remove: () => services.deleteBusiness(selected), committed }
}

test('business deletion targets only the selected profile, registration, verification, bank and plans', async () => {
  const { remove, committed } = harness()
  await remove()
  assert.deepEqual(committed.sort(), [
    'businesses/selected', 'business register/selected', 'Business details/selected', 'business kyc/selected',
    'bankdetails/selected', 'businesses/selected/private/application', 'businesses/selected/verification/payment',
    'businesses/selected/plans/one', 'businesses/selected/plans/two',
  ].sort())
})

test('business deletion aborts for stale, unauthorized or mismatched records', async () => {
  for (const [options, error] of [
    [{ active: false }, /active Super Admin/],
    [{ changed: true }, /changed or was removed/],
    [{ mismatch: true }, /different business/],
    [{ denied: true }, /permission-denied/],
  ]) {
    const { remove, committed } = harness(options)
    await assert.rejects(remove(), error)
    assert.deepEqual(committed, [])
  }
})
