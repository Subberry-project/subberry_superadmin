import { useEffect, useState } from 'react'
import { ArrowLeft, CircleCheck, CirclePause, Download, WalletCards, Search, Tags } from 'lucide-react'
import { Link, useLocation, useParams, useSearchParams } from 'react-router-dom'
import { BusinessRecordLogo } from './BusinessApprovals'
import { recordText } from './services/liveRecords'
import { planRewards } from './services/membershipRewards'
import { watchMembershipPlans } from './services/membershipPlans'
import type { BusinessPlan, MembershipPlanFeed } from './services/membershipPlans'
import { amountInRupees, formatTransactionAmount } from './services/transactions'
import './Businesses.css'
import './MembershipPlans.css'

const pageSize = 10
const planPaymentLabels = {
  active: { badge: 'Active', detail: 'Payment received' },
  inactive: { badge: 'Inactive', detail: 'No completed payment' },
  checking: { badge: 'Checking...', detail: 'Checking...' },
  unavailable: { badge: 'Payment status unavailable', detail: 'Could not check payment' },
}
const paymentStatusOrder = { active: 0, inactive: 1, checking: 2, unavailable: 3 }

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

const headings = ['Business Name', 'Members', 'Status']
const missing = 'Not provided'
const percentage = new Intl.NumberFormat('en-IN', { maximumFractionDigits: 2 })
function percent(value?: number) {
  return value === undefined ? missing : percentage.format(value) + '%'
}

function configuration(record: BusinessPlan) {
  const { plan } = record
  const rewards = planRewards(plan)
  const duration = plan.validity
  const validity = typeof duration === 'string' ? duration.trim()
    : duration?.value != null && typeof duration.unit === 'string'
      ? [duration.value, duration.unit].join(' ') : ''
  const money = (amount: unknown) => typeof amount === 'number' && Number.isFinite(amount)
    ? formatTransactionAmount(amount / 100, plan.currency) : missing
  return {
    ...rewards,
    fee: paymentPrice(record) || missing,
    validity: validity || missing,
    minimum: money(plan.minimumBillPaise),
    target: money(plan.rewardTerms?.annualSpendingTargetPaise),
  }
}

function MembershipPlan({ record, showName }: { record: BusinessPlan; showName: boolean }) {
  const config = configuration(record)
  const fields = [
    ['Membership fee', config.fee], ['Validity', config.validity],
    ['Maximum discount', percent(config.maximum)], ['Minimum purchase amount', config.minimum],
    ['Annual spending target', config.target],
  ]
  return <article className="plan-config">
    {showName && <h2>{planName(record)}</h2>}
    <section>
      <h3><WalletCards size={18} aria-hidden="true" />Membership Details</h3>
      <dl className="plan-values">
        {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>
    </section>
    <section>
      <h3><Tags size={18} aria-hidden="true" />Reward Structure</h3>
      <div className="plan-rewards">
        {[config.spend, config.loyalty].map((reward) => <div key={reward.name}>
          <h4>{reward.name}</h4>
          <dl>
            <div><dt>Reward allocation</dt><dd>{percent(reward.allocation)}</dd></div>
            <div><dt>Maximum discount</dt><dd>{percent(reward.maximum)}</dd></div>
            <div><dt>Discount per {reward.unit}</dt><dd>{percent(reward.increment)}</dd></div>
          </dl>
        </div>)}
      </div>
    </section>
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
    ['Business Name', 'Plan', 'Membership Fee', 'Spend Rewards', 'Loyalty Streak', 'Maximum Discount', 'Members', 'Status'],
    ...records.map((record) => {
      const config = configuration(record)
      return [record.businessName || record.businessId, planName(record), config.fee,
        percent(config.spend.allocation), percent(config.loyalty.allocation), percent(config.maximum),
        String(record.members ?? ''), planPaymentLabels[record.paymentStatus].badge]
    }),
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

  return <section className="business-section membership-directory" aria-label="Membership Plans">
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
            <thead><tr>{headings.map((heading) =>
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
      <ArrowLeft size={16} aria-hidden="true" /> Back to Membership Plans
    </Link>
    <header className="business-detail-header membership-detail-heading">
      {group && <BusinessRecordLogo business={group.business} fallback={group.plans[0].plan} name={group.name} showPlaceholder />}
      <div>
        <h1>{group && group.name !== group.business.id ? group.name : 'Membership details'}</h1>
      </div>
    </header>
    <MembershipFeedStatus feed={feed} />
    {group ? <div className="membership-detail-plans">
      {plans.map((record) => <MembershipPlan key={record.plan.id} record={record} showName={plans.length > 1} />)}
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
