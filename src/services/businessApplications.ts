import { FirebaseError } from 'firebase/app'
import { httpsCallable } from 'firebase/functions'
import { collection, doc, onSnapshot, query, where } from 'firebase/firestore'
import type { DocumentSnapshot } from 'firebase/firestore'
import { auth, db, functions } from './firebase'

export type BusinessApplication = {
  [field: string]: unknown
  businessId?: string
  id?: string
  applicationId?: string
  businessName?: string
  name?: string
  registrationRevision?: string
}

const detailsCallable = import.meta.env.VITE_BUSINESS_DETAILS_CALLABLE as string | undefined

const listApplications = httpsCallable<Record<string, never>, { applications: BusinessApplication[] }>(
  functions,
  'listBusinessApplications',
)

const listBankReviews = httpsCallable<Record<string, never>, unknown>(functions, 'listBusinessBankReviews')

type BankReviewKey = { businessId: string; reference: string }

export type BankReviewSummary = Record<string, unknown> & BankReviewKey & { businessName: string }

function isBankReviewSummary(item: unknown): item is BankReviewSummary {
  if (!item || typeof item !== 'object' || Array.isArray(item)) return false
  const { businessId, businessName, reference } = item as Record<string, unknown>
  return typeof businessId === 'string' && Boolean(businessId.trim()) && typeof businessName === 'string' &&
    typeof reference === 'string' && Boolean(reference.trim())
}

export async function loadBusinessBankReviews(): Promise<BankReviewSummary[]> {
  const { data } = await listBankReviews({})
  const response = data && typeof data === 'object' ? data as Record<string, unknown> : undefined
  const reviews = Array.isArray(data) ? data : response?.reviews ?? response?.bankReviews ?? response?.requests
  if (!Array.isArray(reviews) || !reviews.every(isBankReviewSummary)) {
    throw new Error('listBusinessBankReviews returned an unexpected response.')
  }
  return reviews
}

export type ReviewDecision = 'approved' | 'rejected'

const loadBankReview = httpsCallable<BankReviewKey, unknown>(functions, 'loadBusinessBankReview')

export async function loadBusinessBankReview({ businessId, reference }: BankReviewKey): Promise<Record<string, unknown>> {
  const { data } = await loadBankReview({ businessId, reference })
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Firebase did not return the bank review details.')
  }
  const details = data as Record<string, unknown>
  if ((typeof details.businessId === 'string' && details.businessId !== businessId) ||
    (typeof details.reference === 'string' && details.reference !== reference)) {
    throw new Error('Firebase returned details for a different bank review.')
  }
  const { account } = details
  if (!account || typeof account !== 'object' || Array.isArray(account)) {
    throw new Error('Firebase did not return the submitted bank account.')
  }
  return account as Record<string, unknown>
}

type BankReviewDecision = BankReviewKey & (
  { decision: 'approved'; remarks?: never } | { decision: 'rejected'; remarks: string }
)

const reviewBankAccount = httpsCallable<BankReviewDecision, unknown>(functions, 'reviewBusinessBankAccount')

export async function submitBusinessBankReview({ businessId, reference, decision, remarks }: BankReviewDecision) {
  const { data } = await reviewBankAccount(decision === 'rejected'
    ? { businessId, reference, decision, remarks }
    : { businessId, reference, decision })
  if (!data || typeof data !== 'object') return
  const result = data as Record<string, unknown>
  const status = result.bankReviewStatus ?? result.reviewStatus ?? result.status ?? result.decision
  const oppositeDecision = decision === 'approved' ? 'rejected' : 'approved'
  if (result.ok === false || result.success === false || status === oppositeDecision ||
    (typeof result.businessId === 'string' && result.businessId !== businessId) ||
    (typeof result.reference === 'string' && result.reference !== reference)) {
    throw new Error('Firebase did not confirm this bank review decision. Refresh the queue before trying again.')
  }
}

const reviewApplication = httpsCallable<
  { businessId: string; decision: ReviewDecision; registrationRevision?: string; reason?: string },
  { status: string; businessId: string }
>(functions, 'reviewBusinessApplication')

export async function submitBusinessReview(businessId: string, decision: ReviewDecision, registrationRevision?: string, reason?: string) {
  const { data } = await reviewApplication({ businessId, decision, registrationRevision, reason })
  if (data?.status !== decision || data.businessId !== businessId) {
    throw new Error('Firebase did not confirm the review. Reload the review queue to check the current status.')
  }
}

export function watchBusinessRecord(businessId: string, update: (data: Record<string, unknown>) => void, fail: (error: string) => void) {
  return onSnapshot(doc(db, 'businesses', businessId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    if (snapshot.exists()) update(snapshot.data())
    else fail('The Firestore business record was not found.')
  }, (error) => fail(firebaseError(error)))
}

export function watchBusinessPaymentVerification(
  businessId: string,
  update: (result: { payment?: Record<string, unknown>; error?: string }) => void,
) {
  return onSnapshot(doc(db, 'businesses', businessId, 'verification', 'payment'), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    update({ payment: snapshot.data() })
  }, (error) => update({ error: firebaseError(error) }))
}

export type SubmittedBusinessDetails = {
  response?: Record<string, unknown>
  registration?: Record<string, unknown>
  details?: Record<string, unknown>
  application?: Record<string, unknown>
  kyc?: Record<string, unknown>
  bank?: Record<string, unknown>
  bankLoading?: boolean
  loading?: boolean
  sourceStatus: { source: string; exists: boolean }[]
  errors: { source: string; error: string }[]
}

async function loadCallableDetails(name: string, businessId: string): Promise<SubmittedBusinessDetails> {
  const request = httpsCallable<{ businessId: string }, BusinessApplication | { application: BusinessApplication }>(functions, name)
  const { data } = await request({ businessId })
  const result = data && 'application' in data ? data.application : data
  if (typeof result !== 'object' || result === null || Array.isArray(result)) {
    throw new Error('Firebase did not return a business application record.')
  }
  if (('businessId' in result && result.businessId !== businessId) ||
    ('businessId' in data && data.businessId !== businessId)) throw new Error('Firebase returned details for a different business.')
  if (result === data) return { response: result as Record<string, unknown>, errors: [], sourceStatus: [] }
  const response = { ...data } as Record<string, unknown>
  delete response.application
  return { application: result as Record<string, unknown>, response, errors: [], sourceStatus: [] }
}

export function watchSubmittedBusinessDetails(businessId: string, update: (details: SubmittedBusinessDetails) => void) {
  const callable = detailsCallable
  const bankRef = doc(db, 'bankdetails', businessId)
  if (callable) {
    let active = true
    let revision = 0
    let firstSnapshot = true
    let lastDetails: SubmittedBusinessDetails = { loading: true, sourceStatus: [], errors: [] }
    let bank: DocumentSnapshot | undefined
    let bankError: string | undefined
    const publish = () => update({
      ...lastDetails,
      bank: bank?.data(),
      bankLoading: !bank && !bankError,
      sourceStatus: bank ? [...lastDetails.sourceStatus, { source: bankRef.path, exists: bank.exists() }] : lastDetails.sourceStatus,
      errors: bankError ? [...lastDetails.errors, { source: bankRef.path, error: bankError }] : lastDetails.errors,
    })
    const refresh = () => {
      const current = ++revision
      void loadCallableDetails(callable, businessId).then((details) => {
        if (!active || current !== revision) return
        lastDetails = details
        publish()
      }).catch((error) => {
        if (!active || current !== revision) return
        lastDetails = { ...lastDetails, loading: false, errors: [{ source: callable, error: firebaseError(error) }] }
        publish()
      })
    }
    const unsubscribeBank = onSnapshot(bankRef, { includeMetadataChanges: true }, (snapshot) => {
      if (!active || snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
      bank = snapshot
      publish()
    }, (error) => {
      if (!active) return
      bankError = firebaseError(error)
      publish()
    })
    const unsubscribe = watchBusinessRecord(businessId, () => {
      if (firstSnapshot) firstSnapshot = false
      else refresh()
    }, () => {})
    const refreshAfterBankReview = (event: Event) => {
      if (event instanceof CustomEvent && event.detail === businessId) refresh()
    }
    refresh()
    window.addEventListener('focus', refresh)
    window.addEventListener('subberry-bank-review-saved', refreshAfterBankReview)
    return () => {
      active = false
      unsubscribe()
      unsubscribeBank()
      window.removeEventListener('focus', refresh)
      window.removeEventListener('subberry-bank-review-saved', refreshAfterBankReview)
    }
  }

  const sources = [
    doc(db, 'business register', businessId),
    doc(db, 'Business details', businessId),
    doc(db, 'businesses', businessId, 'private', 'application'),
    doc(db, 'business kyc', businessId),
    bankRef,
  ]
  const snapshots = new Map<number, DocumentSnapshot>()
  const errors = new Map<number, string>()
  function publish() {
    const [registration, details, application, kyc, bank] = sources.map((_, index) => snapshots.get(index)?.data())
    update({
      registration, details, application, kyc, bank,
      bankLoading: !snapshots.has(sources.length - 1) && !errors.has(sources.length - 1),
      loading: snapshots.size + errors.size < sources.length,
      sourceStatus: [...snapshots].map(([index, snapshot]) => ({ source: sources[index].path, exists: snapshot.exists() })),
      errors: [...errors].map(([index, error]) => ({ source: sources[index].path, error })),
    })
  }
  const subscriptions = sources.map((source, index) => onSnapshot(source, { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    snapshots.set(index, snapshot)
    publish()
  }, (error) => {
    snapshots.delete(index)
    errors.set(index, firebaseError(error))
    publish()
  }))
  return () => subscriptions.forEach((unsubscribe) => unsubscribe())
}

async function businessStorageReference(source: string) {
  const sdk = await import('firebase/storage')
  const storage = sdk.getStorage(auth.app)
  const reference = sdk.ref(storage, source)
  const project = auth.app.options.projectId
  const allowedBuckets = [auth.app.options.storageBucket, `${project}.appspot.com`, `${project}.firebasestorage.app`]
  if (!allowedBuckets.includes(reference.bucket)) throw new Error('The file belongs to a different Firebase project.')
  return { sdk, reference }
}

export async function resolveBusinessFileUrl(source: string) {
  const { sdk, reference } = await businessStorageReference(source)
  return sdk.getDownloadURL(reference)
}

export async function readBusinessFileMetadata(source: string) {
  const { sdk, reference } = await businessStorageReference(source)
  return sdk.getMetadata(reference)
}

const viewKycDocument = httpsCallable<{ businessId: string; kind: string }, Record<string, unknown> & {
  url?: string; viewUrl?: string; downloadUrl?: string; signedUrl?: string
}>(
  functions, 'viewBusinessKycDocument',
)

export async function requestKycDocument(businessId: string, kind: string) {
  const { data } = await viewKycDocument({ businessId, kind })
  const sources = [data, data?.document, data?.file, data?.metadata]
  const url = sources.flatMap((source) => {
    if (!source || typeof source !== 'object') return []
    const file = source as Record<string, unknown>
    return [file.url, file.viewUrl, file.downloadUrl, file.signedUrl, file.originalUrl]
  }).find((value): value is string => typeof value === 'string' && Boolean(value.trim()))
  return { data, url }
}

export async function requestKycDocumentUrl(businessId: string, kind: string) {
  return (await requestKycDocument(businessId, kind)).url
}

export function businessReviewStatus(business: Record<string, unknown>) {
  for (const field of [business.status, business.approvalStatus]) {
    const status = typeof field === 'string' ? field.trim().toLowerCase() : ''
    if (status === 'pending' || status === 'approved' || status === 'rejected') return status
  }
  if (business.published === true || [business.status, business.approvalStatus].some((value) =>
    typeof value === 'string' && ['active', 'verified'].includes(value.trim().toLowerCase()))) return 'approved'
  return undefined
}

export function isReviewedBusiness(business: Record<string, unknown>) {
  return business.published === true || businessReviewStatus(business) === 'rejected'
}

export type ReviewedBusinessRecord = BusinessApplication & { businessId: string }

export function watchReviewedBusinesses(onRecords: (records: ReviewedBusinessRecord[]) => void, onError: (error: string) => void) {
  const businesses = collection(db, 'businesses')
  const sources = [
    { label: 'Published businesses', filter: where('published', '==', true) },
    { label: 'Rejected businesses', filter: where('status', '==', 'rejected') },
    { label: 'Rejected businesses by approval status', filter: where('approvalStatus', '==', 'rejected') },
  ]
  const results = new Map<string, ReviewedBusinessRecord[]>()
  const errors = new Map<string, string>()
  function publish() {
    if (results.size + errors.size < sources.length) return
    const records = new Map<string, ReviewedBusinessRecord>()
    for (const source of sources) {
      for (const business of results.get(source.label) ?? []) {
        if (isReviewedBusiness(business)) records.set(business.businessId, business)
      }
    }
    onRecords([...records.values()])
    onError([...errors.values()].join(' · '))
  }
  const subscriptions = sources.map(({ label, filter }) => onSnapshot(query(businesses, filter),
    { includeMetadataChanges: true }, (snapshot) => {
      if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
      results.set(label, snapshot.docs.map((business) => {
        const data = business.data()
        return { ...data, businessId: business.id, businessEmail: data.businessEmail || data.contactEmail,
          createdAt: data.createdAt?.toDate?.().toISOString() ?? data.createdAt }
      }))
      publish()
    }, (error) => {
      results.delete(label)
      errors.set(label, `${label}: ${firebaseError(error)}`)
      publish()
    }))
  return () => subscriptions.forEach((unsubscribe) => unsubscribe())
}

export function watchPendingChanges(onChange: () => void, onError: () => void) {
  return onSnapshot(query(collection(db, 'businesses'), where('status', '==', 'pending'),
    where('isBusinessApplication', '==', true)), onChange, onError)
}

export async function loadBusinessApplications() {
  const { data } = await listApplications({})
  if (!Array.isArray(data?.applications)) {
    throw new Error('listBusinessApplications response did not contain an applications array.')
  }
  return data.applications.filter((business) => {
    const status = businessReviewStatus(business)
    return status === 'pending' || status === undefined
  })
}

export function firebaseError(error: unknown) {
  if (error instanceof FirebaseError) return `${error.code}: ${error.message}`
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}
