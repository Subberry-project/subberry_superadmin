import { dateOf, recordText, registrationDate } from './liveRecords'

import type { LiveRecord } from './liveRecords'

type TransactionFields = Record<string, unknown>

export function transactionFields(record: LiveRecord): LiveRecord {
  const { details } = record
  return details && typeof details === 'object' && !Array.isArray(details) ? { ...details, ...record } : record
}

export function transactionText(record: TransactionFields, ...keys: string[]) {
  const { details } = record
  return recordText(record, ...keys) ||
    (details && typeof details === 'object' ? recordText(details, ...keys) : '')
}

export function transactionPaymentStatus(record: TransactionFields) {
  return transactionText(record, 'paymentStatus') || transactionText(record, 'status')
}

export function transactionDetailsLocation(transactionId: string) {
  return { pathname: '/transactions', search: new URLSearchParams({ transactionId }).toString() }
}

export function amountInRupees(record: TransactionFields, paiseFields: readonly string[], rupeeFields: readonly string[]) {
  for (const field of paiseFields) {
    const value = record[field]
    if (typeof value === 'number' && Number.isFinite(value)) return value / 100
  }
  for (const field of rupeeFields) {
    const value = record[field]
    if (typeof value === 'number' && Number.isFinite(value)) return value
  }
}

export function transactionAmount(record: TransactionFields) {
  return amountInRupees(record, ['finalAmountPaise', 'amountPaise'], ['finalAmountInr', 'amountInr', 'amount'])
}

export function formatTransactionAmount(amount: number | undefined, currency: unknown) {
  if (amount === undefined) return ''
  const code = typeof currency === 'string' && /^[a-z]{3}$/i.test(currency.trim()) ? currency.trim().toUpperCase() : 'INR'
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: code }).format(amount)
}

export function transactionDate(record: TransactionFields) {
  return registrationDate(record) ?? dateOf(record.transactionAt) ?? dateOf(record.paidAt) ?? dateOf(record.capturedAt)
}

export const transactionTabs = ['All Transactions', 'Memberships', 'Pay Bills'] as const
export const paymentFilters = ['Successful', 'Pending', 'Failed', 'Refunded'] as const

function normalized(value: string) {
  return value.toLowerCase().replace(/[^a-z0-9]/g, '')
}

export function transactionCategory(record: LiveRecord): 'Membership' | 'Pay Bill' | 'Subscriptions' | undefined {
  const tags = ['source', 'transactionType', 'type', 'category'].map((key) =>
    normalized(transactionText(record, key)).replace(/^subberry/, ''))
  if (tags.includes('membershipcheckout')) return 'Membership'
  if (tags.some((tag) => /^(paybill|billpayment|billpay|paybillcheckout|billcheckout|purchase|qrpayment)$/.test(tag))) return 'Pay Bill'
  if (tags.some((tag) => /^(subscription|subscriptions|subscriptionpayment|subscriptioncheckout|merchantsubscription|recurringsubscription|recurringpayment)$/.test(tag))) return 'Subscriptions'
  if (tags.some((tag) => /^(membership|membershippayment|membershippurchase|basicmembership|purchasemembership)$/.test(tag))) return 'Membership'
  if (record.billId || record.billAmountPaise != null || record.billAmountInr != null || record.purchaseItems) return 'Pay Bill'
  if (record.subscriptionId || record.razorpaySubscriptionId) return 'Subscriptions'
  if (record.membershipId || record.customerMembershipId) return 'Membership'
}

export function paymentGroup(status: string): typeof paymentFilters[number] | undefined {
  const key = normalized(status).replace(/^payment/, '')
  if (/^(refunded|fullyrefunded|partiallyrefunded|partialrefund)$/.test(key)) return 'Refunded'
  if (/^(failed|failure|rejected|declined|cancelled|canceled|expired|voided)$/.test(key)) return 'Failed'
  if (/^(pending|created|initiated|processing|authorized|authorised|awaitingpayment|inprogress)$/.test(key)) return 'Pending'
  if (/^(successful|succeeded|success|paid|captured|completed|settled)$/.test(key)) return 'Successful'
}

export function paymentDate(record: LiveRecord) {
  return dateOf(record.paidAt) ?? dateOf(record.capturedAt) ?? dateOf(record.paymentDate) ??
    dateOf(record.transactionAt) ?? registrationDate(record)
}

export const localDay = new Intl.DateTimeFormat('sv-SE', {
  year: 'numeric', month: '2-digit', day: '2-digit', timeZone: 'Asia/Kolkata',
})

export function matchesTab(record: LiveRecord, tab: typeof transactionTabs[number]) {
  return tab === 'All Transactions' || transactionCategory(record) === (tab === 'Memberships' ? 'Membership' : 'Pay Bill')
}

export function inPaymentRange(date: Date | undefined, from: string, to: string) {
  if (!from && !to) return true
  if (!date) return false
  const day = localDay.format(date)
  return (!from || day >= from) && (!to || day <= to)
}
