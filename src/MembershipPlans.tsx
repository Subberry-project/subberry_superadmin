import { useEffect, useState } from 'react'
import { ArrowLeft, CircleCheck, CirclePause, Download, WalletCards, ListChecks, MapPin, Search, Tags } from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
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
const priceKeys = ['basePricePaise', 'basePriceInr', 'basePrice', 'pricePaise', 'price']

const discountKeys = ['discountPercent', 'startingDiscountPercent', 'maximumDiscountPercent', 'discountIncreasePercent', 'discountDecreasePercent']
const loyaltyKeys = [
  'benefits', 'minimumPurchases', 'maximumPurchases', 'minimumBillPaise', 'qualifyingPurchasesPerIncrease',
  'levelUpPeriod', 'inactivityPeriodDays', 'expiryRule', 'failureRule',
]
const detailGroups = [
  { title: 'Plan details', keys: ['title', 'planType', 'description', 'status', 'enabled', 'isActive'] },
  { title: 'Pricing and billing', keys: [...priceKeys, 'currency', 'billingPeriod', 'duration', 'validity'] },
  { title: 'References and dates', keys: ['id', 'planId', 'razorpayPlanId', 'createdAt', 'updatedAt'] },
]

const managedFields = new Set(['name', 'branches', ...discountKeys, ...loyaltyKeys, ...detailGroups.flatMap(({ keys }) => keys)])

const planPaymentLabels = {
  active: { badge: 'Active', detail: 'Payment received' },
  inactive: { badge: 'Inactive', detail: 'No completed payment' },
  checking: { badge: 'Checking...', detail: 'Checking...' },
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
  return formatTransactionAmount(amountInRupees(plan, ['basePricePaise'], ['basePriceInr', 'basePrice']) ??
    amountInRupees(plan, ['pricePaise'], ['price']), plan.currency)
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
        <div><dt>Members</dt><dd>{record.members ?? dash}</dd></div>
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
    {feed?.memberError && feed.memberError !== feed.paymentError && <p role="alert">Could not load member counts. {feed.memberError}</p>}
    {(!feed || feed.loading) && <p role="status">Loading membership plans...</p>}
  </>
}

const dash = '\u2014'

function exportPlans(records: BusinessPlan[]) {
  const rows = [
    ['Business Name', 'Plan', 'Base Price', 'Members', 'Status'],
    ...records.map((record) => [
      record.businessName || record.businessId, planName(record), paymentPrice(record),
      String(record.members ?? ''), planPaymentLabels[record.paymentStatus].badge,
    ]),
  ]
  const csv = rows.map((row) => row.map((value) => {
    const safe = /^\s*[=+@-]/.test(value) ? "'" + value : value
    return '"' + safe.replaceAll('"', '""') + '"'
  }).join(',')).join('\r\n')
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }))
  const link = document.createElement('a')
  link.href = url
  link.download = 'membership-plans.csv'
  link.click()
  setTimeout(() => URL.revokeObjectURL(url), 1000)
}

function MembershipDirectory({ feed }: { feed?: MembershipPlanFeed }) {
  const [params, setParams] = useSearchParams()
  const search = params.get('q') ?? ''
  const term = search.trim().toLowerCase()
  const selectedStatus = params.get('status')
  const status = selectedStatus === 'active' || selectedStatus === 'inactive' ? selectedStatus : ''
  const plans = feed?.plans ?? []
  const matches = plans.filter((record) =>
    (!status || record.paymentStatus === status) &&
    [record.businessName, record.businessId, planName(record)].some((value) => value.toLowerCase().includes(term)))
    .sort((a, b) => a.businessName.localeCompare(b.businessName) || a.businessId.localeCompare(b.businessId) ||
      planName(a).localeCompare(planName(b)) || a.plan.id.localeCompare(b.plan.id))
  const pending = !feed || feed.loading
  const incomplete = pending || Boolean(feed.errors.length)
  const checking = plans.some((plan) => plan.paymentStatus === 'checking')
  const unknown = incomplete || checking || plans.some((plan) => plan.paymentStatus === 'unavailable')
  const summary = [
    { label: 'Total Plans', icon: WalletCards, value: incomplete ? dash : plans.length },
    { label: 'Active Plans', icon: CircleCheck, value: unknown ? dash : plans.filter((plan) => plan.paymentStatus === 'active').length },
    { label: 'Inactive Plans', icon: CirclePause, value: unknown ? dash : plans.filter((plan) => plan.paymentStatus === 'inactive').length },
  ]
  const pageCount = Math.max(1, Math.ceil(matches.length / pageSize))
  const requestedPage = Number(params.get('page') ?? '1')
  const page = Number.isSafeInteger(requestedPage) ? Math.min(Math.max(1, requestedPage), pageCount) : 1
  const offset = (page - 1) * pageSize

  function setFilter(key: 'q' | 'status' | 'page', value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    if (key !== 'page') next.delete('page')
    setParams(next, { replace: key !== 'page' })
  }

  return <section className="business-section membership-directory" aria-label="Membership monitoring">
    <dl className="plan-metrics">
      {summary.map(({ label, icon: Icon, value }) => <div key={label}>
        <dt><Icon size={18} aria-hidden="true" />{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>
    <section className="admin-section">
      <div className="businesses-controls">
        <label className="businesses-search">
          <span className="businesses-search-input"><Search size={17} aria-hidden="true" />
            <input type="search" value={search} aria-label="Search businesses or plans" placeholder="Search by business or plan"
              onChange={(event) => setFilter('q', event.target.value)} />
          </span>
        </label>
        <select aria-label="Filter by status" value={status} onChange={(event) => setFilter('status', event.target.value)}>
          <option value="">All statuses</option>
          <option value="active">Active</option>
          <option value="inactive">Inactive</option>
        </select>
        <button className="plan-export" type="button" disabled={unknown || !matches.length || matches.some((row) => row.members === undefined)}
          onClick={() => exportPlans(matches)}><Download size={16} aria-hidden="true" />Export</button>
      </div>
      <MembershipFeedStatus feed={feed} />
      {matches.length > 0 ? <>
        <div className="businesses-table-wrap">
          <table className="businesses-table membership-table" aria-label="Business membership plans">
            <thead><tr>{['Business Name', 'Base Price', 'Members', 'Status'].map((heading) =>
              <th key={heading} scope="col">{heading}</th>)}</tr></thead>
            <tbody>{matches.slice(offset, offset + pageSize).map((record) => {
              const name = record.businessName || record.businessId
              return <tr key={JSON.stringify([record.businessId, record.plan.id])}>
                <td><div className="plan-identity">
                  <BusinessRecordLogo business={record.business} fallback={record.plan} name={name} showPlaceholder />
                  <Link className="businesses-row-link"
                    to={{ pathname: '/membership-plans/' + encodeURIComponent(record.businessId), search: params.toString() }}
                    state={{ planId: record.plan.id }}>
                    <strong>{name}</strong><small>{planName(record)}</small>
                  </Link>
                </div></td>
                <td>{paymentPrice(record) || dash}</td>
                <td>{record.members ?? dash}</td>
                <td><PlanPaymentStatus paymentStatus={record.paymentStatus} /></td>
              </tr>
            })}</tbody>
          </table>
        </div>
        <nav className="businesses-pagination" aria-label="Membership plan pages">
          <span role="status">Showing {offset + 1}&ndash;{Math.min(offset + pageSize, matches.length)} of {matches.length} plans</span>
          {pageCount > 1 && <div>
            <button type="button" className="approval-cancel" disabled={page === 1} onClick={() => setFilter('page', String(page - 1))}>Previous</button>
            <span>Page {page} of {pageCount}</span>
            <button type="button" className="approval-cancel" disabled={page === pageCount} onClick={() => setFilter('page', String(page + 1))}>Next</button>
          </div>}
        </nav>
      </> : checking && status ? <p role="status">Checking plan status...</p>
        : !incomplete && !(status && unknown) && <p>{plans.length ? 'No plans match these filters.' : 'No membership plans recorded.'}</p>}
    </section>
  </section>
}

function MembershipDetails({ group, feed }: { group?: BusinessPlans; feed?: MembershipPlanFeed }) {
  const [params] = useSearchParams()
  const { state } = useLocation()
  const plans = [...(group?.plans ?? [])].sort((a, b) => Number(b.plan.id === state?.planId) - Number(a.plan.id === state?.planId))
  return <section className="admin-section business-section membership-detail-page">
    <Link className="businesses-back-link" to={{ pathname: '/membership-plans', search: params.toString() }}>
      <ArrowLeft size={16} aria-hidden="true" /> Back to Membership monitoring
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
      {plans.map((record) => <MembershipPlan key={record.plan.id} record={record} />)}
    </div> : feed && !feed.loading && !feed.errors.length && <p>No membership plans found for this business.</p>}
  </section>
}

export function MembershipPlans() {
  const [feed, setFeed] = useState<MembershipPlanFeed>()
  const { businessId } = useParams()
  useEffect(() => watchMembershipPlans(setFeed), [])

  const groups = groupBusinessPlans(feed?.plans ?? [])
  return businessId ? <MembershipDetails group={groups.get(businessId)} feed={feed} />
    : <MembershipDirectory feed={feed} />
}
