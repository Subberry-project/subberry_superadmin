import { useEffect, useRef, useState } from 'react'
import { ArrowLeft, ChevronRight, Search, Trash2 } from 'lucide-react'
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import type { QueryDocumentSnapshot } from 'firebase/firestore'
import { deleteBusiness } from './services/deleteBusiness'
import { BusinessRecordDetails, BusinessRecordLogo } from './BusinessApprovals'
import { businessReviewStatus, firebaseError, isRemovedBusiness, isReviewedBusiness, watchBusinessRecord, watchReviewedBusinesses } from './services/businessApplications'
import type { BusinessApplication, ReviewedBusinessRecord } from './services/businessApplications'
import { dateOf, recordText, registrationKey, watchRecords } from './services/liveRecords'
import type { LiveFeed } from './services/liveRecords'
import './Businesses.css'

const pageSize = 10
const registeredDateFormat = new Intl.DateTimeFormat('en-US', {
  day: '2-digit', month: 'short', year: 'numeric', timeZone: 'Asia/Kolkata',
})

function formatRegisteredDate(date: Date) {
  const { day, month, year } = Object.fromEntries(registeredDateFormat.formatToParts(date).map(({ type, value }) => [type, value]))
  return `${day} ${month} ${year}`
}

function businessName(business: BusinessApplication) {
  return recordText(business, 'businessName', 'name') || 'Unnamed business'
}

function businessCategory(business: BusinessApplication) {
  return recordText(business, 'category', 'businessCategory') || 'Uncategorized'
}

function BusinessStatus({ business }: { business: BusinessApplication }) {
  const status = businessReviewStatus(business) ?? 'inactive'
  return <span className={`approval-status business-status-${status}`}>
    {status[0].toUpperCase() + status.slice(1)}
  </span>
}

function BusinessesDirectory() {
  const { state } = useLocation()
  const [reviewed, setReviewed] = useState<ReviewedBusinessRecord[]>()
  const [reviewedError, setReviewedError] = useState('')
  const [feed, setFeed] = useState<LiveFeed>()
  const [params, setParams] = useSearchParams()
  const requestedStatus = params.get('status')
  const status = requestedStatus === 'approved' || requestedStatus === 'rejected' || requestedStatus === 'inactive' ? requestedStatus : ''
  const filtered = Boolean(status)
  useEffect(() => filtered ? watchRecords('businesses', [], setFeed) :
    watchReviewedBusinesses(setReviewed, setReviewedError), [filtered])
  const error = filtered ? feed?.error : reviewedError
  const records = filtered ? feed?.records
    ?.filter((business) => !isRemovedBusiness(business) && (businessReviewStatus(business) ?? 'inactive') === status)
    .map<ReviewedBusinessRecord>((business) => ({ ...business, businessId: business.id })) : reviewed

  const search = params.get('q') ?? ''
  const term = search.trim().toLowerCase()
  const categories = new Map<string, string>()
  for (const business of records ?? []) {
    const category = businessCategory(business)
    categories.set(category.toLowerCase(), category)
  }
  const selectedCategory = params.get('category') ?? ''
  const category = categories.has(selectedCategory) ? selectedCategory : ''
  const matches = (records ?? []).filter((business) => {
    const categoryName = businessCategory(business).toLowerCase()
    return (!category || category === categoryName) && (businessName(business).toLowerCase().includes(term) || categoryName.includes(term))
  }).sort((a, b) => businessName(a).localeCompare(businessName(b)))
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const requestedPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), pageCount) : 1
  const offset = (page - 1) * pageSize

  function setFilter(key: 'q' | 'category' | 'status', value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    next.delete('page')
    setParams(next, { replace: true })
  }

  function setPage(nextPage: number) {
    const next = new URLSearchParams(params)
    if (nextPage > 1) next.set('page', String(nextPage))
    else next.delete('page')
    setParams(next)
  }

  return <section className="admin-section business-section businesses-directory">
    <h1>Businesses</h1>
    {typeof state?.deletedBusiness === 'string' && <p role="status">{state.deletedBusiness} was deleted.</p>}
    <div className="businesses-controls">
      <label className="businesses-search">
        <span>Search businesses</span>
        <span className="businesses-search-input"><Search size={16} aria-hidden="true" />
          <input type="search" value={search} placeholder="Search by name or category"
            onChange={(event) => setFilter('q', event.target.value)} />
        </span>
      </label>
      <label>
        <span>Category</span>
        <select value={category} onChange={(event) => setFilter('category', event.target.value)}>
          <option value="">All categories</option>
          {[...categories].sort(([, a], [, b]) => a.localeCompare(b)).map(([value, label]) =>
            <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <label>
        <span>Status</span>
        <select value={status} onChange={(event) => setFilter('status', event.target.value)}>
          <option value="">Reviewed businesses</option>
          <option value="approved">Approved</option>
          <option value="rejected">Rejected</option>
          <option value="inactive">Inactive</option>
        </select>
      </label>
    </div>
    {error && <p role="alert">Some business records could not be loaded. {error}</p>}
    {!records && !error && <p role="status">Loading businesses…</p>}
    {records && (matches.length > 0 ? <>
      <div className="businesses-table-wrap">
        <table className="businesses-table" aria-label="Businesses">
          <thead><tr>
            <th scope="col">Logo</th><th scope="col">Business name</th><th scope="col">Category</th>
            <th scope="col">Registered Date</th><th scope="col">Status</th><th scope="col" aria-label="Open business" />
          </tr></thead>
          <tbody>{matches.slice(offset, offset + pageSize).map((business) => {
            const name = businessName(business)
            const registered = dateOf(business.registeredAt) ?? dateOf(business.createdAt)
            return <tr key={JSON.stringify([business.businessId, registrationKey(business)])}>
              <td className="businesses-logo-cell"><BusinessRecordLogo business={business} name={name} /></td>
              <td><Link className="businesses-row-link" to={{
                pathname: `/businesses/${encodeURIComponent(business.businessId)}`,
                search: params.toString(),
              }}>{name}</Link></td>
              <td>{businessCategory(business)}</td>
              <td>{registered ? <time dateTime={registered.toISOString()}>{formatRegisteredDate(registered)}</time> : '—'}</td>
              <td><BusinessStatus business={business} /></td>
              <td className="businesses-chevron"><ChevronRight size={17} aria-hidden="true" /></td>
            </tr>
          })}</tbody>
        </table>
      </div>
      <nav className="businesses-pagination" aria-label="Business pages">
        <span role="status">Showing {offset + 1}–{Math.min(offset + pageSize, matches.length)} of {matches.length}</span>
        <div>
          <button type="button" className="approval-cancel" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pageCount}</span>
          <button type="button" className="approval-cancel" disabled={page === pageCount} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </nav>
    </> : !error && <p>{records.length || status ? 'No businesses match your filters.' : 'No reviewed businesses yet.'}</p>)}
  </section>
}

function DeleteBusinessDialog({ selected, close }: { selected: QueryDocumentSnapshot; close: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null)
  const [confirmation, setConfirmation] = useState('')
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState('')
  const navigate = useNavigate()
  const [params] = useSearchParams()
  const name = recordText(selected.data(), 'businessName', 'name') || selected.id
  useEffect(() => {
    const element = dialog.current!
    element.showModal()
    return () => element.close()
  }, [])

  async function remove() {
    if (saving || confirmation.trim() !== name) return
    setSaving(true)
    setError('')
    try {
      await deleteBusiness(selected)
      if (dialog.current) {
        navigate({ pathname: '/businesses', search: params.toString() }, {
          replace: true, state: { deletedBusiness: name },
        })
      }
    } catch (failure) {
      setError(firebaseError(failure))
      setSaving(false)
    }
  }

  return <dialog ref={dialog} className="business-delete-dialog" aria-labelledby="delete-business-title"
    aria-describedby="delete-business-description" onCancel={(event) => {
      event.preventDefault()
      if (!saving) close()
    }}>
    <h2 id="delete-business-title">Delete {name}?</h2>
    <small>Business ID {selected.id}</small>
    <p id="delete-business-description">This permanently deletes the business, registration, KYC records, membership plans and bank details from Firestore. Transactions, subscriptions and audit history will be kept. This cannot be undone.</p>
    <form onSubmit={(event) => { event.preventDefault(); void remove() }}>
      <label>Type <strong>{name}</strong> to confirm
        <input autoComplete="off" value={confirmation} disabled={saving} onChange={(event) => setConfirmation(event.target.value)} />
      </label>
      {error && <p role="alert">Could not delete the business. {error}</p>}
      <div className="business-delete-actions">
        <button className="approval-cancel" type="button" disabled={saving} onClick={close}>Cancel</button>
        <button className="business-delete-confirm" type="submit" disabled={saving || confirmation.trim() !== name}>
          {saving ? 'Deleting…' : 'Permanently delete'}
        </button>
      </div>
    </form>
  </dialog>
}

function BusinessDetailsPage({ businessId }: { businessId: string }) {
  const [snapshot, setSnapshot] = useState<QueryDocumentSnapshot>()
  const [selected, setSelected] = useState<QueryDocumentSnapshot>()
  const business: BusinessApplication | undefined = snapshot && { ...snapshot.data(), businessId }
  const [error, setError] = useState('')
  const [params] = useSearchParams()

  useEffect(() => {
    if (businessId.includes('/')) return
    return watchBusinessRecord(businessId, (_, current) => {
      setSnapshot(current)
      setError('')
    }, (message) => {
      setSnapshot(undefined)
      setError(message)
    })
  }, [businessId])

  const status = params.get('status')
  const available = business && !isRemovedBusiness(business) && (isReviewedBusiness(business) ||
    ((status === 'approved' || status === 'inactive') && (businessReviewStatus(business) ?? 'inactive') === status))
  const name = available ? businessName(business) : 'Business details'

  return <section className="admin-section business-section business-detail-page">
    <Link className="businesses-back-link" to={{ pathname: '/businesses', search: params.toString() }}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to businesses
    </Link>
    <div className="business-detail-header">
      {available && <BusinessRecordLogo business={business} name={name} />}
      <div><h1>{name}</h1>{available && <p>{businessCategory(business)}</p>}</div>
      {available && <BusinessStatus business={business} />}
      {available && snapshot && <button type="button" className="business-delete" onClick={() => setSelected(snapshot)}>
        <Trash2 size={15} aria-hidden="true" /> Delete business
      </button>}
    </div>
    {selected && <DeleteBusinessDialog selected={selected} close={() => setSelected(undefined)} />}
    {businessId.includes('/') ? <p>Business not found.</p>
      : error ? <p role="alert">Could not load this business. {error}</p>
        : !business ? <p role="status">Loading business details…</p>
          : available ? <BusinessRecordDetails key={registrationKey(business)} application={business} />
            : <p>This business is no longer available in this view.</p>}
  </section>
}

export function Businesses() {
  const { businessId } = useParams()
  return businessId ? <BusinessDetailsPage key={businessId} businessId={businessId} /> : <BusinessesDirectory />
}
