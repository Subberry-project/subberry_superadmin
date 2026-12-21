import { collection, doc, runTransaction, serverTimestamp, documentId, limit, orderBy, where } from 'firebase/firestore'
import { httpsCallable } from 'firebase/functions'
import { db, functions } from './firebase'
import { dateOf, recordText, registrationDate, watchRecords } from './liveRecords'
import type { LiveFeed, LiveRecord } from './liveRecords'

export function watchTickets(update: (feed: LiveFeed) => void) {
  return watchRecords('supportTickets', [
    where('recipient', '==', 'support'), orderBy('updatedAt', 'desc'), limit(30),
  ], update)
}

export type Reply = { ticketId: string; action: 'reply'; messageId: string; body: string }

export function prepareReply(ticketId: string, text: string, previous?: Reply): Reply {
  const body = text.trim()
  if (!body) throw new Error('Enter a reply.')
  if (previous?.ticketId === ticketId && previous.body === body) return previous
  const messageId = doc(collection(db, 'supportTickets', ticketId, 'messages')).id
  return { ticketId, action: 'reply', messageId, body }
}

export function sendReply(reply: Reply) {
  return httpsCallable<Reply>(functions, 'updateSupportTicket')(reply)
}

export function watchMessages(id: string, update: (feed: LiveFeed) => void) {
  return watchRecords(`supportTickets/${id}/messages`, [], update)
}

export function senderField(ticket: LiveRecord, ...keys: string[]) {
  return recordText(ticket, ...keys) ||
    (ticket.sender && typeof ticket.sender === 'object' ? recordText(ticket.sender, ...keys) : '')
}

export function ticketKind(ticket: LiveRecord) {
  const role = (senderField(ticket, 'openerType', 'senderRole', 'senderType', 'role', 'type') ||
    recordText(ticket, 'sender')).toLowerCase().replace(/[^a-z]/g, '')
  if (role === 'customer') return 'customer'
  if (role === 'business' || role === 'businessowner') return 'business'
  const customer = senderField(ticket, 'customerId')
  const business = senderField(ticket, 'businessId')
  if (customer && !business) return 'customer'
  if (business && !customer) return 'business'
}

export function ticketStatus(ticket: LiveRecord) {
  const status = recordText(ticket, 'status').toLowerCase()
  if (status && status !== 'open') return status
  const resolved = dateOf(ticket.resolvedAt)
  const reopened = dateOf(ticket.reopenedAt)
  if (reopened && (!resolved || reopened >= resolved)) return 'open'
  if (ticket.isResolved === true || (resolved && ticket.isResolved !== false)) return 'resolved'
  return status
}

export function isUnresolved(ticket: LiveRecord) {
  return !['closed', 'resolved', 'completed', 'dismissed'].includes(ticketStatus(ticket))
}

export function sentAt(record: LiveRecord) {
  return dateOf(record.sentAt) ?? dateOf(record.submittedAt) ?? registrationDate(record) ?? dateOf(record.timestamp)
}

export function chronological(a: LiveRecord, b: LiveRecord) {
  return (sentAt(a)?.getTime() ?? 0) - (sentAt(b)?.getTime() ?? 0) ||
    Number(a.revision) - Number(b.revision) || a.id.localeCompare(b.id)
}

export function watchInbox(update: (feed: LiveFeed) => void, id?: string) {
  return watchRecords('supportTickets', [
    where('recipient', '==', 'support'),
    ...(id ? [where(documentId(), '==', id)] : []),
  ], update)
}

export function changeStatus(ticket: LiveRecord, status: string) {
  const ref = doc(db, 'supportTickets', ticket.id)
  return runTransaction(db, async transaction => {
    const current = (await transaction.get(ref)).data()
    if (!current || current.recipient !== 'support' || current.status !== ticket.status ||
        ticketStatus({ ...current, id: ticket.id }) !== ticketStatus(ticket) ||
        ticketKind({ ...current, id: ticket.id }) !== ticketKind(ticket)) {
      throw new Error('Ticket changed. Review its latest status and try again.')
    }
    const fields: Record<string, unknown> = { status, updatedAt: serverTimestamp() }
    if (status === 'resolved') {
      if ('isResolved' in current) fields.isResolved = true
      if ('resolvedAt' in current || 'reopenedAt' in current) fields.resolvedAt = serverTimestamp()
    } else if (status === 'open' || status === 'in_progress') {
      if ('isResolved' in current) fields.isResolved = false
      if (current.resolvedAt) fields.reopenedAt = serverTimestamp()
    }
    transaction.update(ref, fields)
  })
}
