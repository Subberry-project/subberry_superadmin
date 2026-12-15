import { paidAmount, refundedAmount } from './customerActivity'
import { recordText } from './liveRecords'
import type { LiveRecord } from './liveRecords'
import { formatTransactionAmount, localDay, paymentDate, paymentGroup, transactionCategory, transactionPaymentStatus } from './transactions'

export const periods = ['All Time', 'This Month', 'Last Month', 'Custom Date Range'] as const

export function monthRange(month: string) {
  const [year, number] = month.split('-').map(Number)
  const days = new Date(Date.UTC(year, number, 0)).getUTCDate()
  return { from: month + '-01', to: month + '-' + days }
}

export function reportMonths(now: Date) {
  const current = localDay.format(now).slice(0, 7)
  const [year, number] = current.split('-').map(Number)
  const previous = new Date(Date.UTC(year, number - 2, 1)).toISOString().slice(0, 7)
  return { current, previous }
}

// All amounts are accumulated as integer minor units. Refunds are attributed
// to the original payment and are never added to an already saved refund total.
export function netPayment(record: LiveRecord) {
  const status = transactionPaymentStatus(record)
  const overall = recordText(record, 'status')
  const states = [status, overall].map((s) => s.toLowerCase().replace(/[^a-z]/g, '').replace(/^payment/, ''))
  if (states.some((value) => ['refunded', 'fullyrefunded', 'reversed', 'chargeback', 'voided'].includes(value)) ||
      paymentGroup(overall) === 'Failed' || paymentGroup(status) === 'Failed' || paymentGroup(status) === 'Pending') return 0
  const partial = states.some((value) => ['partiallyrefunded', 'partialrefund'].includes(value))
  if (paymentGroup(status) !== 'Successful' && !partial) return 0
  const amount = paidAmount(record)
  const refund = refundedAmount(record)
  if (amount === undefined || amount < 0 || Number.isNaN(refund) || (partial && !refund) || (refund ?? 0) < 0) return undefined
  return Math.max(0, Math.round(amount * 100) - Math.round((refund ?? 0) * 100))
}

type Totals = { memberships: number; bills: number; total: number }
export function trendingBusinesses(businesses: LiveRecord[], transactions: LiveRecord[], start: Date, end: Date) {
  const customers = new Map<string, Set<string>>()
  for (const row of transactions) {
    const date = paymentDate(row)
    if (!date || date < start || date >= end) continue
    const category = transactionCategory(row)
    if (category !== 'Membership' && category !== 'Pay Bill') continue
    const businessId = recordText(row, 'businessId')
    const customerId = recordText(row, 'customerId', 'customerUid')
    if (!businessId || !customerId || (netPayment(row) ?? 0) <= 0) continue
    const buyers = customers.get(businessId) ?? new Set<string>()
    buyers.add(customerId)
    customers.set(businessId, buyers)
  }
  return businesses.flatMap((business) => {
    const count = customers.get(business.id)?.size
    return count ? [{ id: business.id, name: recordText(business, 'businessName', 'name') || business.id, count }] : []
  }).sort((a, b) => b.count - a.count || a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
}

export function paymentTotals(records: LiveRecord[]) {
  const currencies = new Map<string, Totals>()
  let incomplete = 0
  let other = false
  for (const record of records) {
    const amount = netPayment(record)
    if (amount === undefined) {
      incomplete++
      continue
    }
    const currency = recordText(record, 'currency').toUpperCase() || 'INR'
    const totals = currencies.get(currency) ?? { memberships: 0, bills: 0, total: 0 }
    const category = transactionCategory(record)
    if (category === 'Membership') totals.memberships += amount
    else if (category === 'Pay Bill') totals.bills += amount
    else if (amount > 0) other = true
    totals.total += amount
    currencies.set(currency, totals)
  }
  function format(field: keyof Totals) {
    if (incomplete) return 'Unavailable'
    return [...currencies].map(([currency, totals]) => formatTransactionAmount(totals[field] / 100, currency)).join(' / ') ||
      formatTransactionAmount(0, undefined)
  }
  return { memberships: format('memberships'), bills: format('bills'), total: format('total'), incomplete, other }
}

export function businessPayments(records: LiveRecord[], month: string) {
  const groups = new Map<string, LiveRecord[]>()
  let missingBusiness = 0
  for (const record of records) {
    const date = paymentDate(record)
    if (!date || !localDay.format(date).startsWith(month + '-')) continue
    const id = recordText(record, 'businessId')
    if (!id) {
      missingBusiness++
      continue
    }
    const rows = groups.get(id) ?? []
    rows.push(record)
    groups.set(id, rows)
  }
  const businesses = [...groups].map(([id, rows]) => ({
    id, rows, name: businessName(rows, id), ...paymentTotals(rows),
  })).sort((a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id))
  return { businesses, missingBusiness }
}

export function businessName(rows: LiveRecord[], id: string) {
  const named = rows.find((record) => recordText(record, 'businessName'))
  return named ? recordText(named, 'businessName') : id
}

export function businessPeriod(params: URLSearchParams) {
  const { current, previous } = reportMonths(new Date())
  const month = params.get('month')
  const selected = periods.find((period) => period === params.get('period')) ??
    (!month ? 'All Time' : month === current ? 'This Month' : month === previous ? 'Last Month' : 'Custom Date Range')
  if (selected === 'All Time') return { selected, from: '', to: '' }
  if (selected !== 'Custom Date Range') return { selected, ...monthRange(selected === 'This Month' ? current : previous) }
  const initial = month && !params.has('period') ? monthRange(month) : { from: '', to: '' }
  return { selected, from: params.get('from') ?? initial.from, to: params.get('to') ?? initial.to }
}

export function paymentCsv(groups: { id: string; name: string; rows: LiveRecord[] }[],
  details: (record: LiveRecord) => string[]) {
  const records = groups.flatMap(group => group.rows)
  const summary = ({ memberships, bills, total }: ReturnType<typeof paymentTotals>) => [memberships, bills, total]
  const lines = [
    ['Business ID', 'Business Name', 'Membership Payments', 'Pay Bills', 'Total Amount'],
    ...groups.map(group => [group.id, group.name, ...summary(paymentTotals(group.rows))]),
    ['', 'Cumulative Total', ...summary(paymentTotals(records))],
    [],
    ['Business ID', 'Business Name', 'Transaction ID', 'Date (IST)', 'Customer Name', 'Payment Type', 'Amount', 'Status', 'Net Payment'],
    ...groups.flatMap(group => group.rows.map(record => {
      const net = netPayment(record)
      return [group.id, group.name, ...details(record),
        net === undefined ? 'Unavailable' : formatTransactionAmount(net / 100, record.currency)]
    })),
  ]
  return lines.map(line => line.map(value => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
}
