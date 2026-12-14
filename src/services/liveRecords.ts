import { collection, onSnapshot, query, where } from 'firebase/firestore'
import type { DocumentData, QueryCompositeFilterConstraint, QueryConstraint } from 'firebase/firestore'
import { db } from './firebase'
import { firebaseError } from './businessApplications'

export type LiveRecord = DocumentData & { id: string }
export type LiveFeed = { records?: LiveRecord[]; error?: string }

export const customersCollection = 'portalProfiles'
export const supportCollections = {
  customer: import.meta.env.VITE_CUSTOMER_QUERIES_COLLECTION?.trim(),
  business: import.meta.env.VITE_BUSINESS_QUERIES_COLLECTION?.trim(),
}

export function watchRecords(path: string, constraints: QueryConstraint[] | QueryCompositeFilterConstraint, update: (feed: LiveFeed) => void) {
  const fail = (error: unknown) => update({ error: `${path}: ${firebaseError(error)}` })
  try {
    const source = collection(db, path)
    const records = Array.isArray(constraints) ? query(source, ...constraints) : query(source, constraints)
    return onSnapshot(records, { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
      update({ records: snapshot.docs.map((item) => ({ ...item.data(), id: item.id })) })
    }, fail)
  } catch (error) {
    fail(error)
    return () => {}
  }
}

export function watchCustomers(update: (feed: LiveFeed) => void) {
  return watchRecords(customersCollection, [where('role', '==', 'customer')], update)
}

export function recordText(record: DocumentData, ...keys: string[]) {
  for (const key of keys) {
    const value: unknown = record[key]
    if (typeof value === 'string' && value.trim()) return value.trim()
    if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  }
  return ''
}

export function dateOf(value: unknown): Date | undefined {
  const date = value instanceof Date ? value
    : typeof value === 'string' && value.trim() ? new Date(value)
      : value && typeof value === 'object' && 'toDate' in value && typeof value.toDate === 'function' ? value.toDate() : undefined
  return date instanceof Date && Number.isFinite(date.getTime()) ? date : undefined
}

export function registrationDate(record: DocumentData) {
  return dateOf(record.createdAt) ?? dateOf(record.registeredAt) ?? dateOf(record.joinedAt)
}

export function registrationKey(record: DocumentData) {
  return JSON.stringify([record.registrationRevision, registrationDate(record)?.getTime()])
}

export function matchesRegistration(business: DocumentData, revision: string, eventDate?: Date) {
  const current = recordText(business, 'registrationRevision')
  if (current && revision && revision !== current) return false
  const created = registrationDate(business)
  return !created || !eventDate || eventDate >= created
}
