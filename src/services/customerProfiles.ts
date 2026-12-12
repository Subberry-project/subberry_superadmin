import { doc, onSnapshot } from 'firebase/firestore'
import { firebaseError } from './businessApplications'
import { db } from './firebase'
import { customersCollection, dateOf, recordText, registrationDate } from './liveRecords'
import type { LiveRecord } from './liveRecords'

type ProfileRecord = Record<string, unknown>

function profileSection(source: ProfileRecord, key: string): ProfileRecord | undefined {
  const value = source[key]
  return value && typeof value === 'object' && !Array.isArray(value) ? value as ProfileRecord : undefined
}

export function customerProfileFields(...records: ProfileRecord[]) {
  const profiles = records.flatMap((record) => [record, profileSection(record, 'profile'), profileSection(record, 'personalDetails')])
    .filter((profile): profile is ProfileRecord => Boolean(profile))
  const contacts = profiles.flatMap((profile) => [profile, profileSection(profile, 'contact'), profileSection(profile, 'contactDetails')])
    .filter((profile): profile is ProfileRecord => Boolean(profile))
  const text = (...keys: string[]) => contacts.map((source) => recordText(source, ...keys)).find(Boolean) ?? ''
  const name = profiles.map((source) => recordText(source, 'fullName', 'displayName', 'name') ||
    [recordText(source, 'firstName'), recordText(source, 'lastName')].filter(Boolean).join(' ')).find(Boolean) ?? ''
  return {
    name,
    email: text('email', 'emailAddress'),
    phone: text('phoneNumber', 'phone', 'mobileNumber', 'mobile'),
    registered: profiles.map((source) => registrationDate(source) ?? dateOf(source.registrationDate)).find(Boolean),
  }
}

export type CustomerProfileResult = {
  customer?: ReturnType<typeof customerProfileFields>
  error?: string
  checkingDetails?: boolean
  detailsError?: string
}

export function watchCustomerProfile(customerId: string, update: (result: CustomerProfileResult) => void, mode: 'profile' | 'name' = 'profile') {
  let primary: LiveRecord | undefined
  let saved: { record?: LiveRecord; error?: string } | undefined
  let stopSaved: (() => void) | undefined

  function publish() {
    if (!primary) return
    const customer = saved?.record ? customerProfileFields(primary, saved.record) : customerProfileFields(primary)
    update({ customer, checkingDetails: Boolean(stopSaved && !saved), detailsError: saved?.error })
  }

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
    const fields = customerProfileFields(primary)
    const complete = fields.name && (mode === 'name' || (fields.email && fields.phone && fields.registered))
    if (complete) clearSaved()
    else if (!stopSaved) {
      stopSaved = onSnapshot(doc(db, 'customers', customerId), { includeMetadataChanges: true }, (snapshot) => {
        if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
        const data = snapshot.data()
        saved = { record: data ? { ...data, id: snapshot.id } : undefined }
        publish()
      }, (error) => {
        saved = { error: firebaseError(error) }
        publish()
      })
    }
    publish()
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
