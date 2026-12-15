import { useEffect, useState } from 'react'
import { dateOf, recordText } from './services/liveRecords'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import { chronological, prepareReply, sendReply, senderField, sentAt, ticketKind, watchMessages, watchTickets } from './services/supportTickets'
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
      <strong>{message.side === 'recipient' ? recordText(ticket, 'recipientName', 'recipient') : senderName(ticket)}</strong>
      {' '}<small>{sentAt(message)?.toLocaleString()}</small>
      <p>{recordText(message, 'body') || 'No message text available.'}</p>
    </li>)}
    </ol>}
    <ReplyForm id={id} />
  </>
}

export function SupportQueries({ kind }: { kind: 'customer' | 'business' }) {
  const [feed, setFeed] = useState<LiveFeed>()
  const [expanded, setExpanded] = useState('')
  useEffect(() => watchTickets(setFeed), [])

  if (feed?.error) return <p role="alert">Could not load {kind} tickets. {feed.error}</p>
  if (!feed?.records) return <p role="status">Loading {kind} tickets...</p>
  const records = feed.records.filter(ticket => ticketKind(ticket) === kind)
  const unknown = feed.records.filter(ticket => !ticketKind(ticket)).length
  return <>
    {unknown > 0 && <p role="alert">Tickets without a recognized sender type are excluded ({unknown}).</p>}
    {!records.length ? <p>No {kind} tickets for Subberry.</p> :
      <ul className="approval-list" aria-label={kind + ' queries'}>
        {records.map(item => {
          const status = recordText(item, 'status')
          const date = sentAt(item)
          const fields = [
            ['Ticket ID', item.id],
            ['Sender', senderName(item)],
            ['Recipient', recordText(item, 'recipientName', 'recipient')],
            ['Category', recordText(item, 'category', 'queryType')],
            ['Email address', senderField(item, 'senderEmail', 'email', 'contactEmail')],
            ['Contact number', senderField(item, 'senderPhone', 'mobile', 'phoneNumber', 'contactNumber')],
            ['Sender ID', senderField(item, 'openerUid', 'senderId', 'senderUid', 'userId', 'uid', kind + 'Id')],
            ['Last updated', dateOf(item.updatedAt)?.toLocaleString()],
          ]
          const open = expanded === item.id
          return <li key={item.id}>
            <div className="approval-heading">
              <div><h3>{recordText(item, 'subject', 'title') || item.id}</h3>
                {date && <small>{date.toLocaleString()}</small>}</div>
              {status && <span className="approval-status">{status}</span>}
            </div>
            <div className="approval-groups"><div className="approval-group">
              <dl className="approval-details">
                {fields.map(([label, value]) => value ? <div key={label}><dt>{label}</dt><dd>{value}</dd></div> : null)}
              </dl>
              <button type="button" className="ticket-toggle" aria-expanded={open}
                onClick={() => setExpanded(open ? '' : item.id)}>{open ? 'Hide conversation' : 'View conversation'}</button>
              {open && <Conversation ticket={item} />}
            </div></div>
          </li>
        })}
      </ul>}
  </>
}
