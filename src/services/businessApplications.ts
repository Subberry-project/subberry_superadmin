import { FirebaseError } from 'firebase/app'
import { httpsCallable } from 'firebase/functions'
import { collection, doc, onSnapshot, or, query, where } from 'firebase/firestore'
import type { DocumentSnapshot, QueryDocumentSnapshot } from 'firebase/firestore'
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
  { timeout: 15000 },
)

const listBankReviews = httpsCallable<Record<string, never>, unknown>(functions, 'listBusinessBankReviews', { timeout: 12000 })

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
  if (response?.ok === false || response?.success === false) {
    throw new Error('Firebase reported that it could not load the bank verification queue.')
  }
  const reviews = Array.isArray(data) ? data : response?.reviews ?? response?.bankReviews ?? response?.requests
  if (!Array.isArray(reviews) || !reviews.every(isBankReviewSummary)) {
    throw new Error('listBusinessBankReviews returned an unexpected response.')
  }
  const pending = new Map<string, BankReviewSummary>()
  for (const review of reviews) {
    const status = bankReviewStatus(review).toLowerCase().replace(/[^a-z]/g, '')
    if (['approved', 'rejected', 'verified', 'cancelled', 'canceled', 'failed', 'completed', 'expired'].includes(status)) continue
    pending.set(JSON.stringify([review.businessId, review.reference]), review)
  }
  return [...pending.values()]
}

export function bankReviewStatus(request: BankReviewSummary) {
  for (const key of ['bankReviewStatus', 'bankVerificationStatus', 'bankAccountStatus', 'reviewStatus', 'status']) {
    const status = request[key]
    if (typeof status === 'string' && status.trim()) return status.trim()
  }
  return ''
}

export type ReviewDecision = 'approved' | 'rejected'

const loadBankReview = httpsCallable<{ businessId: string; reference?: string }, unknown>(functions, 'loadBusinessBankReview')

export type ApprovedBankSummary = {
  upiId?: string
  bankName?: string
  accountHolderName?: string
  ifsc?: string
  last4?: string
}

export async function loadApprovedBankSummary(businessId: string): Promise<ApprovedBankSummary | undefined> {
  const { data } = await loadBankReview({ businessId })
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('Firebase did not return a bank review.')
  }
  const response = data as Record<string, unknown>
  if (response.businessId != null && response.businessId !== businessId) {
    throw new Error('Firebase returned details for a different business.')
  }
  if (response.success === false) throw new Error('Firebase could not load the approved bank details.')
  const summary = response.accountSummary
  if (summary == null) return undefined
  if (typeof summary !== 'object' || Array.isArray(summary)) throw new Error('Invalid bank summary.')
  function text(...keys: string[]) {
    for (const key of keys) {
      const value = (summary as Record<string, unknown>)[key]
      if (typeof value === 'string' && value.trim()) return value.trim()
    }
  }
  const ending = text('accountLast4', 'accountNumberLast4', 'bankAccountLast4', 'last4', 'lastFourDigits')
  const saved = {
    upiId: text('upiId', 'upi', 'vpa', 'upiAddress'),
    bankName: text('bankName', 'bank'),
    accountHolderName: text('accountHolderName', 'bankAccountHolderName', 'beneficiaryName', 'holderName'),
    ifsc: text('ifsc', 'ifscCode', 'bankIfscCode'),
    last4: ending && /^\d{4}$/.test(ending) ? ending : undefined,
  }
  return Object.values(saved).some(Boolean) ? saved : undefined
}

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

export function watchBusinessRecord(businessId: string, update: (data: Record<string, unknown>, snapshot: QueryDocumentSnapshot) => void, fail: (error: string) => void) {
  return onSnapshot(doc(db, 'businesses', businessId), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    if (snapshot.exists()) update(snapshot.data(), snapshot)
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

export function isRemovedBusiness(business: Record<string, unknown>) {
  return Boolean(business.deletedAt || business.removedAt || business.deleted === true || business.removed === true ||
    business.isDeleted === true || business.isRemoved === true ||
    [business.status, business.approvalStatus].some((status) => /^(removed|deleted|archived)$/i.test(String(status).trim())))
}

export function isReviewedBusiness(business: Record<string, unknown>) {
  return !isRemovedBusiness(business) && (business.published === true || businessReviewStatus(business) === 'rejected')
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
  return onSnapshot(query(collection(db, 'businesses'), or(
    where('status', '==', 'pending'), where('approvalStatus', '==', 'pending'),
  )), onChange, onError)
}

// Only the callable supplies review references. Watch verification changes as
// refresh signals, without reading private bank accounts or counting businesses.
export function watchBankChanges(refresh: () => void) {
  const listeners = new Map<string, () => void>()
  const stop = onSnapshot(collection(db, 'businesses'), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    const ids = new Set(snapshot.docs.map((business) => business.id))
    for (const [id, unsubscribe] of listeners) {
      if (!ids.has(id)) {
        unsubscribe()
        listeners.delete(id)
      }
    }
    for (const id of ids) {
      if (listeners.has(id)) continue
      listeners.set(id, watchBusinessPaymentVerification(id, ({ error }) => {
        if (!error) refresh()
      }))
    }
    refresh()
  }, refresh)
  return () => {
    stop()
    for (const unsubscribe of listeners.values()) unsubscribe()
  }
}

export function isEditedApplication(application: BusinessApplication) {
  return application.profileUpdate === true || Boolean(String(application.registrationRevision ?? '').trim())
}

export async function loadBusinessApplications() {
  const { data } = await listApplications({})
  if (!Array.isArray(data?.applications)) {
    throw new Error('listBusinessApplications response did not contain an applications array.')
  }
  const pending = new Map<string, BusinessApplication>()
  for (const business of data.applications) {
    if (isRemovedBusiness(business)) continue
    const status = businessReviewStatus(business)
    if (status && status !== 'pending') continue
    const id = business.businessId || business.id || business.applicationId
    pending.set(JSON.stringify([id ?? pending.size, business.registrationRevision]), business)
  }
  return [...pending.values()]
}

export async function loadInitialApplications() {
  try {
    return { applications: await loadBusinessApplications(), queueError: undefined }
  } catch (error) {
    if (!(error instanceof FirebaseError) ||
      !['functions/internal', 'functions/unavailable', 'functions/deadline-exceeded'].includes(error.code)) throw error
    return {
      applications: [],
      queueError: firebaseError(error),
    }
  }
}

export function firebaseError(error: unknown) {
  if (error instanceof FirebaseError) return `${error.code}: ${error.message}`
  return error instanceof Error ? error.message : 'An unexpected error occurred.'
}
