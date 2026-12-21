import { useEffect, useState } from 'react'
import { where } from 'firebase/firestore'
import { recordText, registrationDate, watchRecords } from './services/liveRecords'
import type { LiveFeed } from './services/liveRecords'
import { watchMemberships } from './services/customerMemberships'
import { formatTransactionAmount, transactionAmount, transactionDate } from './services/transactions'

const sources = [
  { path: 'transactions', title: 'Transactions' },
  { path: 'memberships', title: 'Memberships' },
] as const

export function RelatedActivity({ field, documentId }: { field: 'customerId' | 'businessId'; documentId: string }) {
  const [feeds, setFeeds] = useState<Record<string, LiveFeed>>({})

  useEffect(() => {
    if (!documentId) return
    const filter = where(field, '==', documentId)
    const subscriptions = sources.map(({ path }) => {
      const update = (feed: LiveFeed) => setFeeds((current) => ({ ...current, [`${field}:${documentId}:${path}`]: feed }))
      return path === 'memberships' ? watchMemberships(update, [filter]) : watchRecords(path, [filter], update)
    })
    return () => subscriptions.forEach((unsubscribe) => unsubscribe())
  }, [field, documentId])

  if (!documentId) return null
  return <section className="approval-group">
    <h4>Related activity</h4>
    {sources.map(({ path, title }) => {
      const feed = feeds[`${field}:${documentId}:${path}`]
      const dateFor = path === 'transactions' ? transactionDate : registrationDate
      const rows = [...(feed?.records ?? [])].sort((a, b) =>
        (dateFor(b)?.getTime() ?? 0) - (dateFor(a)?.getTime() ?? 0))
      return <div key={path} className="record-activity-group">
        <h5>{title}</h5>
        {feed?.error ? <p role="alert">Could not load {title.toLowerCase()}. {feed.error}</p>
          : !feed ? <p role="status">Loading {title.toLowerCase()}…</p>
            : !rows.length ? <p>No linked {title.toLowerCase()}.</p>
              : <ul className="record-activity">
                {rows.map((row) => {
                  const label = recordText(row, 'planName', 'description', 'transactionId', 'subscriptionId') || row.id
                  const status = recordText(row, 'paymentStatus', 'status')
                  const date = dateFor(row)
                  const amount = path === 'transactions' ? formatTransactionAmount(transactionAmount(row), row.currency) : ''
                  return <li key={JSON.stringify([row.membershipSource, row.id])}>
                    <strong>{label}</strong>
                    {date && <span>{date.toLocaleString()}</span>}
                    {status && <span>{status}</span>}
                    {amount && <span>{amount}</span>}
                  </li>
                })}
              </ul>}
      </div>
    })}
  </section>
}
