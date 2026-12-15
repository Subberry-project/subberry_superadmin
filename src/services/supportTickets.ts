import { collection, doc, limit, orderBy, where } from 'firebase/firestore'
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

export function isUnresolved(ticket: LiveRecord) {
  return !['closed', 'resolved', 'completed', 'dismissed'].includes(recordText(ticket, 'status').toLowerCase())
}

export function sentAt(record: LiveRecord) {
  return dateOf(record.sentAt) ?? dateOf(record.submittedAt) ?? registrationDate(record) ?? dateOf(record.timestamp)
}

export function chronological(a: LiveRecord, b: LiveRecord) {
  return (sentAt(a)?.getTime() ?? 0) - (sentAt(b)?.getTime() ?? 0) ||
    Number(a.revision) - Number(b.revision) || a.id.localeCompare(b.id)
}
