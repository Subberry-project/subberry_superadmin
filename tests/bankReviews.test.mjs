import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

const source = readFileSync(new URL('../src/services/businessApplications.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source.replaceAll('import.meta.env', '({})'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
})
const loadService = new Function('require', 'exports', outputText)

const star = {
  businessId: 'star-test-id',
  businessName: 'Star',
  reference: ' opaque/reference+v2= ',
}

function mockFirebase(responses, firestore = {}) {
  const functions = {}
  const calls = []
  const exports = {}
  const modules = {
    'firebase/app': {},
    'firebase/firestore': firestore,
    './firebase': { functions },
    'firebase/functions': {
      httpsCallable(client, name) {
        assert.equal(client, functions)
        return async (payload) => {
          assert.ok(Object.hasOwn(responses, name), `Unexpected callable ${name}`)
          calls.push([name, payload])
          if (responses[name] instanceof Error) throw responses[name]
          return { data: responses[name] }
        }
      },
    },
  }
  loadService((name) => modules[name], exports)
  return { ...exports, calls }
}

test('lists Star and loads bank details using the exact listed reference', async () => {
  const account = { accountHolderName: 'Test holder', bankName: 'Test bank', accountNumber: '0000000000', ifsc: 'TEST0000000' }
  const api = mockFirebase({
    listBusinessBankReviews: { reviews: [star] },
    loadBusinessBankReview: { businessId: star.businessId, reference: star.reference, account },
  })

  assert.deepEqual(await api.loadBusinessBankReviews(), [star])
  assert.deepEqual(await api.loadBusinessBankReview(star), account)
  assert.deepEqual(api.calls, [
    ['listBusinessBankReviews', {}],
    ['loadBusinessBankReview', { businessId: star.businessId, reference: star.reference }],
  ])
})

test('approved bank lookup sends only businessId and exposes only the saved summary fields', async () => {
  const accountSummary = {
    upiId: 'holder@example', bankName: 'Test bank', accountHolderName: 'Test holder',
    ifsc: 'TEST0000000', accountNumberLast4: '0012', accountNumber: '1234560012',
  }
  const api = mockFirebase({ loadBusinessBankReview: { businessId: star.businessId, accountSummary } })
  assert.deepEqual(await api.loadApprovedBankSummary(star.businessId), {
    upiId: accountSummary.upiId, bankName: accountSummary.bankName, accountHolderName: accountSummary.accountHolderName,
    ifsc: accountSummary.ifsc, last4: '0012',
  })
  assert.deepEqual(api.calls, [['loadBusinessBankReview', { businessId: star.businessId }]])
})

test('approved lookup accepts UPI alone and does not fall back to pending account details', async () => {
  const api = mockFirebase({ loadBusinessBankReview: { accountSummary: { upiId: 'holder@example' } } })
  assert.equal((await api.loadApprovedBankSummary(star.businessId)).upiId, 'holder@example')
  for (const accountSummary of [undefined, null, {}, { last4: '123456789' }]) {
    const older = mockFirebase({ loadBusinessBankReview: { accountSummary, account: { bankName: 'Pending' } } })
    assert.equal(await older.loadApprovedBankSummary(star.businessId), undefined)
  }
  const wrong = mockFirebase({ loadBusinessBankReview: { businessId: 'other' } })
  await assert.rejects(wrong.loadApprovedBankSummary(star.businessId), /different business/)
})

test('approved review failures are distinct from an older approval without saved fields', async () => {
  const failure = Object.assign(new Error('Lookup failed'), { code: 'functions/not-found' })
  for (const response of [failure, null, { success: false }, { accountSummary: [] }]) {
    const api = mockFirebase({ loadBusinessBankReview: response })
    await assert.rejects(api.loadApprovedBankSummary(star.businessId))
  }
  const api = mockFirebase({ loadBusinessBankReview: { status: 'verified', accountSummary: null } })
  assert.equal(await api.loadApprovedBankSummary(star.businessId), undefined)
})

test('distinguishes an empty bank review queue from a failed callable response', async () => {
  const empty = mockFirebase({ listBusinessBankReviews: { reviews: [] } })
  assert.deepEqual(await empty.loadBusinessBankReviews(), [])

  const failed = mockFirebase({ listBusinessBankReviews: { success: false, reviews: [] } })
  await assert.rejects(failed.loadBusinessBankReviews(), /could not load the bank verification queue/)
})

test('rejects a queue summary returned in place of the submitted account', async () => {
  const api = mockFirebase({ loadBusinessBankReview: star })
  await assert.rejects(api.loadBusinessBankReview(star), /did not return the submitted bank account/)
})

test('sends remarks only for rejection and preserves the exact reference on both decisions', async () => {
  const api = mockFirebase({ reviewBusinessBankAccount: { success: true, reference: star.reference } })
  const key = { businessId: star.businessId, reference: star.reference }

  await api.submitBusinessBankReview({ ...key, decision: 'approved' })
  await api.submitBusinessBankReview({ ...key, decision: 'rejected', remarks: 'Account holder mismatch.' })
  assert.deepEqual(api.calls, [
    ['reviewBusinessBankAccount', { ...key, decision: 'approved' }],
    ['reviewBusinessBankAccount', { ...key, decision: 'rejected', remarks: 'Account holder mismatch.' }],
  ])
})

test('rejects details and decision responses for a different review reference', async () => {
  const api = mockFirebase({
    loadBusinessBankReview: { reference: 'different' },
    reviewBusinessBankAccount: { reference: 'different' },
  })

  await assert.rejects(api.loadBusinessBankReview(star), /different bank review/)
  await assert.rejects(api.submitBusinessBankReview({ ...star, decision: 'approved' }), /did not confirm/)
})

test('business details receive the approved bank record independently of KYC and registration', () => {
  const listeners = new Map()
  const api = mockFirebase({}, {
    doc: (_db, ...parts) => ({ path: parts.join('/') }),
    onSnapshot: (ref, options, receive) => {
      assert.equal(options.includeMetadataChanges, true)
      listeners.set(ref.path, receive)
      return () => listeners.delete(ref.path)
    },
  })
  const updates = []
  const unsubscribe = api.watchSubmittedBusinessDetails(star.businessId, (record) => updates.push(record))
  const bankListener = listeners.get(`bankdetails/${star.businessId}`)
  const account = { accountHolderName: 'Test holder', accountNumber: '0000000000' }
  const snapshot = (hasPendingWrites) => ({
    metadata: { fromCache: false, hasPendingWrites },
    data: () => ({ account }),
    exists: () => true,
  })

  bankListener(snapshot(true))
  assert.equal(updates.length, 0)
  bankListener(snapshot(false))
  assert.deepEqual(updates.at(-1).bank, { account })
  assert.equal(updates.at(-1).bankLoading, false)
  assert.equal(updates.at(-1).loading, true)
  unsubscribe()
  assert.equal(listeners.size, 0)
})

test('business payment verification follows the live payment document and skips uncommitted updates', () => {
  let receive
  const api = mockFirebase({}, {
    doc: (_db, ...parts) => ({ path: parts.join('/') }),
    onSnapshot: (ref, options, listener) => {
      assert.equal(ref.path, `businesses/${star.businessId}/verification/payment`)
      assert.equal(options.includeMetadataChanges, true)
      receive = listener
      return () => { receive = undefined }
    },
  })
  const updates = []
  const unsubscribe = api.watchBusinessPaymentVerification(star.businessId, (state) => updates.push(state))
  const snapshot = (status, metadata = {}) => ({
    metadata: { fromCache: false, hasPendingWrites: false, ...metadata },
    data: () => ({ status }),
  })

  receive(snapshot('approved', { fromCache: true }))
  receive(snapshot('pending'))
  receive(snapshot('approved', { hasPendingWrites: true }))
  receive(snapshot('approved'))
  assert.deepEqual(updates, [{ payment: { status: 'pending' } }, { payment: { status: 'approved' } }])
  unsubscribe()
  assert.equal(receive, undefined)
})
