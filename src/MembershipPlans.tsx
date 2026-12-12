import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, ListChecks, MapPin, Search, Tags } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { BusinessRecordLogo } from './BusinessApprovals'
import { dateOf, recordText } from './services/liveRecords'
import { watchMembershipPlans } from './services/membershipPlans'
import type { BusinessPlan, MembershipPlanFeed } from './services/membershipPlans'
import { amountInRupees, formatTransactionAmount } from './services/transactions'
import './Businesses.css'
import './MembershipPlans.css'

const pageSize = 10
const planDateFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})
const priceKeys = ['pricePaise', 'basePricePaise', 'price']

const discountKeys = ['discountPercent', 'startingDiscountPercent', 'maximumDiscountPercent', 'discountIncreasePercent', 'discountDecreasePercent']
const loyaltyKeys = [
  'benefits', 'minimumPurchases', 'maximumPurchases', 'minimumBillPaise', 'qualifyingPurchasesPerIncrease',
  'levelUpPeriod', 'inactivityPeriodDays', 'expiryRule', 'failureRule',
]
const detailGroups = [
  { title: 'Plan details', keys: ['title', 'planType', 'description', 'status', 'enabled', 'isActive'] },
  { title: 'Pricing and billing', keys: ['pricePaise', 'price', 'basePricePaise', 'currency', 'billingPeriod', 'duration', 'validity'] },
  { title: 'References and dates', keys: ['id', 'planId', 'razorpayPlanId', 'createdAt', 'updatedAt'] },
]

const managedFields = new Set(['name', 'branches', ...discountKeys, ...loyaltyKeys, ...detailGroups.flatMap(({ keys }) => keys)])

const planPaymentLabels = {
  active: { badge: 'Active', detail: 'Payment received' },
  inactive: { badge: 'Inactive', detail: 'No completed payment' },
  checking: { badge: 'Checking payment…', detail: 'Checking payment…' },
  unavailable: { badge: 'Payment status unavailable', detail: 'Could not check payment' },
}
const paymentStatusOrder = { active: 0, inactive: 1, checking: 2, unavailable: 3 }

const fieldLabels: Record<string, string> = {
  id: 'Plan document ID',
  planId: 'Plan ID',
  razorpayPlanId: 'Razorpay plan ID',
  pricePaise: 'Price',
  basePricePaise: 'Base price',
  status: 'Saved plan status',
  isActive: 'Marked active on plan',
  discountPercent: 'Discount',
  startingDiscountPercent: 'Starting discount',
  maximumDiscountPercent: 'Maximum discount',
  discountIncreasePercent: 'Discount increase',
  discountDecreasePercent: 'Discount decrease',
  minimumBillPaise: 'Minimum bill amount',
  qualifyingPurchasesPerIncrease: 'Purchases needed per increase',
  inactivityPeriodDays: 'Inactivity period (days)',
  branches: 'Included branches',
}

function labelFor(key: string, topLevel = true) {
  if (topLevel && Object.hasOwn(fieldLabels, key)) return fieldLabels[key]
  key = key.replace(/Paise$/, '')
  const label = key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/\bid\b/gi, 'ID')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

type PlanField = { path: string[]; value: string | string[] }

function planFields(value: unknown, path: string[], currency: unknown): PlanField[] {
  const key = path.at(-1) ?? ''
  if (/password|secret|token|private.?key|api.?key|credential|signature/i.test(key)) return []
  if (value == null) return value === null ? [{ path, value: 'Not set' }] : []
  if (typeof value === 'boolean') return [{ path, value: value ? 'Yes' : 'No' }]
  if (typeof value === 'number' && Number.isFinite(value)) {
    const formatted = /Paise$/i.test(key) ? formatTransactionAmount(value / 100, currency)
      : /Percent$/i.test(key) ? `${value}%` : String(value)
    return [{ path, value: formatted }]
  }
  if (Array.isArray(value)) {
    if (!value.length) return [{ path, value: 'None' }]
    if (value.every((item) => typeof item === 'string')) return [{ path, value }]
    return value.flatMap((item, index) => planFields(item, [...path, String(index + 1)], currency))
  }
  if (typeof value === 'object' || /At$/.test(key)) {
    const date = dateOf(value)
    if (date) return [{ path, value: planDateFormat.format(date) }]
  }
  if (typeof value === 'string') return [{ path, value: value.trim() || 'Not set' }]
  if (typeof value === 'object' && Object.getPrototypeOf(value) === Object.prototype) {
    return Object.entries(value).flatMap(([name, item]) => planFields(item, [...path, name], currency))
  }
  return []
}

function PlanSection({ title, fields, icon: Icon, emptyMessage }: {
  title: string; fields: PlanField[]; icon?: LucideIcon; emptyMessage?: string
}) {
  if (!fields.length && !emptyMessage) return null
  return <section className="membership-plan-section">
    <h3>{Icon && <Icon size={15} aria-hidden="true" />}{title}</h3>
    {fields.length ? <dl className="membership-plan-fields">
      {fields.map(({ path, value }) => <div key={JSON.stringify(path)}>
        <dt>{path.map((key, index) => labelFor(key, index === 0)).join(' / ')}</dt>
        <dd>{Array.isArray(value) ? <ul className="membership-field-list">
          {value.map((item, index) => <li key={index}>{item.trim() || 'Not set'}</li>)}
        </ul> : value}</dd>
      </div>)}
    </dl> : <p className="membership-plan-empty">{emptyMessage}</p>}
  </section>
}

function planName({ plan }: BusinessPlan) {
  return recordText(plan, 'name', 'title') || plan.id
}

function paymentPrice({ plan }: BusinessPlan) {
  return formatTransactionAmount(amountInRupees(plan, ['pricePaise', 'basePricePaise'], ['price']), plan.currency)
}

function PlanPaymentStatus({ paymentStatus }: { paymentStatus: BusinessPlan['paymentStatus'] }) {
  const payment = planPaymentLabels[paymentStatus]
  return <span title={payment.detail}
    className={paymentStatus === 'active' ? 'approval-status' : 'approval-status plan-status-inactive'}>{payment.badge}</span>
}

function MembershipPlan({ record }: { record: BusinessPlan }) {
  const { plan, paymentStatus } = record
  const name = planName(record)
  const planType = recordText(plan, 'planType')
  const priceKey = priceKeys.find((key) => typeof plan[key] === 'number' && Number.isFinite(plan[key]))
  const price = paymentPrice(record)
  const savedFields = (key: string) => planFields(plan[key], [key], plan.currency)
  const discounts = discountKeys.flatMap(savedFields)
  const loyalty = loyaltyKeys.flatMap(savedFields)
  const otherFields: PlanField[] = []
  for (const field of Object.keys(plan).filter((key) => !managedFields.has(key)).flatMap(savedFields)) {
    const labels = field.path.map((key) => labelFor(key, false)).join(' ')
    if (/\b(?:discounts?|cashback)\b/i.test(labels)) discounts.push(field)
    else if (/\b(?:loyalty|benefits?|rewards?)\b/i.test(labels)) loyalty.push(field)
    else otherFields.push(field)
  }

  return <article className="membership-plan">
    <header className="membership-plan-heading">
      <div className="membership-plan-title">
        <BusinessRecordLogo business={plan} name={name} />
        <h2>{name}</h2>
      </div>
      <dl className="membership-plan-summary">
        {planType && <div><dt>Plan type</dt><dd>{labelFor(planType, false)}</dd></div>}
        {price && priceKey && <div>
          <dt>{labelFor(priceKey)}</dt><dd className="membership-plan-header-price">{price}</dd>
        </div>}
        <div><dt>Payment status</dt><dd><PlanPaymentStatus paymentStatus={paymentStatus} /></dd></div>
      </dl>
    </header>
    <div className="membership-plan-sections">
      <div className="membership-plan-panels">
        <PlanSection title="Discount Configuration" icon={Tags} fields={discounts} emptyMessage="No discount settings saved." />
        <PlanSection title="Loyalty Conditions" icon={ListChecks} fields={loyalty} emptyMessage="No loyalty conditions saved." />
      </div>
      <PlanSection title="Branches" icon={MapPin} fields={savedFields('branches')} emptyMessage="No branch details saved." />
      {detailGroups.map(({ title, keys }) => <PlanSection key={title} title={title} fields={keys.flatMap((key) => {
        if (key === priceKey || (key === 'title' && recordText(plan, 'title') === name) || (key === 'planType' && planType)) return []
        if (key === 'price' && typeof plan.price === 'number' && Number.isFinite(plan.price)) {
          return [{ path: ['Legacy price'], value: formatTransactionAmount(plan.price, plan.currency) }]
        }
        return savedFields(key)
      })} />)}
      <PlanSection title="Other saved fields" fields={otherFields} />
    </div>
  </article>
}

type BusinessPlans = { name: string; business: BusinessPlan['business']; plans: BusinessPlan[] }

function groupBusinessPlans(plans: BusinessPlan[]) {
  const groups = new Map<string, BusinessPlans>()
  for (const record of plans) {
    const { businessId, businessName, business } = record
    const group = groups.get(businessId)
    if (group) group.plans.push(record)
    else groups.set(businessId, { name: businessName || businessId, business, plans: [record] })
  }
  for (const group of groups.values()) {
    group.plans.sort((a, b) => paymentStatusOrder[a.paymentStatus] - paymentStatusOrder[b.paymentStatus]
      || planName(a).localeCompare(planName(b)) || a.plan.id.localeCompare(b.plan.id))
  }
  return groups
}

function MembershipFeedStatus({ feed }: { feed?: MembershipPlanFeed }) {
  return <>
    {[...new Set(feed?.errors)].map((error) => <p key={error} role="alert">Could not load membership plans. {error}</p>)}
    {feed?.paymentError && <p role="alert">Could not check membership payments. {feed.paymentError}</p>}
    {(!feed || feed.loading) && <p role="status">Loading membership plans…</p>}
  </>
}

function MembershipDirectory({ groups, feed }: { groups: Map<string, BusinessPlans>; feed?: MembershipPlanFeed }) {
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const term = search.trim().toLowerCase()
  const selectedStatus = params.get('status')
  const status = selectedStatus === 'active' || selectedStatus === 'inactive' ? selectedStatus : ''
  const businessId = params.get('business') ?? ''
  const businesses = [...groups].sort(([idA, a], [idB, b]) => a.name.localeCompare(b.name) || idA.localeCompare(idB))
  const searchMatches = businesses.flatMap(([id, group]) => {
    if (businessId && id !== businessId) return []
    const businessMatches = group.name.toLowerCase().includes(term)
    const plans = group.plans.filter((plan) => businessMatches || planName(plan).toLowerCase().includes(term))
    return plans.length ? [[id, { ...group, plans }] as const] : []
  })
  const matches = searchMatches.flatMap(([id, group]) => {
    const plans = status ? group.plans.filter((plan) => plan.paymentStatus === status) : group.plans
    return plans.length ? [[id, { ...group, plans }] as const] : []
  }).sort(([, a], [, b]) => paymentStatusOrder[a.plans[0].paymentStatus] - paymentStatusOrder[b.plans[0].paymentStatus]
    || a.name.localeCompare(b.name))
  const checkingPayments = status && searchMatches.some(([, { plans }]) => plans.some((plan) => plan.paymentStatus === 'checking'))
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const requestedPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), pageCount) : 1
  const offset = (page - 1) * pageSize

  function setFilter(key: 'q' | 'status' | 'business', value: string) {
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
    <h1>Membership plans</h1>
    <div className="businesses-controls">
      <label className="businesses-search">
        <span>Search membership plans</span>
        <span className="businesses-search-input"><Search size={16} aria-hidden="true" />
          <input type="search" value={search} placeholder="Search by business or plan"
            onChange={(event) => setFilter('q', event.target.value)} />
        </span>
      </label>
      <label>
        <span>Payment status</span>
        <select value={status} onChange={(event) => setFilter('status', event.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
      </label>
      <label>
        <span>Business</span>
        <select value={businessId} onChange={(event) => setFilter('business', event.target.value)}>
          <option value="">All businesses</option>
          {businessId && !groups.has(businessId) && <option value={businessId}>Selected business</option>}
          {businesses.map(([id, { name }]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </label>
    </div>
    <MembershipFeedStatus feed={feed} />
    {matches.length > 0 ? <>
      <div className="businesses-table-wrap">
        <table className="businesses-table membership-table" aria-label="Business membership plans">
          <thead><tr>
            <th scope="col">Logo</th><th scope="col">Business name</th>
            <th scope="col">Plans</th><th scope="col" aria-label="Open membership details" />
          </tr></thead>
          <tbody>{matches.slice(offset, offset + pageSize).map(([id, { name, business, plans }]) => <tr key={id}>
            <td className="businesses-logo-cell"><BusinessRecordLogo business={business} fallback={plans[0].plan} name={name} showPlaceholder /></td>
            <td><Link className="businesses-row-link" to={{
              pathname: `/membership-plans/${encodeURIComponent(id)}`, search: params.toString(),
            }}>{name}</Link></td>
            <td><ul className="membership-table-plans">
              {plans.map((record) => <li key={record.plan.id}>
                <span>{planName(record)}</span>
                <span className="membership-plan-price">{paymentPrice(record)}</span>
                <PlanPaymentStatus paymentStatus={record.paymentStatus} />
              </li>)}
            </ul></td>
            <td className="businesses-chevron"><ChevronRight size={17} aria-hidden="true" /></td>
          </tr>)}</tbody>
        </table>
      </div>
      <nav className="businesses-pagination" aria-label="Membership plan pages">
        <span role="status">Showing {offset + 1}–{Math.min(offset + pageSize, matches.length)} of {matches.length} businesses</span>
        <div>
          <button type="button" className="approval-cancel" disabled={page === 1} onClick={() => setPage(page - 1)}>Previous</button>
          <span>Page {page} of {pageCount}</span>
          <button type="button" className="approval-cancel" disabled={page === pageCount} onClick={() => setPage(page + 1)}>Next</button>
        </div>
      </nav>
    </> : checkingPayments ? <p role="status">Checking membership payments…</p>
      : feed && !feed.loading && !feed.errors.length && !(status && feed.paymentError) &&
        <p>{groups.size ? 'No membership plans match the current filters.' : 'No membership plans recorded.'}</p>}
  </section>
}

function MembershipDetails({ group, feed }: { group?: BusinessPlans; feed?: MembershipPlanFeed }) {
  const [params] = useSearchParams()
  return <section className="admin-section business-section membership-detail-page">
    <Link className="businesses-back-link" to={{ pathname: '/membership-plans', search: params.toString() }}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to membership plans
    </Link>
    <header className="business-detail-header membership-detail-heading">
      {group && <BusinessRecordLogo business={group.business} fallback={group.plans[0].plan} name={group.name} showPlaceholder />}
      <div>
        <h1>{group && group.name !== group.business.id ? group.name : 'Membership details'}</h1>
        {group && <dl className="membership-business-reference"><div><dt>Business ID</dt><dd>{group.business.id}</dd></div></dl>}
      </div>
    </header>
    <MembershipFeedStatus feed={feed} />
    {group ? <div className="membership-detail-plans">
      {group.plans.map((record) => <MembershipPlan key={record.plan.id} record={record} />)}
    </div> : feed && !feed.loading && !feed.errors.length && <p>No membership plans found for this business.</p>}
  </section>
}

export function MembershipPlans() {
  const [feed, setFeed] = useState<MembershipPlanFeed>()
  const { businessId } = useParams()
  useEffect(() => watchMembershipPlans(setFeed), [])

  const groups = groupBusinessPlans(feed?.plans ?? [])
  return businessId ? <MembershipDetails group={groups.get(businessId)} feed={feed} />
    : <MembershipDirectory groups={groups} feed={feed} />
}
