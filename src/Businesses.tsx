import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Search } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { BusinessRecordDetails, BusinessRecordLogo } from './BusinessApprovals'
import { businessReviewStatus, isRemovedBusiness, isReviewedBusiness, watchBusinessRecord, watchReviewedBusinesses } from './services/businessApplications'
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

function BusinessDetailsPage({ businessId }: { businessId: string }) {
  const [business, setBusiness] = useState<BusinessApplication>()
  const [error, setError] = useState('')
  const [params] = useSearchParams()

  useEffect(() => {
    if (businessId.includes('/')) return
    return watchBusinessRecord(businessId, (current) => {
      setBusiness({ ...current, businessId })
      setError('')
    }, (message) => {
      setBusiness(undefined)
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
    </div>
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
