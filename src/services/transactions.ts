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
