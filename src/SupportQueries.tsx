import { useEffect, useState } from 'react'
import { recordText, registrationDate, supportCollections, watchRecords } from './services/liveRecords'
import type { LiveFeed } from './services/liveRecords'

export function SupportQueries({ kind }: { kind: 'customer' | 'business' }) {
  const collection = supportCollections[kind]
  const [feed, setFeed] = useState<LiveFeed>()
  useEffect(() => collection ? watchRecords(collection, [], setFeed) : undefined, [collection])

  if (!collection) return <p role="status">The Firebase collection for {kind} queries is not configured.</p>
  if (!feed) return <p role="status">Loading {kind} queries…</p>
  if (feed.error) return <p role="alert">Could not load {kind} queries. {feed.error}</p>
  if (!feed.records?.length) return <p>No {kind} queries in Firebase.</p>

  const records = [...feed.records].sort((a, b) =>
    (registrationDate(b)?.getTime() ?? 0) - (registrationDate(a)?.getTime() ?? 0))
  return <ul className="approval-list" aria-label={`${kind} queries`}>
    {records.map((item) => {
      const status = recordText(item, 'status')
      const date = registrationDate(item)
      const fields = [
        ['Message', recordText(item, 'message', 'description', 'query', 'body')],
        ['Email address', recordText(item, 'email', 'contactEmail')],
        [kind === 'customer' ? 'Customer ID' : 'Business ID', recordText(item, kind === 'customer' ? 'customerId' : 'businessId', 'userId')],
      ]
      return <li key={item.id}>
        <div className="approval-heading">
          <div><h3>{recordText(item, 'subject', 'title') || item.id}</h3>
            {date && <small>{date.toLocaleString()}</small>}</div>
          {status && <span className="approval-status">{status}</span>}
        </div>
        <div className="approval-groups"><div className="approval-group"><dl className="approval-details">
          {fields.map(([label, value]) => value ? <div key={label}><dt>{label}</dt><dd>{value}</dd></div> : null)}
        </dl></div></div>
      </li>
    })}
  </ul>
}
