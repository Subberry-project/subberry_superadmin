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

function watchTestPlans(plans = [
  { id: 'loyalty', name: 'Purchase rewards', planType: 'purchaseMembership' },
  { id: 'monthly', name: 'Monthly membership', planId: 'monthly-checkout' },
]) {
  const listeners = new Map()
  const liveRecords = {
    recordText: (record, ...keys) => keys.map((key) => record[key]).find((value) => typeof value === 'string' && value.trim())?.trim() ?? '',
    watchRecords: (path, filters, update) => {
      assert.deepEqual(filters, [])
      listeners.set(path, update)
      return () => listeners.delete(path)
    },
  }
  const { watchMembershipPlans } = loadService('membershipPlans', {
    './liveRecords': liveRecords,
    './transactions': loadService('transactions', { './liveRecords': liveRecords }),
  })
  let feed
  const stop = watchMembershipPlans((next) => { feed = next })
  listeners.get('businesses')({ records: [{ id: 'store' }, { id: 'other-store' }] })
  listeners.get('businesses/store/plans')({ records: plans })
  listeners.get('businesses/other-store/plans')({ records: plans })

  return {
    publishPayments: (result) => listeners.get('transactions')(result),
    publishSubscriptions: (result) => listeners.get('subscriptions')(result),
    statuses: () => feed.plans.map(({ businessId, plan, paymentStatus }) => [businessId, plan.id, paymentStatus]),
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
