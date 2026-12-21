import { dateOf, recordText, watchRecords } from './liveRecords'
import type { LiveFeed, LiveRecord } from './liveRecords'

import type { DocumentData } from 'firebase/firestore'

export function membershipExpiry(record: DocumentData) {
  return dateOf(record.expiryDate) ?? dateOf(record.expiresAt) ?? dateOf(record.expiryAt) ??
    dateOf(record.endDate) ?? dateOf(record.endsAt) ?? dateOf(record.currentPeriodEnd)
}

export function membershipActive(record: DocumentData) {
  const expiry = membershipExpiry(record)
  return String(record.status).toLowerCase() === 'active' && (!expiry || expiry.getTime() > Date.now())
}

export function customerMembershipStatus(feed?: LiveFeed) {
  const active = new Set(feed?.records?.filter(membershipActive).map((row) => row.customerId))
  return (customerId: string) => {
    if (active.has(customerId)) return 'Active'
    if (feed?.error) return 'Unavailable'
    return feed?.records ? 'Inactive' : 'Loading…'
  }
}

export function watchPurchasedMemberships(update: (feed: LiveFeed) => void) {
  return watchRecords('customerMemberships', [], (feed) =>
    update({ ...feed, records: feed.records?.map(normalizeMembership) }))
}

type Filters = Parameters<typeof watchRecords>[1]

export function normalizeMembership(record: LiveRecord): LiveRecord {
  const data = { ...record.details, ...record }
  const plan = data.plan ?? data.planSnapshot
  let status = recordText(data, 'membershipStatus', 'status', 'subscriptionStatus')
  if (!status && typeof data.isActive === 'boolean') {
    status = data.isActive ? 'active' : 'inactive'
  }
  return {
    ...data,
    customerId: recordText(data, 'customerId', 'customerUid'),
    businessId: recordText(data, 'businessId'),
    planId: recordText(data, 'planId', 'membershipPlanId') || (plan && recordText(plan, 'planId', 'id')),
    planName: recordText(data, 'planName', 'planTitle', 'membershipPlanName') ||
      (typeof plan === 'string' ? plan : plan && recordText(plan, 'name', 'title')),
    status,
    createdAt: data.createdAt ?? data.subscriptionDate ?? data.purchasedAt ?? data.joinedAt ?? data.startDate ?? data.startedAt,
  }
}

function references(row: LiveRecord) {
  const keys = [
    ['record', row.id], ['record', row.subscriptionId], ['record', row.customerMembershipId],
    ['subscription', row.razorpaySubscriptionId], ['payment', row.paymentId],
    ['payment', row.razorpayPaymentId], ['transaction', row.transactionId],
  ]
  return keys.flatMap(([kind, value]) => typeof value === 'string' && value.trim()
    ? [JSON.stringify([row.customerId, kind, value.trim()])] : [])
}

export function mergeMemberships(purchases: LiveRecord[], subscriptions: LiveRecord[]): LiveRecord[] {
  const saved = subscriptions.map(normalizeMembership)
  const lookup = new Map<string, LiveRecord[]>()
  for (const row of saved) {
    if (!row.customerId) continue
    for (const key of new Set(references(row))) {
      const matches = lookup.get(key) ?? []
      matches.push(row)
      lookup.set(key, matches)
    }
  }

  // Keep separate purchases of the same plan. Only reconcile explicit cross-collection links.
  const matched = new Set<LiveRecord>()
  const rows = purchases.map((source) => {
    const row = normalizeMembership(source)
    const candidates = new Set(references(row).flatMap((key) => lookup.get(key) ?? []).filter((other) =>
      (!row.businessId || !other.businessId || row.businessId === other.businessId) &&
      (!row.planId || !other.planId || row.planId === other.planId)))
    const previous = candidates.size === 1 ? [...candidates][0] : undefined
    if (previous) matched.add(previous)
    return {
      ...previous, ...row, membershipSource: 'customerMemberships',
      subscriptionId: row.subscriptionId || previous?.id,
      businessId: row.businessId || previous?.businessId,
      planId: row.planId || previous?.planId,
      planName: row.planName || previous?.planName,
      status: row.status || previous?.status,
      createdAt: row.createdAt ?? previous?.createdAt,
    }
  })
  return [...rows, ...saved.filter((row) => !matched.has(row)).map((row) => ({ ...row, membershipSource: 'subscriptions' }))]
}

export function watchMemberships(update: (feed: LiveFeed) => void, filters: Filters = []) {
  let purchases: LiveFeed | undefined
  let subscriptions: LiveFeed | undefined
  function publish() {
    if (!purchases || !subscriptions) return
    const error = [purchases.error, subscriptions.error].filter(Boolean).join(' / ') || undefined
    const records = !error || purchases.records?.length || subscriptions.records?.length
      ? mergeMemberships(purchases.records ?? [], subscriptions.records ?? []) : undefined
    update({ records, error })
  }
  const stopPurchases = watchRecords('customerMemberships', filters, (feed) => {
    purchases = feed
    publish()
  })
  const stopSubscriptions = watchRecords('subscriptions', filters, (feed) => {
    subscriptions = feed
    publish()
  })
  return () => {
    stopPurchases()
    stopSubscriptions()
  }
}
