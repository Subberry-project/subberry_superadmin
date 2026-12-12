import { where } from 'firebase/firestore'
import type { DocumentData } from 'firebase/firestore'
import { watchRecords } from './liveRecords'
import type { LiveFeed } from './liveRecords'

export type DashboardRecord = DocumentData
export type DashboardFeed = LiveFeed

export function watchDashboardPeriod(start: Date, update: (key: string, feed: DashboardFeed) => void) {
  const sources = [
    ['subscriptions', [where('createdAt', '>=', start)]],
    ['transactions', [where('createdAt', '>=', start)]],
  ] as const

  const subscriptions = sources.map(([path, filters]) => watchRecords(path, [...filters], (feed) => update(path, feed)))
  return () => subscriptions.forEach((unsubscribe) => unsubscribe())
}
