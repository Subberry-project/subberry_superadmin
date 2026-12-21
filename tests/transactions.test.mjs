import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import ts from 'typescript'

function service(name, modules = {}) {
  const source = readFileSync(new URL('../src/services/' + name + '.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source.replaceAll('import.meta.env', '({})'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ESNext },
  })
  const exports = {}
  new Function('require', 'exports', outputText)((key) => modules[key], exports)
  return exports
}

const api = service('transactions', { './liveRecords': service('liveRecords') })
const modules = { './liveRecords': service('liveRecords'), './transactions': api }
const reports = service('paymentReports', { ...modules, './customerActivity': service('customerActivity', modules) })

test('trending counts unique paying customers per business across both payment types without a row limit', () => {
  const start = new Date('2026-12-01')
  const end = new Date('2027-01-01')
  const businesses = Array.from({ length: 8 }, (_, i) => ({ id: String(i), name: 'Shop ' + i }))
  const payment = { source: 'subberry_membership_checkout', customerId: 'buyer', businessId: '6',
    status: 'successful', finalAmountPaise: 1000, paidAt: start, createdAt: new Date('2026-11-01') }
  const bill = { ...payment, source: 'pay_bill' }
  const rows = [
    ...businesses.slice(0, 7).map(({ id }) => ({ ...payment, businessId: id })),
    payment, bill, { ...bill, customerId: 'second', amountRefundedPaise: 500 },
    { ...bill, customerId: 'third', status: 'pending' },
    { ...bill, customerId: 'fourth', status: 'failed' },
    { ...bill, customerId: 'fifth', paidAt: end },
    { ...bill, customerId: 'sixth', amountRefundedPaise: 1000 },
    { ...payment, customerId: '' }, { ...payment, businessId: 'removed' },
    { ...payment, businessId: '7', source: 'merchant_subscription' },
  ]
  const ranks = reports.trendingBusinesses(businesses, rows, start, end)
  assert.equal(ranks.length, 7)
  assert.deepEqual(ranks[0], { id: '6', name: 'Shop 6', count: 2 })
  assert.ok(ranks.slice(1).every(({ count }) => count === 1))
  assert.deepEqual(reports.trendingBusinesses(businesses, rows, new Date('2026-12-02'), end), [])
})

test('reports net successful payments once, including partial refunds and excluding reversals', () => {
  const payment = { type: 'membership_purchase', status: 'successful', finalAmountPaise: 12550 }
  const refund = { status: 'processed', amountPaise: 2500 }
  const partial = { ...payment, status: 'partially_refunded', amountRefundedPaise: 2500, refunds: [refund] }
  assert.equal(reports.netPayment(partial), 10050)
  assert.equal(reports.netPayment({ ...payment, refunds: [refund, { status: 'pending', amountPaise: 25 }] }), 10050)
  assert.equal(reports.netPayment({ ...payment, amountRefundedPaise: 12550 }), 0)
  assert.equal(reports.netPayment({ ...payment, status: 'partially_refunded' }), undefined)
  for (const status of ['failed', 'pending', 'refunded', 'chargeback', 'reversed']) {
    assert.equal(reports.netPayment({ ...payment, status }), 0)
  }
  const rows = [partial, { ...payment, type: 'pay_bill' }, { ...payment, status: 'failed' }]
  const totals = reports.paymentTotals(rows)
  assert.equal(totals.memberships, api.formatTransactionAmount(100.5, 'INR'))
  assert.equal(totals.bills, api.formatTransactionAmount(125.5, 'INR'))
  assert.equal(totals.total, api.formatTransactionAmount(226, 'INR'))
})

test('payment CSV includes every filtered row and net totals, escaping spreadsheet cells', () => {
  const rows = Array.from({ length: 26 }, (_, i) => ({
    id: String(i), businessId: 'a', businessName: '=Store, "A"', createdAt: new Date('2026-12-03'),
    type: 'pay_bill', status: i ? 'paid' : 'refunded', amountPaise: 500,
  }))
  const { businesses } = reports.businessPayments([...rows,
    { ...rows[1], id: 'excluded', createdAt: new Date('2026-11-01') }], '2026-12')
  const csv = reports.paymentCsv(businesses, row => [row.id, '', '', row.type, '', row.status])
  const lines = csv.split('\r\n')
  assert.equal(lines.length, 31)
  assert.ok(lines[2].endsWith('"' + api.formatTransactionAmount(125, 'INR') + '"'))
  assert.ok(lines.at(-1).includes(`"'=Store, ""A""","25"`))
  assert.ok(!csv.includes('excluded'))
})

test('business groups are isolated by ID and month, including India midnight', () => {
  const row = { businessName: 'Store', businessId: 'a', type: 'pay_bill', status: 'paid',
    amountPaise: 500, createdAt: new Date('2026-11-30T18:30:00Z') }
  const { businesses, missingBusiness } = reports.businessPayments([
    row, { ...row, businessId: 'b' }, { ...row, businessId: undefined },
    { ...row, createdAt: new Date('2026-11-30T18:29:59Z') },
  ], '2026-12')
  assert.equal(missingBusiness, 1)
  assert.deepEqual(businesses.map(b => b.id), ['a', 'b'])
  assert.equal(businesses[0].total, reports.paymentTotals([row]).total)
  assert.deepEqual(reports.reportMonths(new Date('2026-12-31T18:30:00Z')), { current: '2027-01', previous: '2026-12' })
  assert.deepEqual(reports.monthRange('2024-02'), { from: '2024-02-01', to: '2024-02-29' })
  assert.deepEqual(reports.businessPeriod(new URLSearchParams('period=All+Time&month=2024-02')), { selected: 'All Time', from: '', to: '' })
})

test('All Transactions includes every record and each payment tab selects its own type', () => {
  assert.deepEqual(api.transactionTabs, ['All Transactions', 'Memberships', 'Pay Bills'])
  assert.equal(api.matchesTab({ type: 'unknown' }, 'All Transactions'), true)
  assert.equal(api.matchesTab({ type: 'membership_purchase' }, 'Memberships'), true)
  assert.equal(api.matchesTab({ type: 'pay_bill' }, 'Pay Bills'), true)
  assert.equal(api.matchesTab({ type: 'pay_bill' }, 'Memberships'), false)
  assert.equal(api.transactionCategory({ source: 'subberry_membership_checkout', subscriptionId: 'legacy' }), 'Membership')
  assert.equal(api.transactionCategory({ details: { transactionType: 'payBill', membershipId: 'member' } }), 'Pay Bill')
  assert.equal(api.transactionCategory({ type: 'merchant_subscription', billAmountPaise: 100 }), 'Subscriptions')
  assert.equal(api.transactionCategory({ source: 'subberry_subscription_checkout' }), 'Subscriptions')
  assert.equal(api.transactionCategory({ type: 'unknown' }), undefined)
})

test('payment filters group equivalent states and keep refunds separate', () => {
  for (const status of ['payment_completed', 'captured', 'paid', 'success']) assert.equal(api.paymentGroup(status), 'Successful')
  assert.equal(api.paymentGroup('processing'), 'Pending')
  assert.equal(api.paymentGroup('declined'), 'Failed')
  assert.equal(api.paymentGroup('partially_refunded'), 'Refunded')
  assert.equal(api.paymentGroup('refunded'), 'Refunded')
  assert.equal(api.paymentGroup(''), undefined)
})

test('payment date takes priority over creation time and the range includes both India calendar days', () => {
  const first = new Date('2026-12-13T18:30:00Z')
  const last = new Date('2026-12-15T18:29:59.999Z')
  const matches = (value) => api.inPaymentRange(value, '2026-12-14', '2026-12-15')
  assert.equal(api.paymentDate({ createdAt: first, paidAt: last }), last)
  assert.equal(matches(first), true)
  assert.equal(matches(last), true)
  assert.equal(matches(new Date(+first - 1)), false)
  assert.equal(matches(new Date(+last + 1)), false)
  assert.equal(matches(undefined), false)
  assert.equal(api.inPaymentRange(undefined, '', ''), true)
})
