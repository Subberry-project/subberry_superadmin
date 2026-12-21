import { Link, useParams, useSearchParams } from 'react-router-dom'
import { ArrowLeft, Search } from 'lucide-react'
import './SupportQueries.css'
import { useEffect, useState } from 'react'
import { dateOf, recordText } from './services/liveRecords'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import { chronological, prepareReply, sendReply, senderField, sentAt, ticketKind, ticketStatus, watchMessages, watchInbox, changeStatus } from './services/supportTickets'
import type { Reply } from './services/supportTickets'
import { firebaseError } from './services/businessApplications'

function senderName(item: LiveRecord) {
  return senderField(item, 'openerName', 'senderName', 'displayName', 'name', 'customerName', 'businessName') ||
    senderField(item, 'senderRole', 'senderType', 'role', 'sender', 'senderId')
}

function ReplyForm({ id }: { id: string }) {
  const [text, setText] = useState('')
  const [attempt, setAttempt] = useState<Reply>()
  const [sending, setSending] = useState(false)
  const [error, setError] = useState('')
  const [sent, setSent] = useState(false)
  async function submit() {
    if (sending || !text.trim()) return
    setSending(true)
    setError('')
    try {
      const reply = prepareReply(id, text, attempt)
      setAttempt(reply)
      await sendReply(reply)
      setText('')
      setAttempt(undefined)
      setSent(true)
    } catch (reason) {
      setError(firebaseError(reason))
    } finally {
      setSending(false)
    }
  }
  return <form onSubmit={event => { event.preventDefault(); void submit() }}>
    <textarea className="ticket-reply" aria-label="Reply" placeholder="Write a reply" rows={3}
      disabled={sending} value={text} onChange={event => {
        setText(event.target.value)
        setError('')
        setSent(false)
      }} />
    <button className="ticket-toggle" disabled={sending || !text.trim()} type="submit">
      {sending ? 'Sending...' : attempt?.body === text.trim() ? 'Retry reply' : 'Send reply'}
    </button>
    {error && <p role="alert">Could not confirm reply. {error}</p>}
    {sent && <p role="status">Reply sent.</p>}
  </form>
}

function Conversation({ ticket }: { ticket: LiveRecord }) {
  const { id } = ticket
  const [feed, setFeed] = useState<LiveFeed>()
  useEffect(() => watchMessages(id, setFeed), [id])
  if (feed?.error) return <p role="alert">Could not load messages. {feed.error}</p>
  if (!feed?.records) return <p role="status">Loading messages...</p>
  return <>
    {!feed.records.length ? <p>No messages saved for this ticket.</p> : <ol className="ticket-thread">
    {[...feed.records].sort(chronological).map(message => <li key={message.id}>
      <strong>{message.side === 'recipient' ? recordText(ticket, 'recipientName', 'recipient') || 'Admin' : senderName(ticket)}</strong>
      {' '}<small>{sentAt(message)?.toLocaleString()}</small>
      <p>{recordText(message, 'body') || 'No message text available.'}</p>
    </li>)}
    </ol>}
    <h3>Admin reply</h3>
    <ReplyForm id={id} />
  </>
}

type Kind = 'customer' | 'business'

function subject(ticket: LiveRecord) {
  return recordText(ticket, 'subject', 'title', 'category', 'queryType')
}

function label(status: string) {
  return status.replace(/[_-]/g, ' ').replace(/^./, letter => letter.toUpperCase()) || 'Unspecified'
}

function StatusEditor({ ticket }: { ticket: LiveRecord }) {
  const current = ticketStatus(ticket)
  const [selection, setSelection] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const options = new Set([current, 'open', 'in_progress', 'resolved', 'closed'])

  async function save(next: string) {
    if (saving || !next || next === current) return
    setSaving(true)
    setError('')
    try {
      await changeStatus(ticket, next)
    } catch (reason) {
      setError(firebaseError(reason))
    } finally {
      setSaving(false)
    }
  }

  return <div>
    <div className="query-tools">
      <select aria-label="Ticket status" disabled={saving} value={selection || current}
        onChange={event => { setSelection(event.target.value); setError('') }}>
        {[...options].map(value => <option key={value} value={value}>{label(value)}</option>)}
      </select>
      {(!selection || selection === current) && ['open', 'in_progress'].includes(current)
        ? <button type="button" className="ticket-toggle" disabled={saving}
          onClick={() => save('resolved')}>{saving ? 'Saving…' : 'Mark resolved'}</button>
        : <button type="button" className="ticket-toggle" disabled={saving || !selection || selection === current}
          onClick={() => save(selection)}>{saving ? 'Saving…' : 'Update status'}</button>}
    </div>
    {error && <p role="alert">Could not update status. {error}</p>}
  </div>
}

function Details({ ticket, kind }: { ticket: LiveRecord; kind: Kind }) {
  const fields = [
    ['Name', senderName(ticket)],
    ['Raised Date', sentAt(ticket)?.toLocaleString()],
    ['Status', label(ticketStatus(ticket))],
    ['Category', recordText(ticket, 'category', 'queryType')],
    ['Email', senderField(ticket, 'openerEmail', 'senderEmail', 'email', 'contactEmail')],
    ['Phone', senderField(ticket, 'openerPhone', 'senderPhone', 'mobile', 'phoneNumber', 'contactNumber')],
    ['Ticket ID', ticket.id],
    ['Sender ID', senderField(ticket, 'openerUid', 'senderId', 'senderUid', 'userId', 'uid', kind + 'Id')],
    ['Recipient', recordText(ticket, 'recipientName', 'recipient')],
    ['Last updated', dateOf(ticket.updatedAt)?.toLocaleString()],
  ]
  const description = recordText(ticket, 'description', 'message', 'body')
  return <>
    <section className="query-card">
      <h2>{subject(ticket) || ticket.id}</h2>
      {description && <p>{description}</p>}
      <dl className="approval-details">
        {fields.map(([key, value]) => value && <div key={key}><dt>{key}</dt><dd>{value}</dd></div>)}
      </dl>
      <StatusEditor key={ticketStatus(ticket)} ticket={ticket} />
    </section>
    <section className="query-card">
      <h2>Conversation history</h2>
      <Conversation ticket={ticket} />
    </section>
  </>
}

function Inbox({ records, kind }: { records: LiveRecord[]; kind: Kind }) {
  const [params, setParams] = useSearchParams()
  const search = params.get('q') || ''
  const filter = params.get('status') || ''
  function update(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
  }
  const statusKey = (ticket: LiveRecord) => ticketStatus(ticket) || 'unspecified'
  const statuses = new Set(records.map(statusKey))
  if (filter) statuses.add(filter)
  const term = search.trim().toLowerCase()
  const rows = records.filter(ticket => (!filter || statusKey(ticket) === filter) &&
    [senderName(ticket), subject(ticket), ticket.id].some(value => value.toLowerCase().includes(term)))
    .sort((a, b) => chronological(b, a))

  return <section className="query-card">
    <div className="query-tools">
      <label><Search size={17} aria-hidden="true" />
        <input type="search" aria-label="Search queries" placeholder="Search name, subject or ticket ID"
          value={search} onChange={event => update('q', event.target.value)} />
      </label>
      <select aria-label="Filter by status" value={filter} onChange={event => update('status', event.target.value)}>
        <option value="">All statuses</option>
        {[...statuses].sort().map(status => <option key={status} value={status}>{label(status)}</option>)}
      </select>
    </div>
    <div className="query-scroll">
      <table aria-label={kind + ' queries'}>
        <thead><tr><th>Name</th><th>Subject</th><th>Raised Date</th><th>Status</th><th>Action</th></tr></thead>
        <tbody>{rows.map(ticket => <tr key={ticket.id}>
          <td>{senderName(ticket) || '—'}</td>
          <td>{subject(ticket) || '—'}</td>
          <td>{sentAt(ticket)?.toLocaleDateString('en-GB', { dateStyle: 'medium' }) || '—'}</td>
          <td><span className="approval-status">{label(ticketStatus(ticket))}</span></td>
          <td><Link className="ticket-toggle" aria-label={'View ' + (subject(ticket) || ticket.id)}
            to={{ search: ticketSearch(params, ticket.id) }}>View</Link></td>
        </tr>)}</tbody>
      </table>
    </div>
    {!rows.length && <p role="status">{records.length ? 'No queries match these filters.' : 'No ' + kind + ' queries.'}</p>}
  </section>
}

function TicketFeed({ kind, id }: { kind: Kind; id?: string }) {
  const [feed, setFeed] = useState<LiveFeed>()
  useEffect(() => watchInbox(setFeed, id), [id])
  if (feed?.error) return <p role="alert">Could not load queries. {feed.error}</p>
  if (!feed?.records) return <p role="status">Loading…</p>
  const records = feed.records.filter(ticket => ticketKind(ticket) === kind)
  if (id) return records.length ? <Details ticket={records[0]} kind={kind} /> : <p role="alert">Ticket unavailable.</p>
  const unknown = feed.records.filter(ticket => !ticketKind(ticket)).length
  return <>
    {unknown > 0 && <p role="alert">Tickets without a recognized sender type are excluded ({unknown}).</p>}
    <Inbox kind={kind} records={records} />
  </>
}

function ticketSearch(params: URLSearchParams, id?: string) {
  const next = new URLSearchParams(params)
  if (id) next.set('ticket', id)
  else next.delete('ticket')
  return next.toString()
}

export function SupportQueries({ kind }: { kind: Kind }) {
  const [params] = useSearchParams()
  const ticketId = useParams().ticketId || params.get('ticket') || undefined
  return <>
    {ticketId && <Link className="query-back" to={{ pathname: '/' + kind + '-queries', search: ticketSearch(params) }}>
      <ArrowLeft size={16} /> Back to {kind} queries
    </Link>}
    <TicketFeed key={ticketId || ''} kind={kind} id={ticketId} />
  </>
}
