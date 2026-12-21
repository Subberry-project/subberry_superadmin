import { useEffect, useId, useState } from 'react'
import type { BankQueue } from './useBankQueue'
import { isEditedApplication } from './services/businessApplications'
import type { ReactNode } from 'react'
import { Check, ClipboardList, ExternalLink, FileText, Landmark } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import { auth } from './services/firebase'
import { dateOf, matchesRegistration, registrationKey } from './services/liveRecords'
import { businessReviewStatus, firebaseError, loadApprovedBankSummary, loadBusinessBankReview, bankReviewStatus, readBusinessFileMetadata, requestKycDocument, requestKycDocumentUrl, resolveBusinessFileUrl, submitBusinessBankReview, submitBusinessReview, watchBusinessPaymentVerification, watchBusinessRecord, watchSubmittedBusinessDetails } from './services/businessApplications'
import type { ApprovedBankSummary, BankReviewSummary, BusinessApplication, ReviewDecision, SubmittedBusinessDetails } from './services/businessApplications'

const logoFields = /^(?:(?:business)?logo(?:image)?|(?:business)?image)(?:uri|url|path|storagepath|downloadurl)?$/i
const businessEmailKeys = ['businessEmail', 'businessEmailAddress'] as const
const businessPhoneKeys = ['businessPhone', 'businessMobile', 'businessMobileNumber', 'phone', 'phoneNumber', 'mobileNumber'] as const

const registrationFields = [
  ['Business name', 'businessName', 'name'],
  ['Business category', 'category', 'businessCategory'],
  ['PAN', 'pan', 'panNumber', 'registrationPan'],
  ['Business email', ...businessEmailKeys],
  ['Contact email on file', 'contactEmail'],
  ['Business mobile number', ...businessPhoneKeys],
  ['Registration username', 'username'],
  ['Owner / authorised representative', 'ownerName', 'authorisedRepresentative', 'authorizedRepresentative'],
  ['Registered business address', 'registeredAddress', 'registeredBusinessAddress'],
  ['Operating address', 'operatingAddress', 'businessAddress', 'address'],
  ['GSTIN (optional)', 'gstin', 'gstNumber'],
  ['Business description', 'about', 'description'],
  ['Submitted at', 'createdAt', 'submittedAt'],
  ['Approval status', 'approvalStatus', 'status'],
  ['Verification status', 'verificationStatus'],
] as const

const kycFields = [
  ['Username', 'username'], ['Email', 'email', 'emailAddress'], ['Mobile number', 'mobile', 'mobileNumber', 'phone'],
  ['Address line 1', 'line1', 'addressLine1'], ['Address line 2 (optional)', 'line2', 'addressLine2'], ['City', 'city'],
  ['State', 'state'], ['PIN code', 'pincode', 'postalCode'],
] as const

const bankFields = [
  ['Bank name', 'bankName', 'bank'],
  ['Account holder name', 'accountHolderName', 'bankAccountHolderName', 'accountName', 'beneficiaryName', 'holderName'],
  ['Bank account number', 'accountNumber', 'bankAccountNumber', 'accountNo', 'bankAccountNo', 'accNumber', 'accNo'],
  ['IFSC', 'ifsc', 'ifscCode', 'bankIfsc', 'bankIfscCode'],
  ['Branch', 'branchName', 'bankBranchName', 'bankBranch', 'branch'],
  ['Account type', 'accountType', 'bankAccountType'],
  ['Merchant ID', 'merchantId'], ['UPI ID (optional)', 'upiId', 'upi', 'vpa', 'upiAddress'],
] as const

const bankReviewFields = [
  ...bankFields,
  ['Masked account number', 'maskedAccountNumber', 'accountNumberMasked', 'maskedBankAccountNumber'],
  ['Account number ending', 'accountLast4', 'accountNumberLast4', 'bankAccountLast4', 'last4'],
  ['Routing number', 'routingNumber', 'abaRoutingNumber', 'sortCode'],
  ['SWIFT / BIC', 'swiftCode', 'swift', 'bic'],
  ['IBAN', 'iban'],
] as const

const bankContainers = /^(?:bank|bankdetails|bankaccount|bankaccountdetails|bankingdetails|payoutdetails|payoutaccount|settlementdetails)$/
const pendingBankContainers = /^pending(?:bank|bankdetails|bankaccount|bankaccountdetails|bankingdetails|payoutdetails|payoutaccount|settlementdetails)$/
const approvedBankContainers = /^(?:approved|verified|current)(?:bank|bankdetails|bankaccount|bankaccountdetails|payoutaccount)$/

const documentLabels = [
  ['pan', 'PAN document'], ['gst', 'GST registration certificate'],
  ['registration', 'Business registration proof'], ['ownerIdentity', 'Owner identity proof'],
] as const

const documentKinds = new Map<string, string>([
  ['pan', 'pan'], ['pandocument', 'pan'], ['pancard', 'pan'],
  ['gst', 'gst'], ['gstin', 'gst'], ['gstcertificate', 'gst'], ['gstregistrationcertificate', 'gst'],
  ['registration', 'registration'], ['registrationproof', 'registration'], ['businessregistrationproof', 'registration'],
  ['owneridentity', 'ownerIdentity'], ['owneridentityproof', 'ownerIdentity'],
])

const documentCollections = /^(?:kyc|business|uploaded|registration|verification|supporting)?(?:documents|uploads|attachments|files|documenturls|documentpaths)$/
const documentUrlFields = ['originalUrl', 'downloadUrl', 'fileUrl', 'documentUrl', 'attachmentUrl', 'url', 'signedUrl', 'viewUrl', 'uri']
const documentPathFields = ['path', 'storagePath', 'fullPath', 'filePath', 'documentPath', 'storageUrl', 'gsUrl']

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function hasValue(value: unknown) {
  if (value == null) return false
  if (typeof value === 'string') return Boolean(value.trim())
  if (Array.isArray(value)) return value.some(hasValue)
  if (record(value) && Object.getPrototypeOf(value) === Object.prototype) return Object.values(value).some(hasValue)
  return true
}

function fieldKey(key: string) {
  return key.toLowerCase().replace(/[^a-z0-9]/g, '')
}

function getField(source: Record<string, unknown> | undefined, ...keys: string[]) {
  if (!source) return undefined
  for (const key of keys) {
    if (Object.hasOwn(source, key) && hasValue(source[key])) return source[key]
    const alias = Object.keys(source).find((candidate) => fieldKey(candidate) === fieldKey(key) && hasValue(source[candidate]))
    if (alias) return source[alias]
  }
}

function containers(source: Record<string, unknown> | undefined, ...keys: string[]) {
  return keys.map((key) => getField(source, key)).filter(record)
}

function mergeDetails(base: Record<string, unknown>, source: Record<string, unknown> = {}) {
  const result = { ...base }
  for (const [field, value] of Object.entries(source)) {
    if (['__proto__', 'constructor', 'prototype'].includes(field) || !hasValue(value)) continue
    const key = Object.keys(result).find((existing) => fieldKey(existing) === fieldKey(field)) ?? field
    const previous = result[key]
    result[key] = record(value) && Object.getPrototypeOf(value) === Object.prototype && record(previous)
      ? mergeDetails(previous, value)
      : value
  }
  return result
}

function displayValue(value: unknown) {
  if (typeof value === 'string') return value.trim()
  if (typeof value === 'number' && Number.isFinite(value)) return String(value)
  return ''
}

function detailValue(value: unknown): string {
  if (typeof value === 'boolean') return value ? 'Yes' : 'No'
  if (record(value) && typeof value.toDate === 'function') return detailValue(value.toDate())
  if (value instanceof Date) {
    return Number.isFinite(value.getTime())
      ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(value)
      : ''
  }
  return displayValue(value)
}

function collectBankDetails(sources: unknown[], separateBankRecord: unknown) {
  const bank: Record<string, unknown> = {}
  const pending: Record<string, unknown> = {}
  const approved: Record<string, unknown> = {}
  const stored: Record<string, unknown> = {}

  function collect(source: unknown, destination: Record<string, unknown>, bankRecord = false) {
    if (!record(source) || Object.getPrototypeOf(source) !== Object.prototype) return
    for (const [, key, ...aliases] of bankFields) {
      const value = detailValue(getField(source, key, ...aliases))
      if (value) destination[key] = value
    }
    for (const [key, value] of Object.entries(source)) {
      const normalized = fieldKey(key)
      if (pendingBankContainers.test(normalized)) collect(value, pending, true)
      else if (approvedBankContainers.test(normalized)) collect(value, approved, true)
      else if (bankContainers.test(normalized)) collect(value, destination, true)
      else if (/^(?:business|registration|registrationdetails|businessdetails|kyc|kycdetails|details|data|application)$/.test(normalized) ||
        (bankRecord && /^(?:account|accountdetails|beneficiary)$/.test(normalized))) collect(value, destination, bankRecord)
    }
  }

  for (const source of sources) collect(source, bank)
  collect(separateBankRecord, stored, true)
  const savedAccount = Object.keys(stored).length ? stored : approved
  return { bank: Object.keys(savedAccount).length ? savedAccount : bank, pending }
}

function fieldLabel(key: string) {
  const words = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return words.charAt(0).toUpperCase() + words.slice(1)
}

function isCredential(key: string) {
  return /password|passphrase|secret|token|privatekey|apikey|authorization|credential|recoverycode|^(pin|otp|cvv|cvc)$/.test(fieldKey(key))
}

type DetailRow = { label: string; value: string }

function additionalDetails(
  sources: readonly (Record<string, unknown> | undefined)[],
  displayed: Map<string, Set<string>>,
) {
  const rows = new Map<string, DetailRow>()

  function addField(value: unknown, path: string[]) {
    const key = path.at(-1) ?? ''
    const normalized = fieldKey(key)
    if (isCredential(key) || logoFields.test(normalized) || documentCollections.test(normalized) ||
      ((isNamedDocument(key) || documentKinds.has(normalized)) && isFileReference(value))) return
    if (Array.isArray(value)) {
      value.forEach((item, index) => addField(item, [...path, String(index + 1)]))
      return
    }
    const formatted = detailValue(value)
    if (formatted) {
      if (path.length === 1 && displayed.get(fieldKey(key))?.has(formatted)) return
      const label = path.map(fieldLabel).join(' / ')
      rows.set(JSON.stringify([path.map(fieldKey), formatted]), { label, value: formatted })
    } else if (record(value) && Object.getPrototypeOf(value) === Object.prototype) {
      for (const [field, item] of Object.entries(value)) addField(item, [...path, field])
    }
  }

  for (const source of sources) {
    for (const [field, value] of Object.entries(source ?? {})) addField(value, [field])
  }
  return [...rows.entries()]
}

function documentFile(document?: Record<string, unknown>) {
  const file = containers(document, 'metadata', 'file', 'attachment').reduce(mergeDetails, document ?? {})
  const reference = getField(document, 'file', 'attachment')
  if (typeof reference !== 'string' || !reference.trim()) return file
  return secureDocumentUrl(reference.trim()) ? { url: reference.trim(), ...file } : { path: reference.trim(), ...file }
}

function documentUrl(file: Record<string, unknown>) {
  return documentUrlFields.map((key) => secureDocumentUrl(getField(file, key))).find(Boolean)
}

function documentPath(file: Record<string, unknown>) {
  return displayValue(getField(file, ...documentPathFields))
}

function unnamedDocument(kind: unknown, file: Record<string, unknown>) {
  const label = displayValue(getField(file, 'label', 'documentName', 'title', 'originalFileName', 'fileName', 'name'))
  return fieldKey(displayValue(kind)) === 'document' && (!label || fieldKey(label) === 'document')
}

function documentReferences(file: Record<string, unknown>) {
  return [documentPath(file), documentUrl(file)].filter((value): value is string => Boolean(value)).flatMap((source) => {
    const url = URL.parse(source)
    const storageObject = url?.hostname === 'firebasestorage.googleapis.com'
      ? /^\/v0\/b\/([^/]+)\/o\/(.+)$/.exec(url.pathname)?.slice(1)
      : url?.hostname === 'storage.googleapis.com' ? /^\/([^/]+)\/(.+)$/.exec(url.pathname)?.slice(1)
        : url?.protocol === 'gs:' ? [url.hostname, url.pathname.slice(1)]
          : !url && auth.app.options.storageBucket ? [auth.app.options.storageBucket, source] : undefined
    if (!storageObject?.[1]) return [source]
    try {
      return [source, JSON.stringify([storageObject[0], url ? decodeURIComponent(storageObject[1]) : storageObject[1]])]
    } catch {
      return [source]
    }
  })
}

function hideDuplicateUnnamedDocuments(
  documents: ReturnType<typeof collectDocuments>,
  confirmedReferences?: ReadonlyMap<string, string[]>,
) {
  const rows = documents.map(([key, document]) => {
    const file = documentFile(document)
    return { key, document, unnamed: unnamedDocument(document.kind, file), references: confirmedReferences?.get(key) ?? documentReferences(file) }
  })
  const namedReferences = new Set(rows.flatMap(({ unnamed, references }) => unnamed ? [] : references))
  return rows.filter(({ unnamed, references }) => !unnamed || !references.some((reference) => namedReferences.has(reference)))
    .map(({ key, document }): [string, Record<string, unknown>] => [key, document])
}

function isNamedDocument(key: string) {
  const normalized = fieldKey(key)
  return /(?:document|proof|certificate|card)(?:downloadurl|storagepath|fileurl|url|path|file|upload)?$/.test(normalized) ||
    /^(?:pan|gst|gstin|aadhaar|aadhar|owneridentity)(?:downloadurl|storagepath|fileurl|url|path|file|upload)$/.test(normalized)
}

function isFileReference(value: unknown): boolean {
  if (typeof value === 'string') return /^(?:https:\/\/|gs:\/\/)|\.[a-z0-9]{2,8}(?:[?#].*)?$/i.test(value.trim())
  if (Array.isArray(value)) return value.some(isFileReference)
  if (!record(value)) return false
  const file = documentFile(value)
  return Boolean(documentUrl(file) || documentPath(file) || isFileReference(getField(value, 'file', 'attachment')))
}

function findDocumentSources(source: unknown): unknown[] {
  if (Array.isArray(source)) return source.flatMap(findDocumentSources)
  if (!record(source) || Object.getPrototypeOf(source) !== Object.prototype) return []
  return Object.entries(source).flatMap(([key, value]) => {
    if (documentCollections.test(fieldKey(key))) return [value]
    if ((isNamedDocument(key) || documentKinds.has(fieldKey(key))) && isFileReference(value)) return [{ [key]: value }]
    return findDocumentSources(value)
  })
}

function collectDocuments(sources: unknown[], keepDistinctFiles = false) {
  const documents = new Map<string, Record<string, unknown>>()
  for (const source of sources) {
    const entries: (readonly [string | undefined, unknown])[] = Array.isArray(source) ? source.map((entry) => [undefined, entry] as const) :
      record(source) ? (documentUrl(documentFile(source)) || documentPath(documentFile(source))
        ? [[undefined, source] as const] : Object.entries(source)) :
        isFileReference(source) ? [[undefined, source] as const] : []
    for (const [key, item] of entries.flatMap(([key, item]) =>
      Array.isArray(item) ? item.map((file) => [key, file] as const) : [[key, item] as const])) {
      const entry = record(item) ? item : typeof item === 'string' && item.trim() ?
        (secureDocumentUrl(item.trim()) ? { url: item.trim() } : { path: item.trim() }) : undefined
      if (!entry) continue
      const file = documentFile(entry)
      const url = documentUrl(file)
      const path = documentPath(file)
      const raw = displayValue(getField(entry, 'kind', 'documentType', 'documentKind') ?? key ??
        getField(file, 'label', 'name', 'fileName', 'filename', 'type')) || (url || path ? 'Document' : '')
      if (!raw) continue
      const normalized = fieldKey(raw).replace(/(downloadurl|storagepath|fileurl|url|path|file)$/, '')
      const kind = documentKinds.get(normalized) ?? raw
      const identity = keepDistinctFiles ? path || url || displayValue(getField(file, 'id', 'documentId', 'fileName', 'name')) || kind : kind
      const previous = documents.get(identity)
      if (previous && unnamedDocument(kind, file) && !unnamedDocument(previous.kind, documentFile(previous))) {
        documents.set(identity, mergeDetails(entry, previous))
      } else {
        documents.set(identity, { ...mergeDetails(previous ?? {}, entry), kind })
      }
    }
  }
  return [...documents.entries()]
}

function secureDocumentUrl(value: unknown) {
  if (typeof value !== 'string') return undefined
  const url = URL.parse(value)
  return url?.protocol === 'https:' && !url.username && !url.password ? url.href : undefined
}

function DocumentView({ label, businessId, kind }: {
  label: string; businessId?: string; kind: string
}) {
  const [opening, setOpening] = useState(false)
  const [error, setError] = useState('')

  async function openDocument() {
    if (!businessId || opening) return
    const tab = window.open('about:blank', '_blank')
    if (!tab) { setError('Allow pop-ups to view the document.'); return }
    tab.opener = null
    setOpening(true)
    setError('')
    try {
      const signedUrl = secureDocumentUrl(await requestKycDocumentUrl(businessId, kind))
      if (!signedUrl) throw new Error('Firebase did not return a document link.')
      if (!tab.closed) tab.location.replace(signedUrl)
    } catch (reason) {
      tab.close()
      setError(firebaseError(reason))
    } finally {
      setOpening(false)
    }
  }

  return <>
    <button className="approval-view" type="button" disabled={!businessId || opening} onClick={() => void openDocument()} aria-label={`View ${label} (opens in a new tab)`}>
      {opening ? 'Opening…' : 'View'} <ExternalLink size={13} aria-hidden="true" />
    </button>
    {error && <span className="admin-error" role="alert">{error}</span>}
  </>
}

function documentFormat(file: Record<string, unknown>) {
  const url = documentUrl(file)
  const link = url ? URL.parse(url) : null
  const mime = [getField(file, 'contentType', 'mimeType', 'mime'), getField(file, 'type'), link?.searchParams.get('response-content-type')]
    .map((value) => displayValue(value).split(';')[0].trim().toLowerCase())
    .find((value) => value.includes('/') && value !== 'application/octet-stream') ?? ''
  const officeFormats: Record<string, string> = {
    'application/msword': 'DOC',
    'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'DOCX',
    'application/vnd.ms-excel': 'XLS',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'XLSX',
    'image/svg+xml': 'SVG',
    'text/plain': 'TXT',
  }
  if (officeFormats[mime]) return officeFormats[mime]
  const subtype = /^(?:image|text|video|audio|application)\/([a-z0-9]+)$/.exec(mime)?.[1]
  if (subtype) return subtype.toUpperCase()
  const savedFormat = /^\.?([a-z0-9]{1,8})$/i.exec(displayValue(getField(file, 'fileFormat', 'extension', 'fileExtension')))?.[1]
  if (savedFormat) return savedFormat.toUpperCase()
  const disposition = link?.searchParams.get('response-content-disposition')
  const filename = disposition?.match(/filename\*?=(?:UTF-8'')?"?([^";]+)/i)?.[1].trim()
  const extension = [getField(file, 'originalFileName', 'fileName', 'name'), documentPath(file), filename, link?.pathname]
    .map((value) => /\.([a-z0-9]{1,8})$/i.exec(displayValue(value))?.[1]).find(Boolean)
  return extension?.toUpperCase()
}

function isDocumentReviewed(file: Record<string, unknown>) {
  const review = getField(file, 'review')
  const reviewFields = record(review) ? review : undefined
  const flag = getField(file, 'reviewed', 'isReviewed', 'verified', 'isVerified') ?? getField(reviewFields, 'reviewed', 'verified')
  if (typeof flag === 'boolean') return flag
  const state = fieldKey(displayValue(getField(file, 'reviewStatus', 'verificationStatus', 'approvalStatus') ??
    getField(reviewFields, 'status', 'decision') ?? getField(file, 'status')))
  if (['reviewed', 'approved', 'verified', 'rejected'].includes(state)) return true
  if (['pending', 'unreviewed', 'unverified', 'pendingreview'].includes(state)) return false
  if (hasValue(getField(file, 'reviewedAt', 'verifiedAt', 'approvedAt') ?? getField(reviewFields, 'reviewedAt', 'verifiedAt'))) return true
}

async function storedDocumentFormat(source: string) {
  const metadata = await readBusinessFileMetadata(source).catch(() => undefined)
  return metadata && documentFormat({ contentType: metadata.contentType, fileName: metadata.name })
}

function DocumentFormat({ file }: { file: Record<string, unknown> }) {
  const format = documentFormat(file)
  const source = format ? undefined : documentPath(file) || documentUrl(file)
  const [stored, setStored] = useState<{ source: string; format?: string }>()

  useEffect(() => {
    if (!source) return
    let active = true
    void storedDocumentFormat(source).then((format) => {
      if (active) setStored({ source, format })
    })
    return () => { active = false }
  }, [source])

  return <span className="business-document-format">
    {format || (source && stored?.source !== source ? 'Checking format…' :
      (stored?.source === source && stored?.format) || 'Format unavailable')}
  </span>
}

function PublishedDocuments({ documents, businessId, detailsLoading, emptyMessage, approved }: {
  documents: ReturnType<typeof collectDocuments>; businessId?: string; detailsLoading: boolean; emptyMessage: string; approved: boolean
}) {
  const labels = new Map<string, string>(documentLabels)
  const missingKinds = documentLabels.map(([kind]) => kind)
    .filter((kind) => !documents.some(([, document]) => document.kind === kind)).join(',')
  const lookupKey = !detailsLoading && businessId && missingKinds ? JSON.stringify([businessId, missingKinds]) : undefined
  const [lookup, setLookup] = useState<{
    key: string; files: ReturnType<typeof collectDocuments>; references: Map<string, string[]>; error?: string
  }>()

  useEffect(() => {
    if (!businessId || !missingKinds || !lookupKey) return
    let active = true
    const kinds = missingKinds.split(',')
    void Promise.allSettled(kinds.map(async (kind) => {
      const response = await requestKycDocument(businessId, kind)
      const metadata = [response.data, ...containers(response.data, 'document')].filter(record).reduce(mergeDetails, {})
      const url = secureDocumentUrl(response.url) ?? documentUrl(metadata)
      if (!url) return undefined
      const file = documentFile({ ...metadata, url })
      const fileFormat = documentFormat(file) ?? await storedDocumentFormat(documentPath(file) || url)
      // Confirm the file is available here and request a fresh signed URL when View is clicked.
      return [`verified-${kind}`, { kind, fileFormat, reviewed: isDocumentReviewed(file) }, documentReferences(file)] as const
    })).then((results) => {
      const failure = results.find((result) => result.status === 'rejected' &&
        !firebaseError(result.reason).startsWith('functions/not-found:'))
      if (active) {
        const found = results.flatMap((result) => result.status === 'fulfilled' && result.value ? [result.value] : [])
        setLookup({
          key: lookupKey,
          files: found.map(([key, document]) => [key, document]),
          references: new Map(found.map(([key, , references]) => [key, references])),
          error: failure?.status === 'rejected' ? firebaseError(failure.reason) : undefined,
        })
      }
    })
    return () => { active = false }
  }, [businessId, missingKinds, lookupKey])

  const checked = lookup?.key === lookupKey ? lookup : undefined
  const files = hideDuplicateUnnamedDocuments([...documents, ...(checked?.files ?? [])], checked?.references)
  const kindCounts = new Map<unknown, number>()
  for (const [, document] of files) kindCounts.set(document.kind, (kindCounts.get(document.kind) ?? 0) + 1)

  return <section className="approval-group">
    <h4>Documents</h4>
    {files.length ? <ul className="business-documents">
      {files.map(([key, document]) => {
        const kind = displayValue(document.kind)
        const file = documentFile(document)
        const storedLabel = displayValue(getField(file, 'label', 'documentName', 'title', 'originalFileName', 'fileName', 'name'))
        const label = (fieldKey(storedLabel) === 'document' ? '' : storedLabel) || labels.get(kind) || fieldLabel(kind)
        const fileReview = isDocumentReviewed(file)
        const reviewed = fileReview ?? approved
        return <li key={key} className="business-document">
          <div className="business-document-name"><FileText size={20} aria-hidden="true" /><span>{label}</span></div>
          <DocumentFormat file={file} />
          <span className={reviewed ? 'business-document-reviewed' : 'business-document-format'}
            title={fileReview === undefined && approved ? 'Based on the saved business approval' : undefined}>
            {reviewed ? 'Reviewed' : 'Review not recorded'}
          </span>
          <div className="business-document-action">
            <DocumentView label={label} kind={kind}
              businessId={kindCounts.get(kind) === 1 && kind !== 'Document' ? businessId : undefined} />
          </div>
        </li>
      })}
    </ul> : <p className="business-documents-empty">
      {lookupKey && !checked ? 'Checking for uploaded documents…' :
        checked?.error ? 'Could not check for uploaded documents. Please try again.' : emptyMessage}
    </p>}
  </section>
}

function logoSources(value: unknown): string[] {
  if (!record(value)) return []
  return Object.entries(value).flatMap(([field, item]) => {
    if (!logoFields.test(fieldKey(field))) return []
    if (typeof item === 'string') return item.trim() ? [item.trim()] : []
    if (!record(item)) return []
    return ['downloadUrl', 'url', 'uri', 'storagePath', 'fullPath', 'path']
      .map((key) => getField(item, key)).filter((entry): entry is string => typeof entry === 'string' && Boolean(entry.trim()))
  })
}

type LogoCandidate = { source: string; resolve: boolean }

function BusinessLogo({ candidates, name }: { candidates: LogoCandidate[]; name: string }) {
  const [index, setIndex] = useState(0)
  const [resolved, setResolved] = useState<{ index: number; url: string }>()
  const candidate = candidates[index]
  const source = candidate?.source
  const shouldResolve = candidate?.resolve

  useEffect(() => {
    if (!source || !shouldResolve) return
    let active = true
    void resolveBusinessFileUrl(source).then((url) => {
      if (active) setResolved({ index, url })
    }).catch(() => { if (active) setIndex((current) => current + 1) })
    return () => { active = false }
  }, [source, shouldResolve, index])

  if (!candidate) return <span className="approval-logo">Logo unavailable</span>
  const url = candidate.resolve ? (resolved?.index === index ? resolved.url : '') : candidate.source
  if (!url) return <span className="approval-logo" role="status">Loading logo…</span>
  return <img key={index} className="approval-logo" src={url} alt={`${name} logo`} loading="lazy"
    referrerPolicy="no-referrer" onError={() => setIndex((current) => current === index ? current + 1 : current)} />
}

export function BusinessRecordLogo({ business, name, fallback, showPlaceholder = false }: {
  business: BusinessApplication; name: string; fallback?: BusinessApplication; showPlaceholder?: boolean
}) {
  const candidates = [business, fallback].flatMap((item) => {
    const sources = [...new Set([item, ...containers(item, 'business', 'registration', 'businessDetails')].flatMap(logoSources))]
    const direct = sources.flatMap((source) => secureDocumentUrl(source) ? [{ source, resolve: false }] : [])
    return [...direct, ...sources.map((source) => ({ source, resolve: true }))]
  })
  return candidates.length || showPlaceholder
    ? <BusinessLogo key={JSON.stringify(candidates)} candidates={candidates} name={name} /> : null
}

function RegistrationDetails({ application }: { application: BusinessApplication }) {
  const businessEmail = displayValue(getField(application, ...businessEmailKeys)).toLowerCase()
  return <dl className="approval-details">
    {registrationFields.map(([label, ...keys]) => {
      const value = detailValue(getField(application, ...keys))
      if (!value || (label === 'Contact email on file' && value.toLowerCase() === businessEmail)) return null
      const date = label === 'Submitted at' && value ? new Date(value) : undefined
      const formatted = date && Number.isFinite(date.getTime())
        ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
        : value
      return <div key={label}><dt>{label}</dt><dd>{formatted}</dd></div>
    })}
  </dl>
}

function KycFields({ fields, values, showMissing = false }: {
  fields: readonly (readonly [string, ...string[]])[]
  values?: Record<string, unknown>
  showMissing?: boolean
}) {
  return <dl className="approval-details">
    {fields.map(([label, ...keys]) => {
      const value = detailValue(getField(values, ...keys))
      return value || showMissing ? <div key={label}><dt>{label}</dt><dd>{value || 'Not provided'}</dd></div> : null
    })}
  </dl>
}

function comparablePhone(value: unknown) {
  return displayValue(value).replace(/\D/g, '').replace(/^(?:0091|91)(?=\d{10}$)/, '')
}

function KycDetails({ application, reviewingApplication }: { application: BusinessApplication; reviewingApplication: boolean }) {
  const details = record(application.kycDetails) ? application.kycDetails : undefined
  const contact = [...containers(details, 'contact', 'contactDetails', 'address', 'addressDetails'), details].filter(record).reduce(mergeDetails, {})
  const registrationEmails = [getField(application, ...businessEmailKeys), getField(application, 'contactEmail')]
    .map((email) => displayValue(email).toLowerCase()).filter(Boolean)
  const registrationPhone = comparablePhone(getField(application, ...businessPhoneKeys))
  const contactFields = kycFields.filter(([label, ...keys]) => {
    const value = getField(contact, ...keys)
    if (label === 'Email') return !registrationEmails.includes(displayValue(value).toLowerCase())
    if (label === 'Mobile number') return !registrationPhone || comparablePhone(value) !== registrationPhone
    return true
  })
  const labels = new Map<string, string>(documentLabels)
  const listed = new Map(collectDocuments([application.kycDocuments]))
  const gstin = displayValue(getField(application, 'gstin', 'gstNumber'))
  const documentRows = reviewingApplication ? [...new Set([
    ...documentLabels.filter(([kind]) => kind !== 'gst' || gstin).map(([kind]) => kind), ...listed.keys(),
  ])] : []

  return <>
    {contactFields.some(([, ...keys]) => detailValue(getField(contact, ...keys))) && <section className="approval-group">
      <h4>KYC contact and address</h4>
      <KycFields fields={contactFields} values={contact} />
    </section>}
    {documentRows.length > 0 && <section className="approval-group">
      <h4>KYC documents</h4>
      <dl className="approval-details">
        {documentRows.map((kind) => {
          const document = listed.get(kind)
          const label = labels.get(kind) || displayValue(document?.label || document?.name) ||
            kind.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
          return <div key={kind}>
            <dt>{label}</dt>
            <dd className="approval-document">
              {document && <span>Submitted</span>}
              <DocumentView label={label} businessId={application.businessId} kind={kind} />
            </dd>
          </div>
        })}
      </dl>
    </section>}
  </>
}

const approvedBankFields = [
  ['UPI ID', 'upiId'],
  ['Bank name', 'bankName'],
  ['Account holder name', 'accountHolderName'],
  ['IFSC', 'ifsc'],
  ['Account number ending', 'last4'],
] as const

function ApprovedBankDetails({ businessId }: { businessId: string }) {
  const [result, setResult] = useState<{ summary?: ApprovedBankSummary; error?: string }>()
  useEffect(() => {
    let active = true
    void loadApprovedBankSummary(businessId).then((summary) => {
      if (active) setResult({ summary })
    }).catch((error) => {
      if (active) setResult({ error: firebaseError(error) })
    })
    return () => { active = false }
  }, [businessId])

  if (!result) return <p role="status">Loading bank details...</p>
  if (result.error) return <p role="alert">Could not load approved bank details. {result.error}</p>
  if (!result.summary) return <p>No bank details were saved for this approval</p>
  return <KycFields fields={approvedBankFields} values={result.summary} showMissing />
}

const bankReviewStatusKeys = [
  'bankReviewStatus', 'bankVerificationStatus', 'bankAccountStatus', 'reviewStatus', 'verificationStatus', 'status', 'decision',
]

function PaymentVerification({ payment, application }: {
  payment: Record<string, unknown>; application: BusinessApplication
}) {
  const { businessId } = application
  const bankSources = [...containers(payment, 'bankVerification', 'bankReview', 'bankAccountVerification', 'bankAccountReview', 'bank'), payment]
  const bankField = (...keys: string[]) => bankSources.map((source) => getField(source, ...keys)).find(hasValue)
  const status = displayValue(bankField(...bankReviewStatusKeys))
  const verified = bankField('bankVerified', 'isBankVerified', 'bankAccountVerified', 'verified')
  const reviewedAt = bankField('bankReviewedAt', 'bankVerifiedAt', 'reviewedAt', 'verifiedAt', 'approvedAt', 'decidedAt')
  if (!matchesRegistration(application, displayValue(bankField('registrationRevision')), dateOf(reviewedAt))) {
    return <p>No bank verification record found for this registration.</p>
  }
  const approved = status ? ['approved', 'verified'].includes(fieldKey(status))
    : verified === true || (verified !== false && hasValue(bankField('approvedAt', 'bankVerifiedAt', 'verifiedAt')))
  return <>
    <KycFields fields={[['Verification status', 'status'], ['Reviewed at', 'reviewedAt']]} values={{
      status: status ? fieldLabel(status)
        : approved ? 'Approved' : verified === false ? 'Not verified' : 'Status not recorded',
      reviewedAt,
    }} />
    {approved && businessId && <ApprovedBankDetails
      key={JSON.stringify([businessId, payment.registrationRevision, dateOf(payment.updatedAt)?.getTime()])}
      businessId={businessId} />}
  </>
}

const businessDetailTabs = [
  { id: 'registration', label: 'Business Registration', icon: ClipboardList },
  { id: 'bank', label: 'Bank Verification', icon: Landmark },
  { id: 'documents', label: 'Documents', icon: FileText },
] as const

type BusinessDetailTab = typeof businessDetailTabs[number]['id']

function BusinessDetailSections({ panels }: { panels: Record<BusinessDetailTab, ReactNode> }) {
  const [selected, setSelected] = useState<BusinessDetailTab>('registration')
  const id = useId()

  return <>
    <div className="business-detail-tabs" role="tablist" aria-label="Business detail sections">
      {businessDetailTabs.map(({ id: tab, label, icon: Icon }, index) => <button key={tab} type="button" role="tab"
        id={`${id}-${tab}-tab`} aria-controls={`${id}-${tab}-panel`} aria-selected={selected === tab}
        tabIndex={selected === tab ? 0 : -1} onClick={() => setSelected(tab)} onKeyDown={(event) => {
          const last = businessDetailTabs.length - 1
          const next = event.key === 'ArrowLeft' ? (index + last) % businessDetailTabs.length
            : event.key === 'ArrowRight' ? (index + 1) % businessDetailTabs.length
              : event.key === 'Home' ? 0 : event.key === 'End' ? last : undefined
          if (next === undefined) return
          event.preventDefault()
          setSelected(businessDetailTabs[next].id)
          event.currentTarget.parentElement?.querySelectorAll('button')[next]?.focus()
        }}>
        <Icon size={18} strokeWidth={1.75} aria-hidden="true" /><span>{label}</span>
      </button>)}
    </div>
    {businessDetailTabs.map(({ id: tab }) => <div key={tab} className="business-detail-panel approval-groups"
      role="tabpanel" id={`${id}-${tab}-panel`} aria-labelledby={`${id}-${tab}-tab`}
      hidden={selected !== tab} tabIndex={0}>
      {(tab !== 'bank' || selected === tab) && panels[tab]}
    </div>)}
  </>
}

export function BusinessRecordDetails({ application, reviewingApplication = false, sourceRecords = [] }: {
  application: BusinessApplication; reviewingApplication?: boolean; sourceRecords?: (Record<string, unknown> | undefined)[]
}) {
  const { businessId, registrationRevision } = application
  const [loaded, setLoaded] = useState<{ key: string; details: SubmittedBusinessDetails }>()
  const [storedPayment, setStoredPayment] = useState<{ businessId: string; payment?: Record<string, unknown>; error?: string }>()
  const detailsKey = JSON.stringify([businessId, registrationRevision])
  const submitted = loaded?.key === detailsKey ? { ...loaded.details } : undefined
  if (submitted) {
    for (const key of ['response', 'registration', 'details', 'application', 'kyc', 'bank'] as const) {
      const source = submitted[key]
      if (!source) continue
      const revision = displayValue(source.registrationRevision)
      if (!matchesRegistration(application, revision, dateOf(source.createdAt))) delete submitted[key]
    }
  }
  const detailsLoading = Boolean(businessId && (!submitted || submitted.loading))
  const paymentResult = storedPayment?.businessId === businessId ? storedPayment : undefined
  const missingPayment = paymentResult && !paymentResult.payment && !paymentResult.error
  const approvedWithoutPayment = missingPayment && businessId && businessReviewStatus(application) === 'approved'
  const showLegacyBankDetails = !reviewingApplication && !approvedWithoutPayment && (!businessId || missingPayment)

  useEffect(() => {
    if (!businessId) return
    return watchSubmittedBusinessDetails(businessId, (details) => setLoaded({ key: detailsKey, details }))
  }, [businessId, detailsKey])

  useEffect(() => {
    if (!businessId || reviewingApplication) return
    return watchBusinessPaymentVerification(businessId, (result) => setStoredPayment({ businessId, ...result }))
  }, [businessId, reviewingApplication])

  const response = submitted?.response
  const registrationSections = ['business', 'registration', 'registrationDetails', 'businessDetails']
  const saved = [...containers(application, ...registrationSections),
    submitted?.registration, submitted?.details, submitted?.application,
    response, ...containers(response, ...registrationSections)].filter(record).reduce(mergeDetails, {})
  const kyc = [...containers(application, 'kyc'), submitted?.kyc, ...containers(response, 'kyc'), ...containers(saved, 'kyc')]
    .filter(record).reduce(mergeDetails, {})
  const kycDetails = [...containers(application, 'kycDetails'), ...containers(kyc, 'details', 'kycDetails'),
    ...containers(saved, 'kycDetails')].reduce(mergeDetails, {})
  const documentSources = [application, ...sourceRecords, kyc, kycDetails, saved,
    submitted?.registration, submitted?.details, submitted?.application, response].flatMap(findDocumentSources)
  const documents = hideDuplicateUnnamedDocuments(collectDocuments(documentSources, !reviewingApplication))
  const { bank, pending } = showLegacyBankDetails
    ? collectBankDetails([application, ...sourceRecords, submitted?.registration,
      submitted?.details, submitted?.application, response, kyc, kycDetails], submitted?.bank)
    : { bank: {}, pending: {} }
  const hasBank = Object.keys(bank).length > 0
  const hasPendingBank = Object.keys(pending).length > 0
  const bankLoadError = submitted?.errors.find(({ source }) => source.startsWith('bankdetails/')) ??
    (submitted && !submitted.sourceStatus.length ? submitted.errors[0] : undefined)
  const data: BusinessApplication = {
    ...mergeDetails(application, saved),
    businessId,
    businessEmail: displayValue(getField(saved, 'businessEmail', 'businessEmailAddress')) ||
      displayValue(getField(application, 'businessEmail', 'businessEmailAddress')) || displayValue(getField(saved, 'email')),
    businessPhone: displayValue(getField(saved, 'businessPhone', 'businessMobileNumber')) ||
      displayValue(getField(application, 'businessPhone', 'businessMobileNumber')) || displayValue(getField(saved, 'mobile', 'mobileNumber')),
    kycDetails,
    kycDocuments: documents.map(([, document]) => document),
  }
  const hasDocuments = documents.length > 0
  const kycRecord = submitted?.sourceStatus.find(({ source }) => source.startsWith('business kyc/'))
  const detailErrors = submitted?.errors.filter(({ source }) => !reviewingApplication || !source.startsWith('bankdetails/')) ?? []
  const hasRegistrationDetails = registrationFields.some(([, ...keys]) => detailValue(getField(data, ...keys)))

  const registration = <>
    {detailsLoading && <p className="business-detail-status" role="status">Loading submitted details…</p>}
    {submitted && (detailErrors.length > 0 || (reviewingApplication && !detailsLoading && !hasDocuments)) ? <details className="business-detail-status">
      <summary>{detailErrors.length ? 'Some submitted details could not be loaded' : 'KYC documents were not returned'}</summary>
      <ul>
        {detailErrors.map(({ source, error }) => <li key={source}>
          <code>{reviewingApplication ? source : source.split('/').filter((segment) => segment !== businessId).join('/')}</code> — {error}
        </li>)}
        {reviewingApplication && !hasDocuments && kycRecord && <li><code>{kycRecord.source}</code> — {kycRecord.exists
          ? 'Record found, but no usable document references were returned.'
          : 'No record found for this Business ID.'}</li>}
        {reviewingApplication && !hasDocuments && submitted.response && <li>The configured Firebase function returned no usable document references.</li>}
      </ul>
    </details> : null}
    {hasRegistrationDetails && <section className="approval-group">
      {reviewingApplication && <h4>Business registration</h4>}
      <RegistrationDetails application={data} />
    </section>}
    <KycDetails application={data} reviewingApplication={reviewingApplication} />
  </>

  if (reviewingApplication) return <div className="approval-groups">{registration}</div>

  return <BusinessDetailSections panels={{
    registration,
    bank: approvedWithoutPayment && businessId ? <section className="approval-group">
      <ApprovedBankDetails key={businessId} businessId={businessId} />
    </section> : showLegacyBankDetails ? <>
      <p className="business-detail-status">No bank verification record found.</p>
      {(hasBank || bankLoadError || !hasPendingBank) && <section className="approval-group">
        <h4>Bank details</h4>
        {hasBank && <KycFields fields={bankFields} values={bank} />}
        {bankLoadError ? <p>Could not load all bank details. {bankLoadError.error}</p>
          : !hasBank && <p>{detailsLoading || submitted?.bankLoading ? 'Loading bank details…' : 'No bank details were returned for this business.'}</p>}
      </section>}
      {hasPendingBank && <section className="approval-group">
        <h4>Pending bank details</h4>
        <KycFields fields={bankFields} values={pending} />
      </section>}
    </> : <section className="approval-group">
      {paymentResult?.payment ? <PaymentVerification payment={paymentResult.payment} application={application} />
        : paymentResult?.error ? <p role="alert">Could not load bank verification. {paymentResult.error}</p>
          : <p role="status">Loading bank verification…</p>}
    </section>,
    documents: <PublishedDocuments documents={documents} businessId={businessId}
      approved={businessReviewStatus(application) === 'approved'}
      detailsLoading={detailsLoading}
      emptyMessage={detailsLoading ? 'Loading documents…' : submitted?.errors.length
        ? 'Could not check all document sources. See the loading warning above.'
        : 'No documents uploaded.'} />,
  }} />
}

// A successful review removes the item from Firebase's pending queue. Keep it
// read-only in this view without changing the shared pending count.
function useReviewedRows<T>(pending: T[], keyOf: (item: T) => string) {
  const [approved, setApproved] = useState(new Map<string, { item: T; index: number }>())
  const rows = pending.filter((item) => !approved.has(keyOf(item)))
  for (const { item, index } of [...approved.values()].sort((a, b) => a.index - b.index)) {
    rows.splice(index, 0, item)
  }
  return {
    rows,
    isApproved: (item: T) => approved.has(keyOf(item)),
    markApproved: (item: T, index: number) =>
      setApproved((previous) => new Map(previous).set(keyOf(item), { item, index })),
  }
}

function ApprovalCard({ application, approved, onReviewed }: {
  approved: boolean
  application: BusinessApplication; onReviewed: (businessId: string, title: string, decision: ReviewDecision) => void
}) {
  const { businessId, id, applicationId, registrationRevision } = application
  const [record, setRecord] = useState<Record<string, unknown>>()
  const [recordError, setRecordError] = useState('')
  const [reviewing, setReviewing] = useState<ReviewDecision>()
  const [showRejection, setShowRejection] = useState(false)
  const [reason, setReason] = useState('')
  const [approvalError, setApprovalError] = useState('')

  useEffect(() => {
    if (!businessId) return
    return watchBusinessRecord(businessId, (data) => {
      setRecord(data)
      setRecordError('')
    }, (message) => {
      setRecord(undefined)
      setRecordError(message)
    })
  }, [businessId])

  const details: BusinessApplication = {
    ...mergeDetails(application, record),
    businessEmail: displayValue(record?.businessEmail) || displayValue(record?.contactEmail) || displayValue(application.businessEmail),
    contactEmail: displayValue(application.contactEmail) || displayValue(record?.contactEmail),
    businessId,
    registrationRevision,
  }
  const identifier = businessId || id || applicationId
  const title = [details.businessName, details.name].find((value): value is string => typeof value === 'string' && Boolean(value.trim()))
    || identifier || 'Unnamed business'
  const changed = Boolean(record && ((record.registrationRevision || undefined) !== (registrationRevision || undefined) || record.published === true ||
    (typeof record.status === 'string' && record.status !== 'pending')))
  const hasTimestamp = (value: unknown): value is { toDate: () => Date } =>
    typeof value === 'object' && value !== null && 'toDate' in value && typeof value.toDate === 'function'
  const createdAt = hasTimestamp(record?.createdAt) ? record.createdAt.toDate().toISOString()
    : displayValue(record?.createdAt) || application.createdAt

  const reviewDisabled = !businessId || Boolean(reviewing) || changed || (!record && !recordError)

  async function review(decision: ReviewDecision) {
    if (!businessId || reviewDisabled || (decision === 'rejected' && !reason.trim())) return
    setReviewing(decision)
    setApprovalError('')
    try {
      await submitBusinessReview(businessId, decision, registrationRevision, decision === 'rejected' ? reason.trim() : undefined)
      onReviewed(businessId, title, decision)
    } catch (error) {
      setApprovalError(firebaseError(error))
    } finally {
      setReviewing(undefined)
    }
  }

  return <li>
    <div className="approval-heading">
      <BusinessRecordLogo business={details} name={title} />
      <div><h3>{title}</h3>{identifier && <small>Business ID {identifier}</small>}</div>
      <span className="approval-status">{approved ? 'Approved' : 'Pending'}</span>
    </div>
    <BusinessRecordDetails application={{ ...details, createdAt }} sourceRecords={[application, record]} reviewingApplication />
    {!approved && <div className="approval-actions">
      {recordError && <p role="status">Firestore business details could not be loaded. {recordError}</p>}
      {changed && !reviewing && <p role="alert">This application has changed. Reload the review queue before submitting a decision.</p>}
      {approvalError && <p className="admin-error" role="alert">{approvalError}</p>}
      {showRejection ? <form className="approval-rejection" onSubmit={(event) => {
        event.preventDefault()
        void review('rejected')
      }}>
        <label>
          Reason for rejection
          <textarea value={reason} onChange={(event) => setReason(event.target.value)}
            required maxLength={1000} rows={3} readOnly={Boolean(reviewing)} placeholder="Explain why this application is being rejected." />
        </label>
        <div className="approval-buttons">
          <button type="button" className="approval-cancel" disabled={Boolean(reviewing)} onClick={() => setShowRejection(false)}>Cancel</button>
          <button type="submit" className="approval-reject" disabled={reviewDisabled || !reason.trim()}>
            {reviewing === 'rejected' ? 'Rejecting…' : 'Confirm rejection'}
          </button>
        </div>
      </form> : <div className="approval-buttons">
        <button type="button" className="approval-reject" onClick={() => { setApprovalError(''); setShowRejection(true) }} disabled={reviewDisabled}>Reject</button>
        <button type="button" className="approval-publish" onClick={() => void review('approved')} disabled={reviewDisabled}>
          <Check size={17} aria-hidden="true" /> {reviewing === 'approved' ? 'Publishing…' : 'Approve and publish'}
        </button>
      </div>}
    </div>}
  </li>
}

function bankReviewDetails(account: Record<string, unknown>) {
  const values: Record<string, string> = {}
  const displayed = new Map<string, Set<string>>()
  for (const [, key, ...aliases] of bankReviewFields) {
    const value = detailValue(getField(account, key, ...aliases))
    if (!value) continue
    values[key] = value
    for (const alias of [key, ...aliases]) {
      const normalized = fieldKey(alias)
      const seen = displayed.get(normalized) ?? new Set<string>()
      seen.add(value)
      displayed.set(normalized, seen)
    }
  }
  const extra = additionalDetails([account], displayed).filter(([, { label, value }]) => {
    const key = fieldKey(label.split(' / ').at(-1) ?? label)
    return !displayed.get(key)?.has(value) && !secureDocumentUrl(value)
  })
  return { values, extra }
}

function BankVerificationCard({ request, approved, onDecision }: {
  approved: boolean
  request: BankReviewSummary; onDecision: (name: string, decision: ReviewDecision) => void
}) {
  const [saving, setSaving] = useState<ReviewDecision>()
  const [saved, setSaved] = useState<ReviewDecision>()
  const [showRejection, setShowRejection] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [detailsAttempt, setDetailsAttempt] = useState(0)
  const [detailsResult, setDetailsResult] = useState<{ attempt: number; account?: Record<string, unknown>; error?: string }>()
  const { businessId, reference } = request
  const name = request.businessName.trim() || businessId
  const status = approved ? 'Approved' : saved || bankReviewStatus(request) || 'Pending'
  const submitted = detailValue(getField(request, 'submittedAt', 'createdAt'))
  const result = detailsResult?.attempt === detailsAttempt ? detailsResult : undefined
  const details = result?.account
  const { values, extra } = details ? bankReviewDetails(details) : { values: {}, extra: [] }
  const hasDetails = Object.keys(values).length > 0 || extra.length > 0

  useEffect(() => {
    if (approved) return
    let active = true
    void loadBusinessBankReview({ businessId, reference }).then((account) => {
      if (active) setDetailsResult({ attempt: detailsAttempt, account })
    }).catch((failure) => {
      if (active) setDetailsResult({ attempt: detailsAttempt, error: firebaseError(failure) })
    })
    return () => { active = false }
  }, [businessId, reference, detailsAttempt, approved])

  async function decide(decision: ReviewDecision) {
    if (saving || saved || (decision === 'approved' && !hasDetails) || (decision === 'rejected' && !reason.trim())) return
    setSaving(decision)
    setError('')
    try {
      await submitBusinessBankReview(decision === 'rejected'
        ? { businessId, reference, decision, remarks: reason.trim() }
        : { businessId, reference, decision })
      window.dispatchEvent(new CustomEvent('subberry-bank-review-saved', { detail: businessId }))
      setSaved(decision)
      onDecision(name, decision)
    } catch (failure) {
      setError(firebaseError(failure))
    } finally {
      setSaving(undefined)
    }
  }

  return <li>
    <div className="approval-heading">
      <div>
        <h3>{name}</h3>
        {businessId && <small>Business ID {businessId}</small>}
        <small>Reference {reference}</small>
        {submitted && <small>Submitted {submitted}</small>}
      </div>
      {status && <span className="approval-status">{fieldLabel(status)}</span>}
    </div>
    <div className="approval-groups">
      <section className="approval-group">
        {approved ? <ApprovedBankDetails businessId={businessId} /> : <>
          <h4>Submitted bank details</h4>
          {details && <KycFields fields={bankReviewFields.filter(([, key], index) =>
            index < bankFields.length || Object.hasOwn(values, key)
          )} values={values} showMissing />}
          {extra.length > 0 && <dl className="approval-details">
            {extra.map(([key, { label, value }]) => <div key={key}><dt>{label}</dt><dd>{value}</dd></div>)}
          </dl>}
          {!result && <p role="status">Loading bank details…</p>}
          {result?.error && <p role="alert">Could not load bank details. {result.error}</p>}
        </>}
      </section>
    </div>
    {!approved && <div className="approval-actions">
      {error && <p role="alert">{error}</p>}
      {!saved && result && !hasDetails && <button type="button" className="approval-cancel" disabled={Boolean(saving)}
        onClick={() => setDetailsAttempt((attempt) => attempt + 1)}>Retry loading bank details</button>}
      {!saved && (showRejection ? <form className="approval-rejection" onSubmit={(event) => {
        event.preventDefault()
        void decide('rejected')
      }}>
        <label>Reason for rejection
          <textarea required maxLength={1000} rows={3} value={reason} readOnly={Boolean(saving)}
            onChange={(event) => setReason(event.target.value)} />
        </label>
        <div className="approval-buttons">
          <button type="button" className="approval-cancel" disabled={Boolean(saving)} onClick={() => setShowRejection(false)}>Cancel</button>
          <button type="submit" className="approval-reject" disabled={Boolean(saving) || !reason.trim()}>
            {saving === 'rejected' ? 'Rejecting…' : 'Confirm rejection'}
          </button>
        </div>
      </form> : <div className="approval-buttons">
        <button type="button" className="approval-reject" disabled={Boolean(saving)} onClick={() => setShowRejection(true)}>Reject</button>
        <button type="button" className="approval-publish" disabled={Boolean(saving) || !hasDetails} onClick={() => void decide('approved')}>
          {saving === 'approved' ? 'Approving…' : 'Approve'}
        </button>
      </div>)}
    </div>}
  </li>
}

function BankVerificationQueue({ queue, onApproved }: { queue?: BankQueue; onApproved: (message: string) => void }) {
  const requests = queue?.requests
  const error = queue?.error
  const [notice, setNotice] = useState('')
  const reviews = useReviewedRows(requests ?? [], (request) => JSON.stringify([request.businessId, request.reference]))

  return <section aria-labelledby="bank-verification-title">
    <div className="approval-queue-options">
      <h2 id="bank-verification-title">Bank verification requests</h2>
      <button type="button" disabled={!queue} onClick={() => queue?.refresh()}>Refresh</button>
    </div>
    {notice && <p role="status">{notice}</p>}
    {error && <p role="alert">Could not load bank verification requests. {error}</p>}
    {reviews.rows.length ? <ul className="approval-list">
      {reviews.rows.map((request, index) => <BankVerificationCard
        key={JSON.stringify([request.businessId, request.reference])}
        approved={reviews.isApproved(request)}
        request={request} onDecision={(name, decision) => {
          if (decision === 'approved') {
            setNotice('')
            reviews.markApproved(request, index)
            onApproved(`Bank account approved for ${name}.`)
          } else setNotice(`Bank account rejected for ${name}.`)
          queue?.reviewed(request)
        }} />)}
    </ul> : !error && <p role="status">{!requests ? 'Loading bank verification requests…'
      : 'No pending bank verification requests.'}</p>}
  </section>
}

export function BusinessApprovals({ applications, onReviewed, queueError, bankQueue }: {
  bankQueue?: BankQueue
  applications: BusinessApplication[]; onReviewed: (businessId: string) => void; queueError?: string
}) {
  const [notice, setNotice] = useState('')
  const bankCount = bankQueue?.requests?.length ?? 0
  const [toast, setToast] = useState<{ message: string }>()
  useEffect(() => {
    if (!toast) return
    const timer = window.setTimeout(() => setToast(undefined), 4000)
    return () => window.clearTimeout(timer)
  }, [toast])
  const [params, setParams] = useSearchParams()
  const queue = params.get('queue')
  const bankVerification = queue === 'bank'
  const selectedId = params.get('businessId')
  const filtered = queue === 'new' || queue === 'edited'
  const heading = queue === 'edited' ? 'Edited business requests' : queue === 'new' ? 'New business applications' : 'Pending business applications'
  const reviews = useReviewedRows(applications, (item) => JSON.stringify([item.businessId, registrationKey(item)]))
  const visibleApplications = selectedId
    ? reviews.rows.filter((application) => (application.businessId || application.id || application.applicationId) === selectedId)
    : filtered ? reviews.rows.filter((item) => isEditedApplication(item) === (queue === 'edited')) : reviews.rows
  return <div aria-label="Business review queues">
    {toast && <div className="approval-toast" role="status">
      <Check size={18} aria-hidden="true" />{toast.message}
    </div>}
    <div className="approval-queue-options" aria-label="Review queue">
      <button type="button" aria-pressed={!bankVerification} onClick={() => setParams({})}>
        Business Applications{applications.length > 0 && <span className="queue-count">{applications.length}</span>}
      </button>
      <button type="button" aria-pressed={bankVerification} onClick={() => setParams({ queue: 'bank' })}>
        Bank Verification{bankCount > 0 && <span className="queue-count">{bankCount}</span>}
      </button>
    </div>
    {bankVerification ? <BankVerificationQueue queue={bankQueue} onApproved={(message) => setToast({ message })} /> : <section aria-label="Pending business applications">
    <h2>{heading}</h2>
    {(selectedId || filtered) && <Link className="businesses-back-link" to="/business-approvals">View all pending applications</Link>}
    {notice && <p role="status">{notice}</p>}
    {queueError && <p role="alert">Could not refresh business approvals. {queueError}</p>}
    {visibleApplications.length === 0 ? !queueError && <p>{selectedId ? 'This application is no longer in the pending queue.' : 'No ' + heading.toLowerCase() + '.'}</p> : <>
      <ul className="approval-list">
        {visibleApplications.map((application, index) => <ApprovalCard
          key={JSON.stringify([application.businessId || application.id || application.applicationId || index, registrationKey(application)])}
          approved={reviews.isApproved(application)}
          application={application} onReviewed={(businessId, title, decision) => {
            if (decision === 'approved') {
              setNotice('')
              reviews.markApproved(application, reviews.rows.indexOf(application))
              setToast({ message: `${title} was approved and published.` })
            } else setNotice(`${title} was rejected. The reason was saved.`)
            onReviewed(businessId)
          }} />)}
      </ul></>}
    </section>}
  </div>
}
