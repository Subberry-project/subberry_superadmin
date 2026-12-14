import { collection, doc, getDocsFromServer, runTransaction, snapshotEqual } from 'firebase/firestore'
import type { QueryDocumentSnapshot } from 'firebase/firestore'
import { auth, db } from './firebase'

export async function deleteBusiness(selected: QueryDocumentSnapshot) {
  const id = selected.id
  const business = doc(db, 'businesses', id)
  if (selected.ref.path !== business.path) throw new Error('Select a business from the business directory.')

  const user = auth.currentUser
  const token = await user?.getIdTokenResult()
  if (!user || token?.claims.role !== 'Super Admin' || token.claims.isActive !== true) {
    throw new Error('An active Super Admin account is required.')
  }

  // Keep the deletion list explicit. Transactions, subscriptions and audit logs are independent records.
  const related = [
    doc(db, 'business register', id),
    doc(db, 'Business details', id),
    doc(db, 'business kyc', id),
    doc(db, 'bankdetails', id),
    doc(business, 'private', 'application'),
    doc(business, 'verification', 'payment'),
  ]
  await runTransaction(db, async (transaction) => {
    const current = await transaction.get(business)
    if (!current.exists() || !snapshotEqual(selected, current)) {
      throw new Error('This business changed or was removed. Close this window and check the current record.')
    }
    const plans = await getDocsFromServer(collection(business, 'plans'))
    const records = await Promise.all([...related, ...plans.docs.map((plan) => plan.ref)]
      .map((ref) => transaction.get(ref)))
    if (auth.currentUser !== user) throw new Error('The signed-in account changed. Please reopen the business.')
    for (const record of records) {
      if (!record.exists()) continue
      const owner = record.get('businessId')
      if (owner && owner !== id) throw new Error('A linked record belongs to a different business. Deletion cancelled.')
      transaction.delete(record.ref)
    }
    transaction.delete(business)
  })
}
