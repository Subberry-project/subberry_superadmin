import { doc, onSnapshot } from 'firebase/firestore'
import { firebaseError } from './businessApplications'
import { db } from './firebase'
import { customersCollection, dateOf, recordText, registrationDate } from './liveRecords'
import type { LiveRecord } from './liveRecords'

type ProfileRecord = Record<string, unknown>

function sections(source: ProfileRecord, keys: string[]): ProfileRecord[] {
  return keys.flatMap((key) => {
    const value = source[key]
    return value && typeof value === 'object' && !Array.isArray(value) ? [value as ProfileRecord] : []
  })
}

export function customerProfileFields(...records: ProfileRecord[]) {
  const profiles = records.flatMap((record) => [record, ...sections(record,
    ['profile', 'customerProfile', 'customerDetails', 'customer', 'details'])])
    .flatMap((profile) => [profile, ...sections(profile, ['personalDetails', 'personalInfo'])])
  const contacts = profiles.flatMap((profile) => [profile, ...sections(profile, ['contact', 'contactDetails', 'contactInfo'])])
  const text = (...keys: string[]) => contacts.map((source) => recordText(source, ...keys)).find(Boolean) ?? ''
  const name = contacts.map((source) => recordText(source, 'fullName', 'customerName', 'customerFullName', 'name') ||
    [recordText(source, 'firstName'), recordText(source, 'lastName')].filter(Boolean).join(' ')).find(Boolean) ||
    text('displayName', 'customerDisplayName')
  const active = profiles.find((profile) => typeof profile.isActive === 'boolean')?.isActive
  return {
    name,
    status: text('customerStatus', 'accountStatus', 'status') ||
      (typeof active === 'boolean' ? active ? 'Active' : 'Inactive' : ''),
    email: recordText(records[0] ?? {}, 'email'),
    phone: recordText(records[0] ?? {}, 'mobile'),
    registered: profiles.map((source) => registrationDate(source) ?? dateOf(source.registrationDate)).find(Boolean),
  }
}

export type SavedCustomer = { record?: LiveRecord; error?: string }

export type CustomerProfileResult = {
  customer?: ReturnType<typeof customerProfileFields>
  error?: string
  checkingDetails?: boolean
  detailsError?: string
}

export function resolveCustomer(primary: LiveRecord, saved?: SavedCustomer): CustomerProfileResult {
  const portal = customerProfileFields(primary)
  const record = saved?.record
  if (!record || record.id !== primary.id) {
    return { customer: portal, checkingDetails: !saved, detailsError: saved?.error }
  }
  const portalUpdated = dateOf(primary.updatedAt)?.getTime()
  const savedUpdated = dateOf(record.updatedAt)?.getTime()
  const portalNewer = portalUpdated !== undefined && savedUpdated !== undefined && portalUpdated > savedUpdated
  const details = customerProfileFields(record)
  const [preferred, fallback] = portalNewer ? [portal, details] : [details, portal]
  return { customer: {
    name: preferred.name || fallback.name,
    email: portal.email,
    phone: portal.phone,
    registered: portal.registered ?? details.registered,
    status: portal.status || details.status,
  } }
}

export function watchSavedCustomer(customerId: string, update: (saved: SavedCustomer) => void) {
  return onSnapshot(doc(db, 'customers', customerId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    const data = snapshot.data()
    update({ record: data ? { ...data, id: snapshot.id } : undefined })
  }, (error) => update({ error: firebaseError(error) }))
}

export function watchCustomerProfile(customerId: string, update: (result: CustomerProfileResult) => void, mode: 'profile' | 'name' = 'profile') {
  let primary: LiveRecord | undefined
  let saved: SavedCustomer | undefined
  let stopSaved: (() => void) | undefined

  function clearSaved() {
    stopSaved?.()
    stopSaved = undefined
    saved = undefined
  }

  const stopPrimary = onSnapshot(doc(db, customersCollection, customerId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    const data = snapshot.data()
    if (data?.role !== 'customer') {
      primary = undefined
      clearSaved()
      update({})
      return
    }

    primary = { ...data, id: snapshot.id }
    if (mode === 'name' && customerProfileFields(primary).name) {
      clearSaved()
      update({ customer: customerProfileFields(primary) })
      return
    }
    stopSaved ??= watchSavedCustomer(customerId, (next) => {
      saved = next
      if (primary) update(resolveCustomer(primary, saved))
    })
    update(resolveCustomer(primary, saved))
  }, (error) => {
    primary = undefined
    clearSaved()
    update({ error: firebaseError(error) })
  })

  return () => {
    primary = undefined
    clearSaved()
    stopPrimary()
  }
}
