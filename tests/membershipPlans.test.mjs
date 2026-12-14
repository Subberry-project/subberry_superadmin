import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

function loadService(file, modules) {
  const source = readFileSync(new URL(`../src/services/${file}.ts`, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  })
  const exports = {}
  new Function('require', 'exports', outputText)((name) => modules[name], exports)
  return exports
}

const recordText = (record, ...keys) => keys.map((key) => record[key]).find((value) => typeof value === 'string' && value.trim())?.trim() ?? ''

test('checkout receipts use the exact membership ID and open the transaction document', () => {
  const live = { recordText, watchRecords: (path, filters) => ({ path, filters }) }
  const transactions = loadService('transactions', { './liveRecords': live })
  const api = loadService('customerActivity', {
    './liveRecords': live, './transactions': transactions, 'firebase/firestore': { where: (...args) => args },
    './firebase': {}, './businessApplications': {}, './customerMemberships': {},
  })
  const source = 'subberry_membership_checkout'
  assert.deepEqual(api.watchMembershipReceipts(() => {}), { path: 'transactions', filters: [['source', '==', source]] })
  const member = { id: 'm', businessId: 'b', customerId: 'c' }
  const paid = { ...member, id: 'a+b', membershipId: 'm', status: 'paid', source }
  const result = api.membershipReceipts([member], [paid, { ...paid, id: 'second' },
    { ...paid, source: 'other' }, { ...paid, customerId: 'other' }, { ...paid, businessId: 'other' },
    { ...paid, membershipId: 'other' }, { ...paid, status: 'pending' }, { ...paid, status: 'refunded' }])
  assert.deepEqual(result.get('m').map(row => row.id), ['a+b', 'second'])
  assert.equal(transactions.transactionDetailsLocation(result.get('m')[0].id).search, 'transactionId=a%2Bb')
  assert.equal(api.membershipReceipts([{ ...member, membershipSource: 'subscriptions' }], [paid]).size, 0)
})

test('only optional portal email and mobile populate customer contact fields', () => {
  const api = loadService('customerProfiles', {
    './liveRecords': { recordText, registrationDate: () => undefined, dateOf: () => undefined },
    'firebase/firestore': {}, './firebase': {}, './businessApplications': {},
  })
  const saved = { record: { id: 'c', email: 'old@example.invalid', mobile: 'old' } }
  const blank = api.resolveCustomer({ id: 'c', phone: 'old' }, saved).customer
  assert.equal(blank.email, '')
  assert.equal(blank.phone, '')
  const profile = { id: 'c', mobile: '0123', email: 'current@example.invalid' }
  const current = api.resolveCustomer(profile, saved).customer
  assert.equal(current.email, profile.email)
  assert.equal(current.phone, profile.mobile)
})

test('individual memberships use purchase documents, preserve IDs and distinguish read errors', () => {
  let receive
  const api = loadService('customerMemberships', { './liveRecords': {
    recordText, dateOf: (value) => value,
    watchRecords(path, filters, listener) {
      assert.equal(path, 'customerMemberships')
      assert.deepEqual(filters, [])
      receive = listener
      return () => { receive = undefined }
    },
  } })
  let feed
  const stop = api.watchPurchasedMemberships((next) => { feed = next })
  receive({ records: [] })
  assert.deepEqual(feed.records, [])
  const subscriptionDate = new Date(0)
  receive({ records: [{ id: 'membership', customerId: 'buyer', businessId: 'shop',
    plan: { name: 'Annual' }, status: 'active', subscriptionDate, expiryDate: new Date(1) }] })
  const [row] = feed.records
  assert.equal(row.id, 'membership')
  assert.equal(row.planName, 'Annual')
  assert.equal(row.createdAt, subscriptionDate)
  assert.equal(api.membershipActive(row), false)
  assert.equal(api.membershipActive({ ...row, expiryDate: new Date(Date.now() + 60000) }), true)
  receive({ error: 'permission-denied' })
  assert.equal(feed.error, 'permission-denied')
  assert.equal(feed.records, undefined)
  stop()
  assert.equal(receive, undefined)
})

test('the combined feed uses purchased plan snapshots, keeps renewals and isolates customers', () => {
  const { mergeMemberships } = loadService('customerMemberships', { './liveRecords': { recordText } })
  const first = { id: 'first', customerId: 'buyer', businessId: 'store', subscriptionId: 'legacy',
    plan: { id: 'plan', name: 'Saved plan' }, status: 'active', subscriptionDate: new Date(), currentDiscount: 0 }
  const renewal = { ...first, id: 'second', subscriptionId: undefined }
  const legacy = { id: 'legacy', customerId: 'buyer', businessId: 'store', planId: 'plan', status: 'expired' }
  const rows = mergeMemberships([first, renewal], [legacy, { ...legacy, id: 'second', customerId: 'another' }])
  assert.equal(rows.length, 3)
  assert.equal(rows[0].planName, first.plan.name)
  assert.equal(rows[0].createdAt, first.subscriptionDate)
  assert.equal(rows[0].currentDiscount, 0)
  assert.equal(rows[0].status, 'active')
  assert.equal(rows.filter((row) => row.customerId === 'buyer').length, 2)
})

function watchTestPlans(plans = [
  { id: 'loyalty', name: 'Purchase rewards', planType: 'purchaseMembership' },
  { id: 'monthly', name: 'Monthly membership', planId: 'monthly-checkout' },
]) {
  const listeners = new Map()
  const liveRecords = {
    recordText,
    watchRecords: (path, filters, update) => {
      assert.deepEqual(filters, [])
      listeners.set(path, update)
      return () => listeners.delete(path)
    },
  }
  const { watchMembershipPlans } = loadService('membershipPlans', {
    './customerMemberships': loadService('customerMemberships', { './liveRecords': liveRecords }),
    './businessApplications': { isRemovedBusiness: (record) => record.removed === true },
    './liveRecords': liveRecords,
    './transactions': loadService('transactions', { './liveRecords': liveRecords }),
  })
  let feed
  const stop = watchMembershipPlans((next) => { feed = next })
  listeners.get('customerMemberships')({ records: [] })
  listeners.get('businesses')({ records: [{ id: 'store' }, { id: 'other-store' }] })
  listeners.get('businesses/store/plans')({ records: plans })
  listeners.get('businesses/other-store/plans')({ records: plans })

  return {
    publishPayments: (result) => listeners.get('transactions')(result),
    publishSubscriptions: (result) => listeners.get('subscriptions')(result),
    publishMemberships: (result) => listeners.get('customerMemberships')(result),
    statuses: () => feed.plans.map(({ businessId, plan, paymentStatus }) => [businessId, plan.id, paymentStatus]),
    members: () => feed.plans.map(({ members }) => members),
    stop: () => {
      stop()
      assert.equal(listeners.size, 0)
    },
  }
}

const purchase = {
  id: 'receipt', businessId: 'store', customerId: 'buyer', finalAmountPaise: 25000,
  paymentVerificationStatus: 'verified', status: 'Payment Completed',
}

test('purchased memberships alone populate the matching plan and merge with legacy subscriptions', () => {
  const { publishPayments, publishMemberships, publishSubscriptions, members, statuses, stop } = watchTestPlans()
  const membership = { id: 'membership', customerId: 'buyer', businessId: 'store', planId: 'monthly', status: 'active' }
  publishPayments({ records: [] })
  publishSubscriptions({ records: [] })
  publishMemberships({ records: [membership] })
  assert.deepEqual(members(), [0, 1, 0, 0])
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])
  publishSubscriptions({ records: [membership] })
  assert.deepEqual(members(), [0, 1, 0, 0])
  publishSubscriptions({ error: 'Unavailable' })
  assert.equal(members()[1], 1)
  stop()
})

test('member counts deduplicate customers per plan and update when linked records change', () => {
  const { publishPayments, publishSubscriptions, members, stop } = watchTestPlans()
  publishPayments({ records: [purchase, { ...purchase, id: 'renewal' }] })
  assert.ok(members().every((count) => count === undefined))
  const subscription = { id: 'sub', customerId: purchase.customerId, businessId: purchase.businessId, planId: 'monthly-checkout' }
  publishSubscriptions({ records: [subscription, { id: 'repeat', details: subscription }] })
  assert.deepEqual(members(), [1, 1, 0, 0])
  publishPayments({ records: [{ ...purchase, planId: 'monthly' }] })
  assert.deepEqual(members(), [0, 1, 0, 0])
  publishSubscriptions({ records: [{ ...subscription, businessId: 'other-store' }] })
  assert.deepEqual(members(), [0, 1, 0, 1])
  publishSubscriptions({ error: 'Unavailable' })
  assert.ok(members().every((count) => count === undefined))
  stop()
})

test('a completed live purchase without a plan ID activates purchase memberships only for its business', () => {
  const { publishPayments, statuses, stop } = watchTestPlans()
  assert.ok(statuses().every(([, , status]) => status === 'checking'))

  publishPayments({ records: [{ ...purchase, paymentStatus: 'pending' }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))

  publishPayments({ records: [{
    id: 'receipt', businessId: 'store', status: 'pending', paymentStatus: 'completed', paymentVerificationStatus: 'pending',
  }] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'loyalty', 'active']])

  publishPayments({ records: [
    { ...purchase, amountRefundedPaise: 25000 },
    { ...purchase, id: 'unlinked-subscription', type: 'merchant_subscription' },
    { ...purchase, id: 'failed-payment', paymentStatus: 'failed' },
    { ...purchase, id: 'refunded-payment', status: 'refunded', paymentStatus: 'completed' },
  ] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))
  stop()
})

test('subscription payments require the matching business and plan', () => {
  const { publishPayments, statuses, stop } = watchTestPlans()
  publishPayments({ records: [{ ...purchase, type: 'merchant_subscription', planId: 'monthly-checkout', status: 'captured' }] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])

  publishPayments({ records: [{ ...purchase, planName: 'monthly membership', status: 'paid' }] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])

  publishPayments({ records: [{ ...purchase, planId: 'other-plan', planName: 'monthly membership', status: 'paid' }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))

  publishPayments({ error: 'Transactions are unavailable' })
  assert.ok(statuses().every(([, , status]) => status === 'unavailable'))
  stop()
})

test('a shared plan name never attaches a payment to multiple plans', () => {
  const { publishPayments, statuses, stop } = watchTestPlans([
    { id: 'plan-1', name: 'Monthly membership' },
    { id: 'plan-2', name: 'Monthly membership' },
  ])

  publishPayments({ records: [{ ...purchase, planName: 'Monthly membership' }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))
  stop()
})

test('the successful status and plan reference can be stored in transaction details', () => {
  const { publishPayments, statuses, stop } = watchTestPlans()
  const payment = {
    id: 'payment-details',
    status: 'pending',
    details: { businessId: 'store', planId: 'monthly-checkout', paymentStatus: 'PaymentSuccessful' },
  }
  publishPayments({ records: [payment] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])

  publishPayments({ records: [{ ...payment, details: { ...payment.details, amountRefundedPaise: 25000 } }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))
  stop()
})

test('a payment can resolve its plan through the subscription that recorded the same payment', () => {
  const { publishPayments, publishSubscriptions, statuses, stop } = watchTestPlans()
  const payment = {
    ...purchase, id: 'pay_current', subscriptionId: 'customer-membership', paymentStatus: 'successful',
  }
  const subscription = {
    id: 'customer-membership', businessId: 'store', planId: 'monthly-checkout', lastPaymentId: 'pay_current',
  }
  publishPayments({ records: [payment] })
  assert.ok(statuses().some(([businessId, , status]) => businessId === 'store' && status === 'checking'))

  publishSubscriptions({ records: [subscription] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])

  publishSubscriptions({ records: [{ ...subscription, lastPaymentId: 'pay_new_plan' }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))
  publishSubscriptions({ records: [{ ...subscription, businessId: 'other-store' }] })
  assert.ok(statuses().every(([, , status]) => status === 'inactive'))
  stop()
})

test('a successful transaction can identify the plan by its saved provider reference', () => {
  const { publishPayments, statuses, stop } = watchTestPlans([
    { id: 'monthly', razorpayPlanId: 'plan_monthly' },
    { id: 'weekly' },
  ])
  publishPayments({ records: [{
    ...purchase, paymentStatus: 'successful', planId: 'old-plan-id', razorpayPlanId: 'plan_monthly',
  }] })
  assert.deepEqual(statuses().filter(([, , status]) => status === 'active'), [['store', 'monthly', 'active']])
  stop()
})
