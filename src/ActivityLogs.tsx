import { useEffect, useId, useState } from 'react'
import { watchActivityLogs } from './services/activityLogs'
import type { ActivityEntry, ActivityFeed } from './services/activityLogs'

const filters = [
  { id: 'all', label: 'All', empty: 'No activity has been recorded.' },
  { id: 'business', label: 'Business', empty: 'No business activity has been recorded.' },
  { id: 'bank', label: 'Bank', empty: 'No bank approvals have been recorded.' },
] as const
const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' })
const timeFormat = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })

function ActivityRow({ entry }: { entry: ActivityEntry }) {
  const bank = entry.section === 'bank'
  return <tr>
    <td>{entry.businessName || '\u2014'}</td>
    <td>{entry.bankName || '\u2014'}</td>
    <td>Business</td>
    <td>{bank ? 'Bank account' : 'Registration'}</td>
    <td>{bank ? 'Bank account' : 'Business'} {entry.added ? 'added' : entry.status?.toLowerCase()}</td>
    <td>{entry.status ? <span className="activity-status" data-tone="success">{entry.status}</span> : '—'}</td>
    <td>{entry.date ? <time dateTime={entry.date.toISOString()}>{timeFormat.format(entry.date)}</time> : '\u2014'}</td>
  </tr>
}

export function ActivityLogs() {
  const [feed, setFeed] = useState<ActivityFeed>()
  const [filter, setFilter] = useState<(typeof filters)[number]>(filters[0])
  const [status, setStatus] = useState('')
  const id = useId()

  useEffect(() => watchActivityLogs(setFeed), [])

  const statuses = new Set<string>(feed?.entries.flatMap((entry) => entry.status ? [entry.status] : []))
  if (status) statuses.add(status)
  const dates = new Map<string, ActivityEntry[]>()
  const newestFirst = (feed?.entries ?? []).filter((entry) =>
    (filter.id === 'all' || entry.section === filter.id) && (!status || status === entry.status))
    .sort((a, b) => (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity))
  for (const entry of newestFirst) {
    const day = entry.date ? dayFormat.format(entry.date) : 'Date unavailable'
    const list = dates.get(day)
    if (list) list.push(entry)
    else dates.set(day, [entry])
  }

  return <section className="admin-section activity-history" aria-label="Activity history">
    <div className="activity-toolbar">
      <div className="activity-filters" role="tablist" aria-label="Filter activity">
        {filters.map((item, index) => <button key={item.id} type="button" role="tab" id={`${id}-${item.id}`}
          aria-controls={`${id}-activity`} aria-selected={item.id === filter.id} tabIndex={item.id === filter.id ? 0 : -1}
          onClick={() => setFilter(item)} onKeyDown={(event) => {
            const last = filters.length - 1
            const next = event.key === 'ArrowLeft' ? (index + last) % filters.length
              : event.key === 'ArrowRight' ? (index + 1) % filters.length
                : event.key === 'Home' ? 0 : event.key === 'End' ? last : undefined
            if (next === undefined) return
            event.preventDefault()
            setFilter(filters[next])
            event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
          }}>{item.label}</button>)}
      </div>
      <label>Status
        <select value={status} onChange={(event) => setStatus(event.target.value)}>
          <option value="">All statuses</option>
          {[...statuses].sort().map((value) => <option key={value}>{value}</option>)}
        </select>
      </label>
    </div>
    <div role="tabpanel" id={`${id}-activity`} aria-labelledby={`${id}-${filter.id}`} tabIndex={0}>
      {feed?.errors.map((error) => <p key={error} role="alert">Some activity could not be loaded. {error}</p>)}
      {(!feed || feed.loading) && <p role="status">Loading activity logs…</p>}
      {feed && !feed.loading && !feed.errors.length && !dates.size && <p>{status ? 'No activity matches these filters.' : filter.empty}</p>}
      {dates.size > 0 && <div className="activity-scroll">
        <table className="activity-table" aria-label="Activity logs">
          <thead><tr>{['Business Name', 'Bank Name', 'Type', 'Category', 'Activity', 'Status', 'Time'].map((heading) =>
            <th key={heading} scope="col">{heading}</th>)}</tr></thead>
          {[...dates].map(([day, events]) => <tbody key={day}>
            <tr><th colSpan={7} scope="rowgroup">{day}</th></tr>
            {events.map((entry) => <ActivityRow key={entry.id} entry={entry} />)}
          </tbody>)}
        </table>
      </div>}
    </div>
  </section>
}
