import { useEffect, useId, useState } from 'react'
import { Activity, Building2, MessageCircle, UserRound, WalletCards } from 'lucide-react'
import { watchActivityLogs } from './services/activityLogs'
import type { ActivityEntry, ActivityFeed } from './services/activityLogs'

const icons = { business: Building2, customer: UserRound, plan: WalletCards, support: MessageCircle, admin: Activity }
const filters = [
  { id: 'all', label: 'All', empty: 'No activity has been recorded.' },
  { id: 'business', label: 'Business', empty: 'No business activity has been recorded.' },
  { id: 'customer', label: 'Customers', empty: 'No customer activity has been recorded.' },
] as const
const dayFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'long', timeZone: 'Asia/Kolkata' })
const timeFormat = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const customerFieldOrder = ['Business', 'Plan', 'Query', 'Payment status', 'Amount', 'Status']
const businessFieldOrder = ['Status', 'Verification status', 'Published', 'Performed by', 'Plan', 'Query', 'Payment status', 'Amount']
type ActivityView = (typeof filters)[number]['id']

function ActivityFields({ fields }: { fields: ActivityEntry['fields'] }) {
  if (!fields.length) return null
  return <dl className="activity-event-fields">
    {fields.map(({ label, value }) => <div key={label} className={label === 'Reason' ? 'activity-event-field-wide'
      : label === 'Status' ? 'activity-event-field-status' : undefined}>
      <dt>{label}</dt><dd>{value}</dd>
    </div>)}
  </dl>
}

function ActivityDetails({ entry, view }: { entry: ActivityEntry; view: Exclude<ActivityView, 'all'> }) {
  const { action, fields } = entry
  const businessView = view === 'business'
  const subjectLabel = businessView ? 'Business' : 'Customer'
  const subject = fields.find(({ label }) => label === subjectLabel)
  const fieldOrder = businessView ? businessFieldOrder : customerFieldOrder
  const mainFields = fields.filter(({ label }) => label !== subjectLabel &&
    !(businessView && (label === 'Reviewed documents' || label === 'Reason')))
  const orderedFields = [
    ...fieldOrder.flatMap((label) => mainFields.filter((field) => field.label === label)),
    ...mainFields.filter(({ label }) => !fieldOrder.includes(label)),
  ]
  const notes = businessView ? fields.filter(({ label }) => label === 'Reviewed documents' || label === 'Reason') : []
  const summarySize = businessView ? 3 : 4
  const secondaryFields = orderedFields.slice(summarySize)

  return <>
    <div className="activity-event-body">
      <strong>{action}</strong>
      {subject && <span className="activity-event-subject">{subject.value}</span>}
    </div>
    {(orderedFields.length > 0 || notes.length > 0) && <div className="activity-event-details">
      <ActivityFields fields={orderedFields.slice(0, summarySize)} />
      {notes.length > 0 && <div className="business-activity-notes"><ActivityFields fields={notes} /></div>}
      {secondaryFields.length > 0 && <details className="activity-event-more">
        <summary>More details</summary>
        <ActivityFields fields={secondaryFields} />
      </details>}
    </div>}
  </>
}

function ActivityEvent({ entry, view }: { entry: ActivityEntry; view: ActivityView }) {
  const { action, kind, fields, date } = entry
  const Icon = icons[kind]
  return <li className={view === 'all' ? 'activity-event' : `activity-event activity-event-structured ${view}-activity-event`}>
    <span className="activity-event-icon"><Icon size={15} strokeWidth={1.75} aria-hidden="true" /></span>
    {view !== 'all' ? <ActivityDetails entry={entry} view={view} /> : <div className="activity-event-body">
      <strong>{action}</strong>
      <ActivityFields fields={fields} />
    </div>}
    {date && <time dateTime={date.toISOString()}>{timeFormat.format(date)}</time>}
  </li>
}

export function ActivityLogs() {
  const [feed, setFeed] = useState<ActivityFeed>()
  const [filter, setFilter] = useState<(typeof filters)[number]>(filters[0])
  const id = useId()

  useEffect(() => watchActivityLogs(setFeed), [])

  const dates = new Map<string, ActivityEntry[]>()
  const newestFirst = (feed?.entries ?? []).filter((entry) => filter.id === 'all' || entry.section === filter.id)
    .sort((a, b) => (b.date?.getTime() ?? -Infinity) - (a.date?.getTime() ?? -Infinity))
  for (const entry of newestFirst) {
    const day = entry.date ? dayFormat.format(entry.date) : 'Date unavailable'
    const list = dates.get(day)
    if (list) list.push(entry)
    else dates.set(day, [entry])
  }

  return <section className="admin-section activity-history" aria-label="Activity history">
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
    <div role="tabpanel" id={`${id}-activity`} aria-labelledby={`${id}-${filter.id}`} tabIndex={0}>
      {feed?.errors.map((error) => <p key={error} role="alert">Some activity could not be loaded. {error}</p>)}
      {(!feed || feed.loading) && <p role="status">Loading activity logs…</p>}
      {feed && !feed.loading && !feed.errors.length && !dates.size && <p>{filter.empty}</p>}
      {[...dates].map(([day, events]) => <section className="activity-day" key={day}>
        <h2>{day}</h2>
        <ul className="activity-events">
          {events.map((entry) => <ActivityEvent key={entry.id} entry={entry} view={filter.id} />)}
        </ul>
      </section>)}
    </div>
  </section>
}
