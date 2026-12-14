import { where } from 'firebase/firestore'
import { transactionFields } from './transactions'
import { watchRecords } from './liveRecords'
import { watchPurchasedMemberships } from './customerMemberships'
import type { LiveFeed, LiveRecord } from './liveRecords'

export type DashboardRecord = LiveRecord
export type DashboardFeed = LiveFeed

export function watchDashboardPeriod(start: Date, update: (key: string, feed: DashboardFeed) => void) {
  const stopMemberships = watchPurchasedMemberships((feed) => update('memberships', feed))
  const stopTransactions = watchRecords('transactions', [where('createdAt', '>=', start)], (feed) =>
    update('transactions', { ...feed, records: feed.records?.map(transactionFields) }))
  return () => {
    stopMemberships()
    stopTransactions()
  }
}
