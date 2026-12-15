import { paymentDate, transactionFields } from './transactions'
import { registrationDate, watchRecords } from './liveRecords'
import { watchPurchasedMemberships } from './customerMemberships'
import type { LiveFeed, LiveRecord } from './liveRecords'

export type DashboardRecord = LiveRecord
export type DashboardFeed = LiveFeed

export function watchDashboardPeriod(start: Date, update: (key: string, feed: DashboardFeed) => void) {
  const stopMemberships = watchPurchasedMemberships((feed) => update('memberships', feed))
  // Match the Transactions page feed. Orders may be created before they are
  // paid, and a compound date query requires indexes unavailable on this database.
  const stopTransactions = watchRecords('transactions', [], (feed) => {
    const records = feed.records?.map(transactionFields).filter((row) => {
      return [paymentDate(row), registrationDate(row)].some((date) => date && date >= start)
    })
    update('transactions', { ...feed, records })
  })
  return () => {
    stopMemberships()
    stopTransactions()
  }
}
