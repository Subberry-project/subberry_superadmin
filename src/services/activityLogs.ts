import { where } from 'firebase/firestore'
import {
  businessReviewStatus, firebaseError, isRemovedBusiness, loadApprovedBankSummary, watchBusinessPaymentVerification,
} from './businessApplications'
import { dateOf, matchesRegistration, recordText, registrationDate, registrationKey, watchRecords } from './liveRecords'
import type { LiveFeed, LiveRecord } from './liveRecords'

type Fields = Record<string, unknown>
export type ActivityEntry = {
  id: string
  section: 'business' | 'bank'
  businessName: string
  bankName: string
  added?: boolean
  status?: 'Approved' | 'Verified'
  date?: Date
}

export type ActivityFeed = { entries: ActivityEntry[]; loading: boolean; errors: string[] }

function nested(data: Fields, ...keys: string[]): Fields[] {
  return keys.flatMap((key) => {
    const value = data[key]
    return value && typeof value === 'object' && !Array.isArray(value) ? [value as Fields] : []
  })
}

function readFields(sources: Fields[]) {
  return (...keys: string[]) => sources.map((data) => recordText(data, ...keys)).find(Boolean) || ''
}

function approvalStatus(value: string) {
  if (/^verified$/i.test(value)) return 'Verified'
  if (/^approved$/i.test(value)) return 'Approved'
}

function bankDetails(data: Fields) {
  const sources = [...nested(data, 'bankVerification', 'bankReview', 'bankAccountVerification', 'bankAccountReview', 'bank'), data]
  const field = readFields(sources)
  const value = (...keys: string[]) => sources.flatMap((source) => keys.map((key) => source[key])).find((item) => item != null)
  const raw = field('bankReviewStatus', 'bankVerificationStatus', 'bankAccountStatus', 'reviewStatus', 'verificationStatus', 'status', 'decision')
  const verified = value('bankVerified', 'isBankVerified', 'bankAccountVerified', 'verified')
  const verifiedAt = dateOf(value('bankVerifiedAt', 'verifiedAt'))
  const approvedAt = dateOf(value('approvedAt'))
  const status: ActivityEntry['status'] | undefined = raw ? approvalStatus(raw) : verified === false ? undefined
    : verified === true || verifiedAt ? 'Verified' : approvedAt ? 'Approved' : undefined
  return {
    status,
    revision: field('registrationRevision'),
    date: dateOf(value('bankReviewedAt', 'reviewedAt', 'decidedAt')) ?? verifiedAt ?? approvedAt,
  }
}

function currentBusiness(record: LiveRecord) {
  return record.published === true && businessReviewStatus(record) === 'approved' &&
    !isRemovedBusiness(record) &&
    ![record.status, record.approvalStatus].some((status) => /^(suspended|inactive)$/i.test(String(status)))
}

export function watchActivityLogs(onFeed: (feed: ActivityFeed) => void) {
  let audit: LiveFeed | undefined
  let businesses: LiveFeed | undefined
  const subscriptions = new Map<string, { key: string; stop: () => void }>()
  type Payment = { payment?: Fields; error?: string }
  const payments = new Map<string, Payment>()
  type Summary = { loading: boolean; bankName?: string; error?: string }
  const summaries = new Map<string, Summary>()

  function summaryFor(id: string) {
    const cached = summaries.get(id)
    if (cached) return cached
    const result: Summary = { loading: true }
    summaries.set(id, result)
    void loadApprovedBankSummary(id).then((summary) => {
      result.bankName = summary?.bankName
    }).catch((error) => {
      result.error = firebaseError(error)
    }).finally(() => {
      result.loading = false
      if (summaries.get(id) === result) publish()
    })
    return result
  }

  function publish() {
    if (!audit || !businesses) return
    const active = new Map(businesses.records?.map((business) => [business.id, business]))
    const entries: ActivityEntry[] = []
    const logged = new Set<string>()
    const errors = new Set([audit.error, businesses.error].filter((error): error is string => Boolean(error)))
    const rowsByBusiness = new Map<string, ActivityEntry[]>()
    for (const record of audit.records ?? []) {
      const sources = [record, ...nested(record, 'details')]
      const field = readFields(sources)
      const id = field('businessId') || field('targetId', 'targetUid', 'entityId')
      const business = active.get(id)
      if (!business) continue
      const action = field('action', 'eventType', 'event').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ')
      const context = action + ' ' + field('category', 'entityType', 'targetType', 'type')
      if (/customer|subscription|plan|support|ticket|query/i.test(context)) continue
      const bank = /bank/i.test(context) || Boolean(field('bankReviewStatus', 'bankVerificationStatus', 'bankAccountStatus'))
      if (!bank && !(/business/i.test(context) && /registration|approval|review|verification|approved|verified/i.test(context))) continue
      const result = action.match(/\b(approved|verified|rejected|pending|suspended)$/i)?.[1]
      const status = approvalStatus(field('decision', 'newStatus') || result ||
        (bank ? field('bankReviewStatus', 'bankVerificationStatus', 'bankAccountStatus') : field('approvalStatus')) ||
        field('reviewStatus', 'status', 'verificationStatus'))
      if (!status) continue
      const section = bank ? 'bank' : 'business'
      const entry: ActivityEntry = {
        id: 'audit:' + record.id, section, bankName: '', status,
        businessName: recordText(business, 'businessName', 'name') || field('businessName', 'targetName'),
        date: sources.map((source) => dateOf(source.createdAt) ?? dateOf(source.timestamp) ?? dateOf(source.approvedAt) ?? dateOf(source.verifiedAt)).find(Boolean),
      }
      if (!matchesRegistration(business, field('registrationRevision'), entry.date)) continue
      const rows = rowsByBusiness.get(id) ?? []
      rows.push(entry)
      rowsByBusiness.set(id, rows)
      logged.add(section + ':' + id)
    }

    for (const [id, business] of active) {
      const businessName = recordText(business, 'businessName', 'name')
      const result = payments.get(id)
      const payment = result?.payment && bankDetails(result.payment)
      const bank = payment && matchesRegistration(business, payment.revision, payment.date) ? payment : undefined
      // A published business or historical audit event does not establish that
      // the current bank request has an approved summary.
      const summary = bank?.status && result?.payment?.accountSummaryAvailable !== false
        ? summaryFor(id) : undefined
      if (summary?.error) errors.add(summary.error)
      const bankName = summary?.bankName || ''
      for (const row of rowsByBusiness.get(id) ?? []) entries.push({ ...row, bankName })
      const created = registrationDate(business)
      if (created) entries.push({
        id: 'added:' + id, section: 'business', businessName, bankName, added: true, date: created,
      })
      if (result?.error) errors.add(result.error)
      if (!logged.has('business:' + id)) {
        entries.push({
          id: 'business:' + id, section: 'business', businessName, bankName,
          status: approvalStatus(recordText(business, 'status')) ?? approvalStatus(recordText(business, 'approvalStatus')) ?? 'Approved',
          date: [business.approvedAt, business.verifiedAt, business.publishedAt, business.reviewedAt]
            .map(dateOf).find((date) => date && matchesRegistration(business, '', date)),
        })
      }
      if (bank?.status && !logged.has('bank:' + id)) entries.push({
        id: 'bank:' + id, section: 'bank', businessName, bankName, status: bank.status, date: bank.date,
      })
    }
    const loading = payments.size < active.size || [...summaries.values()].some((summary) => summary.loading)
    onFeed({ entries, loading, errors: [...errors] })
  }

  const stopAudit = watchRecords('adminAuditLogs', [], (feed) => {
    audit = feed
    publish()
  })
  const stopBusinesses = watchRecords('businesses', [where('published', '==', true)], (feed) => {
    const records = feed.records?.filter(currentBusiness) ?? []
    businesses = { ...feed, records }
    const keys = new Map(records.map((record) => [record.id, registrationKey(record)]))
    for (const [id, { key, stop }] of subscriptions) {
      if (keys.get(id) === key) continue
      stop()
      subscriptions.delete(id)
      payments.delete(id)
      summaries.delete(id)
    }
    for (const [id, key] of keys) {
      if (subscriptions.has(id)) continue
      const stop = watchBusinessPaymentVerification(id, (result) => {
        if (payments.has(id)) summaries.delete(id)
        payments.set(id, result)
        publish()
      })
      subscriptions.set(id, { key, stop })
    }
    publish()
  })
  return () => {
    stopAudit()
    stopBusinesses()
    subscriptions.forEach(({ stop }) => stop())
    payments.clear()
    summaries.clear()
  }
}
