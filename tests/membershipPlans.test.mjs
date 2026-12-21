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

function loadRewards() {
  const live = {
    recordText, dateOf: (value) => value, registrationDate: (record) => record.createdAt,
  }
  const modules = { './liveRecords': live, './transactions': loadService('transactions', { './liveRecords': live }) }
  return loadService('membershipRewards', { ...modules, './customerActivity': loadService('customerActivity', modules) })
}

const rewardPlan = {
  id: 'plan', minimumBillPaise: 100, maximumDiscountPercent: 20,
  rewardTerms: { annualSpendingTargetPaise: 12000, totalValueWeight: 60 },
}
const member = { id: 'membership', membershipSource: 'customerMemberships', customerId: 'customer', businessId: 'business', subscriptionDate: new Date('2025-01-01') }
const visit = (month, amountPaise = 1000) => ({
  id: String(month), membershipId: member.id, createdAt: new Date(Date.UTC(2025, month, 5)), amountPaise, status: 'paid',
})

test('plan allocation and increments reflect owner changes and distinguish zero from missing settings', () => {
  const { planRewards } = loadRewards()
  const original = planRewards(rewardPlan)
  assert.equal(original.spend.maximum, 12)
  assert.equal(original.loyalty.maximum, 8)
  assert.equal(original.spend.increment, 1)
  assert.equal(original.loyalty.increment, 8 / 12)
  const updated = planRewards({ maximumDiscountPercent: 15, rewardTerms: { totalValueWeight: 0 } })
  assert.equal(updated.spend.increment, 0)
  assert.equal(updated.loyalty.allocation, 100)
  assert.equal(updated.loyalty.increment, 1.25)
  assert.equal(planRewards({}).maximum, undefined)
  assert.equal(planRewards({ maximumDiscountPercent: 20 }).loyalty.increment, undefined)
  assert.equal(planRewards({ rewardTerms: { totalValueWeight: 101 } }).spend.allocation, undefined)
})

test('twelve cumulative checkpoints and twelve monthly levels cap the combined reward', () => {
  const { membershipRewards } = loadRewards()
  const visits = Array.from({ length: 14 }, (_, i) => visit(i))
  for (let i = 0; i <= visits.length; i++) {
    const { reward } = membershipRewards(rewardPlan, member, visits, Date.UTC(2025, Math.max(0, i - 1), i ? 12 : 1))
    assert.equal(reward.checkpoints, Math.min(i, 12))
    assert.equal(reward.loyalty, Math.min(i, 12))
    assert.equal(reward.spendReward, reward.checkpoints)
    assert.equal(reward.trend, i && i <= 12 ? 1 : 0)
    assert.ok(reward.discount <= 20)
    if (i >= 12) assert.equal(reward.discount, 20)
  }
})

test('monthly qualification is awarded once and missed months decrease only after closing in India', () => {
  const { membershipRewards, nextRewardMonth } = loadRewards()
  const plan = { ...rewardPlan, monthlyPurchaseRequirement: 2 }
  const visits = [visit(0, 99), visit(0, 100), visit(0, 100), visit(0, 100), visit(1, 100)]
  const at = (time) => membershipRewards(plan, member, visits, time).reward
  assert.equal(at(Date.UTC(2025, 0, 10)).loyalty, 1)
  const close = nextRewardMonth(Date.UTC(2025, 1, 10))
  assert.equal(close, Date.parse('2025-03-01T00:00:00+05:30'))
  assert.equal(at(close - 1).loyalty, 1)
  assert.equal(at(close - 1).trend, 0)
  assert.equal(at(close).loyalty, 0)
  assert.equal(at(close).trend, -1)
  assert.equal(at(nextRewardMonth(close)).trend, 0)
})

test('rewards exclude checkout fees, conflicts, refunds, failed payments and low bills', () => {
  const { membershipRewards, rewardActivity, memberActivity } = loadRewards()
  const rows = rewardActivity([visit(0), visit(0, 99), { ...visit(0), businessId: 'other' },
    { ...visit(0), source: 'subberry_membership_checkout' }, { ...visit(0), status: 'refunded' },
    { ...visit(0), status: 'failed' }, { ...visit(0), customerId: 'other' }, { ...visit(0), membershipId: 'other' }])
  assert.deepEqual(memberActivity(rows, { ...member, membershipSource: 'subscriptions' }), [])
  const result = membershipRewards(rewardPlan, member, memberActivity(rows, member), Date.UTC(2025, 0, 15))
  assert.equal(result.visits, 1)
  assert.equal(result.spending, 1000)
  assert.equal(result.reward.discount, 1.67)
})

test('saved progress replaces incomplete history without double counting and respects plan weights', () => {
  const { membershipRewards } = loadRewards()
  const saved = { ...member, completedVisits: 3, totalSpendingPaise: 6000, loyaltyLevel: 3, previousDiscount: 9 }
  const plan = { ...rewardPlan, rewardTerms: { ...rewardPlan.rewardTerms, totalValueWeight: 50 } }
  const { reward } = membershipRewards(plan, saved, [visit(0)], Date.UTC(2025, 0, 15))
  assert.deepEqual(reward, { checkpoints: 6, loyalty: 3, spendReward: 5, streakReward: 2.5, discount: 7.5, trend: -1 })
  assert.equal(membershipRewards({}, saved, [], Date.now()).reward, undefined)
  assert.equal(membershipRewards({}, member, [], Date.now()).reward.discount, 0)
})

test('customer tiers start at Bronze and advance using each plan’s saved steps', () => {
  const { membershipDetails } = loadService('customerActivity', { './liveRecords': { recordText, dateOf: value => value } })
  const plan = { tierVisits: { silver: 3, gold: 4 } }
  const tier = (row, livePlan) => membershipDetails(row, livePlan).tier
  assert.equal(tier({ completedVisits: 0 }), 'Bronze')
  assert.equal(tier({ completedVisits: 50, loyaltyLevel: 10 }), 'Bronze')
  assert.equal(tier({ completedVisits: 2, plan }), 'Bronze')
  assert.equal(tier({ completedVisits: 3, plan }), 'Silver')
  assert.equal(tier({ completedVisits: 6, plan }), 'Silver')
  assert.equal(tier({ completedVisits: 7, plan, currentTier: 'bronze' }), 'Gold')
  assert.equal(tier({ completedVisits: 7, plan }, { tierVisits: { silver: 5, gold: 5 } }), 'Silver')
  assert.equal(tier({ completedPurchases: 4 }, { tierPurchases: { silver: 2, gold: 2 } }), 'Gold')
  assert.equal(tier({ currentTier: 'silver' }), 'Silver')
  assert.equal(tier({ currentTier: { name: 'Gold' } }), 'Gold')
})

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

test('customer status requires one active unexpired membership and distinguishes missing feeds', () => {
  const { customerMembershipStatus } = loadService('customerMemberships', { './liveRecords': { dateOf: value => value } })
  const status = customerMembershipStatus({ records: [
    { customerId: 'a', status: 'active', expiryDate: new Date(0) },
    { customerId: 'a', status: 'Active', expiryDate: new Date(Date.now() + 60000) },
    { customerId: 'b', status: 'active', endDate: new Date(0) },
    { customerId: 'c', status: 'cancelled' },
  ] })
  assert.equal(status('a'), 'Active')
  assert.equal(status('b'), 'Inactive')
  assert.equal(status('c'), 'Inactive')
  assert.equal(status('no-memberships'), 'Inactive')
  assert.equal(customerMembershipStatus()('a'), 'Loading…')
  assert.equal(customerMembershipStatus({ error: 'permission-denied', records: [] })('a'), 'Unavailable')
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
