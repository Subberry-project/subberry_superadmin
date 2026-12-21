import { useEffect, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import {
  BadgePercent, CalendarDays, ChevronDown, ChevronRight, ClipboardCheck,
  CreditCard, FilePenLine, Landmark, MessageCircle, MessagesSquare, Receipt, Store, UsersRound, Wallet,
} from 'lucide-react'
import type { LucideIcon } from 'lucide-react'
import { Bar, BarChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from 'recharts'
import { Link, useNavigate } from 'react-router-dom'
import type { To } from 'react-router-dom'
import { trendingBusinesses } from './services/paymentReports'
import { watchDashboardPeriod } from './services/dashboard'
import { completedPurchase } from './services/customerActivity'
import type { DashboardFeed, DashboardRecord } from './services/dashboard'
import { membershipActive } from './services/customerMemberships'
import { recordText, registrationDate, watchCustomers, watchRecords } from './services/liveRecords'
import { businessReviewStatus, isEditedApplication, isRemovedBusiness } from './services/businessApplications'
import type { BankQueue } from './useBankQueue'
import { amountInRupees, formatTransactionAmount, transactionAmount, transactionDetailsLocation } from './services/transactions'
import type { BusinessApplication } from './services/businessApplications'
import { watchTickets, ticketKind, isUnresolved } from './services/supportTickets'
import type { LiveFeed } from './services/liveRecords'
import './Dashboard.css'

const number = new Intl.NumberFormat('en-IN')
const currency = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 })
const dateLabel = new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric' })

const attentionItems = [
  { key: 'customers', title: 'Unresolved customer queries', path: '/customer-queries', icon: MessageCircle,
    kind: 'customer' },
  { key: 'businesses', title: 'Unresolved business queries', path: '/business-queries', icon: MessagesSquare,
    kind: 'business' },
]

function addDays(date: Date, days: number) {
  const result = new Date(date)
  result.setDate(result.getDate() + days)
  return result
}

function inPeriod(records: DashboardRecord[] | undefined, start: Date, end: Date) {
  return records?.filter((record) => {
    const date = registrationDate(record)
    return date && date >= start && date < end
  })
}

function sum(records: DashboardRecord[] | undefined, getAmount: (record: DashboardRecord) => number | undefined) {
  if (!records) return undefined
  let total = 0
  for (const record of records) {
    const amount = getAmount(record)
    if (amount === undefined) return undefined
    total += amount
  }
  return total
}

function MetricValue({ value, previous, feed, money = false, currentOnly = false }: {
  value?: number; previous?: number; feed?: DashboardFeed; money?: boolean; currentOnly?: boolean
}) {
  if (feed?.error) return <><strong>—</strong><small title={feed.error}>Data unavailable</small></>
  if (value === undefined) return <><strong>—</strong><small>{money && feed?.records ? 'Amount not recorded' : 'Loading…'}</small></>
  const change = previous ? Math.round(((value - previous) / previous) * 100) : undefined
  return <>
    <strong>{(money ? currency : number).format(value)}</strong>
    {currentOnly ? <small>Currently active in this registration period</small> : change === undefined
      ? previous === 0 && value === 0 && <small>No change from previous period</small>
      : <small><span className={change < 0 ? 'metric-down' : change > 0 ? 'metric-up' : undefined}>
        {change > 0 ? '+' : ''}{change}%
      </span> from previous period</small>}
  </>
}

function MetricLink({ label, icon: Icon, path, onNavigate, children }: {
  label: string; icon: LucideIcon; path: string; onNavigate: () => void; children: ReactNode
}) {
  return <Link className="dashboard-metric dashboard-metric-link" to={path} onClick={onNavigate}>
    <span className="dashboard-metric-label">
      <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{label}</span>
      <ChevronRight className="dashboard-metric-chevron" size={15} aria-hidden="true" />
    </span>
    <div className="dashboard-metric-value">{children}</div>
  </Link>
}

type DashboardProps = {
  onNavigate: () => void; applications: BusinessApplication[]; queueError?: string; bankQueue?: BankQueue
}

function Attention({ onNavigate, applications, queueError, bankQueue }: DashboardProps) {
  const [tickets, setTickets] = useState<LiveFeed>()
  const edited = applications.filter(isEditedApplication).length
  const approvals = [
    { title: 'Pending business approvals', queue: 'new', icon: ClipboardCheck, count: applications.length - edited, error: queueError },
    { title: 'Pending bank approvals', queue: 'bank', icon: Landmark, count: bankQueue?.requests?.length, error: bankQueue?.error },
    { title: 'Edited business requests', queue: 'edited', icon: FilePenLine, count: edited, error: queueError },
  ]

  useEffect(() => watchTickets(setTickets), [])

  const queries = attentionItems.map(({ kind, title, path, icon }) => {
    const count = tickets?.records?.filter(ticket => ticketKind(ticket) === kind && isUnresolved(ticket)).length
    return { title, path, icon, count, error: tickets?.error }
  })
  const items = [...approvals.map((item) => ({ ...item, path: '/business-approvals?queue=' + item.queue })), ...queries]
  return <section className="dashboard-panel" aria-labelledby="dashboard-attention">
    <h2 id="dashboard-attention">Needs attention</h2>
    <ul className="dashboard-attention">
      {items.map(({ title, path, icon: Icon, count, error }) => {
        const hint = error || (count === undefined ? 'Loading count' : '')
        return <li key={path}><Link to={path} onClick={onNavigate}>
          <Icon size={16} strokeWidth={1.75} aria-hidden="true" /><span>{title}</span>
          <span className={count ? 'attention-count has-items' : 'attention-count'} title={hint} aria-label={hint || undefined}>
            {error ? '—' : count === undefined ? '…' : number.format(count)}
          </span>
          <ChevronRight size={16} strokeWidth={1.75} aria-hidden="true" />
        </Link></li>
      })}
    </ul>
  </section>
}

function DashboardPeriod({ days, end, directoryFeeds, applications, queueError, onNavigate }: {
  days: number; end: Date; directoryFeeds: Record<string, DashboardFeed>; applications: BusinessApplication[]
  queueError?: string; onNavigate: () => void
}) {
  const [periodFeeds, setPeriodFeeds] = useState<Record<string, DashboardFeed>>({})
  const navigate = useNavigate()
  const feeds = { ...directoryFeeds, ...periodFeeds }
  const start = addDays(end, -days)
  const previousStart = addDays(end, -days * 2)

  useEffect(() => watchDashboardPeriod(addDays(end, -days * 2), (key, feed) =>
    setPeriodFeeds((current) => ({ ...current, [key]: feed }))), [days, end])

  function open(event: MouseEvent, destination: To) {
    if (event.defaultPrevented || event.button !== 0 || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
    if (event.target instanceof Element && event.target.closest('a, button, select, input')) return
    onNavigate()
    void navigate(destination)
  }

  const period = (key: string) => inPeriod(feeds[key]?.records, start, end)
  const previous = (key: string) => inPeriod(feeds[key]?.records, previousStart, start)
  const businessRecords = feeds.businesses?.records
  const rankings = businessRecords && feeds.transactions?.records
    ? trendingBusinesses(businessRecords, feeds.transactions.records, start, end) : undefined
  const businesses = period('businesses')?.filter(({ published }) => published === true)
  const previousBusinesses = previous('businesses')?.filter(({ published }) => published === true)
  const customers = period('customers')
  const transactions = period('transactions')?.filter(completedPurchase)
  const recentTransactions = period('transactions')?.sort((a, b) =>
    (registrationDate(b)?.getTime() ?? 0) - (registrationDate(a)?.getTime() ?? 0)).slice(0, 5)
  const previousTransactions = previous('transactions')?.filter(completedPurchase)
  const savings = (row: DashboardRecord) => amountInRupees(row, ['discountPaise', 'discountAmountPaise'], ['discountAmountInr'])
  const metrics = [
    { label: 'Total businesses', icon: Store, path: '/businesses', feed: 'businesses', value: businesses?.length, previous: previousBusinesses?.length },
    { label: 'Total customers', icon: UsersRound, path: '/customers', feed: 'customers', value: customers?.length, previous: previous('customers')?.length },
    { label: 'Active memberships', icon: CreditCard, path: `/customer-memberships?status=active&from=${start.toISOString()}&until=${end.toISOString()}`, feed: 'memberships', value: period('memberships')?.filter(membershipActive).length, currentOnly: true },
    { label: 'Total transactions', icon: Receipt, path: '/transactions', feed: 'transactions', value: transactions?.length, previous: previousTransactions?.length },
    { label: 'Transaction value', icon: Wallet, path: '/transactions', feed: 'transactions', value: sum(transactions, transactionAmount), previous: sum(previousTransactions, transactionAmount), money: true },
    { label: 'Customer savings', icon: BadgePercent, path: '/transactions', feed: 'transactions', value: sum(transactions, savings), previous: sum(previousTransactions, savings), money: true },
  ]
  const [totalBusinesses, totalCustomers, ...otherMetrics] = metrics
  const interval = days <= 7 ? 1 : days <= 30 ? 7 : 14
  const growth = Array.from({ length: Math.ceil(days / interval) }, (_, index) => {
    const from = addDays(start, index * interval)
    const to = addDays(start, Math.min((index + 1) * interval, days))
    return { date: dateLabel.format(from), Customers: inPeriod(customers, from, to)?.length, Businesses: inPeriod(businesses, from, to)?.length }
  })
  const statuses = [
    { key: 'approved', title: 'Approved', path: '/businesses?status=approved', color: 'var(--chart-customers)' },
    { key: 'pending', title: 'Pending', path: '/business-approvals', color: '#facc15' },
    { key: 'rejected', title: 'Rejected', path: '/businesses?status=rejected', color: '#af3131' },
    { key: 'inactive', title: 'Inactive', path: '/businesses?status=inactive', color: 'color-mix(in srgb, var(--graphite) 30%, var(--cloud-white))' },
  ].map((status) => ({ ...status, count: businessRecords?.filter((record) =>
    (businessReviewStatus(record) ?? 'inactive') === status.key).length }))
  let offset = 0
  const segments = statuses.map(({ count, color }) => {
    const before = offset
    offset += businessRecords?.length ? (count ?? 0) / businessRecords.length * 100 : 0
    return `${color} ${before}% ${offset}%`
  })
  return <>
    <section className="dashboard-metrics dashboard-kpis" aria-label="Platform overview metrics">
      {[totalBusinesses, totalCustomers].map(({ label, icon, path, feed, ...metric }) => <MetricLink
        key={label} label={label} icon={icon} path={path} onNavigate={onNavigate}>
        <MetricValue {...metric} feed={feeds[feed]} />
      </MetricLink>)}
      <MetricLink label="Pending approvals" icon={ClipboardCheck} path="/business-approvals" onNavigate={onNavigate}>
        <strong>{queueError ? '—' : number.format(applications.length)}</strong><small>View queue</small>
      </MetricLink>
    </section>
    <div className="dashboard-primary-row">
    <section className="dashboard-panel dashboard-panel-clickable" aria-labelledby="dashboard-growth"
      onClick={(event) => open(event, '/customers')}>
      <div className="dashboard-panel-heading">
        <div><h2 id="dashboard-growth"><Link className="dashboard-heading-link" to="/customers" onClick={onNavigate}>Registration trends</Link></h2>
          <p>Customer registrations and published businesses</p></div>
        <div className="growth-key">
          <Link to="/customers" onClick={onNavigate}><i aria-hidden="true" />Customers</Link>
          <Link to="/businesses" onClick={onNavigate}><i aria-hidden="true" />Businesses</Link>
        </div>
      </div>
      {feeds.customers?.error || feeds.businesses?.error ? <p className="dashboard-message" role="status">Some registration data is unavailable.</p> : null}
      {customers || businesses ? <div className="growth-chart">
        <ResponsiveContainer width="100%" height="100%">
          <BarChart data={growth} accessibilityLayer margin={{ top: 8, right: 4, bottom: 0, left: 0 }}>
            <CartesianGrid vertical={false} stroke="var(--border)" />
            <XAxis dataKey="date" tickLine={false} tick={{ fontSize: 12, fill: 'var(--muted)' }} />
            <YAxis allowDecimals={false} tickLine={false} axisLine={false} width={44} tick={{ fontSize: 12, fill: 'var(--muted)' }} />
            <Tooltip cursor={{ fill: 'var(--accent-soft)' }}
              contentStyle={{ background: 'var(--surface)', borderColor: 'var(--border)' }}
              itemStyle={{ color: 'var(--heading)' }} />
            <Bar dataKey="Customers" fill="var(--chart-customers)" radius={[5, 5, 0, 0]} maxBarSize={10}
              onClick={(_entry, _index, event) => { event.stopPropagation(); open(event, '/customers') }} />
            <Bar dataKey="Businesses" fill="var(--chart-businesses)" radius={[4, 4, 0, 0]} maxBarSize={8}
              onClick={(_entry, _index, event) => { event.stopPropagation(); open(event, '/businesses') }} />
          </BarChart>
        </ResponsiveContainer>
      </div> : <p className="dashboard-message">{feeds.customers?.error && feeds.businesses?.error ? 'Growth data unavailable.' : 'Loading growth data…'}</p>}
    </section>
    <section className="dashboard-panel" aria-labelledby="dashboard-trending">
      <div className="dashboard-panel-heading">
        <div><h2 id="dashboard-trending">Trending Businesses</h2>
          <p>Unique customers who bought memberships or paid bills</p></div>
      </div>
      {feeds.businesses?.error || feeds.transactions?.error ? <p className="dashboard-message" role="alert">Could not load business rankings.</p>
        : !rankings ? <p className="dashboard-message" role="status">Loading business rankings...</p>
          : !rankings.length ? <p className="dashboard-message">No qualifying payments in this date range.</p>
            : <div className="dashboard-table-wrap trending-scroll">
              <table className="dashboard-table" aria-labelledby="dashboard-trending">
                <thead><tr><th scope="col">Rank</th><th scope="col">Business</th><th scope="col">Unique customers</th></tr></thead>
                <tbody>{rankings.map(({ id, name, count }, index) => <tr key={id}>
                  <td>{number.format(index + 1)}</td>
                  <td><Link to={'/businesses/' + encodeURIComponent(id)} onClick={onNavigate}>{name}</Link></td>
                  <td>{number.format(count)}</td>
                </tr>)}</tbody>
              </table>
            </div>}
    </section>
    </div>
    <section className="dashboard-panel dashboard-panel-clickable" aria-labelledby="dashboard-recent-transactions"
      onClick={(event) => open(event, '/transactions')}>
      <div className="dashboard-panel-heading">
        <h2 id="dashboard-recent-transactions">Recent transactions</h2>
        <Link to="/transactions" onClick={onNavigate}>View all transactions</Link>
      </div>
      {feeds.transactions?.error ? <p className="dashboard-message" role="status">Transaction data unavailable.</p>
        : !recentTransactions ? <p className="dashboard-message" role="status">Loading transactions…</p>
          : recentTransactions.length ? <div className="dashboard-table-wrap"><table className="dashboard-table">
            <thead><tr><th scope="col">Transaction</th><th scope="col">Date</th><th scope="col">Status</th><th scope="col">Amount</th></tr></thead>
            <tbody>{recentTransactions.map((row) => {
              const date = registrationDate(row)
              const destination = transactionDetailsLocation(row.id)
              return <tr key={row.id} onClick={(event) => { event.stopPropagation(); open(event, destination) }}>
                <td><Link className="dashboard-transaction-link" to={destination} onClick={onNavigate}>
                  {recordText(row, 'transactionId', 'receiptId') || row.id}
                </Link></td><td>{date?.toLocaleDateString() || '—'}</td>
                <td>{recordText(row, 'paymentStatus', 'status') || '—'}</td>
                <td>{formatTransactionAmount(transactionAmount(row), row.currency) || '—'}</td>
              </tr>
            })}</tbody>
          </table></div> : <p className="dashboard-message">No transactions in this date range.</p>}
    </section>
    <section className="dashboard-metrics dashboard-other-metrics" aria-label="Additional platform metrics">
      {otherMetrics.map(({ label, icon, path, feed, ...metric }) => <MetricLink
        key={label} label={label} icon={icon} path={path} onNavigate={onNavigate}>
        <MetricValue {...metric} feed={feeds[feed]} />
      </MetricLink>)}
    </section>
    <section className="dashboard-panel dashboard-panel-clickable" aria-labelledby="dashboard-status"
      onClick={(event) => open(event, '/businesses')}>
      <h2 id="dashboard-status"><Link className="dashboard-heading-link" to="/businesses" onClick={onNavigate}>Current business status</Link></h2>
      <div className="dashboard-status">
        <Link className="business-donut" to="/businesses" onClick={onNavigate}
          style={{ background: businessRecords?.length ? `conic-gradient(${segments.join(', ')})` : undefined }}>
          <div><strong>{businessRecords ? number.format(businessRecords.length) : '—'}</strong><span>All records</span></div>
        </Link>
        <dl>
          {statuses.map(({ title, path, color, count }) => <div key={title}
            onClick={(event) => { event.stopPropagation(); open(event, path) }}>
            <dt><Link className="dashboard-status-link" to={path} onClick={onNavigate}>
              <i style={{ background: color }} aria-hidden="true" />{title}
            </Link></dt>
            <dd><strong>{count === undefined ? '—' : number.format(count)}</strong>
              <span>{businessRecords?.length ? ((count ?? 0) / businessRecords.length * 100).toFixed(1) + '%' : '—'}</span></dd>
          </div>)}
        </dl>
      </div>
      {feeds.businesses?.error && <p className="dashboard-message">Business status data unavailable.</p>}
    </section>
  </>
}

export default function Dashboard({ onNavigate, applications, queueError, bankQueue }: DashboardProps) {
  const [days, setDays] = useState(30)
  const [directoryFeeds, setDirectoryFeeds] = useState<Record<string, DashboardFeed>>({})
  const [end, setEnd] = useState(() => {
    const tomorrow = addDays(new Date(), 1)
    tomorrow.setHours(0, 0, 0, 0)
    return tomorrow
  })

  useEffect(() => {
    const timer = window.setTimeout(() => setEnd(addDays(end, 1)), Math.max(1, end.getTime() - Date.now()))
    return () => window.clearTimeout(timer)
  }, [end])

  useEffect(() => {
    const businesses = watchRecords('businesses', [], (feed) =>
      setDirectoryFeeds((current) => ({
        ...current, businesses: { ...feed, records: feed.records?.filter((record) => !isRemovedBusiness(record)) },
      })))
    const customers = watchCustomers((feed) =>
      setDirectoryFeeds((current) => ({ ...current, customers: feed })))
    return () => { businesses(); customers() }
  }, [])

  return <div className="dashboard-page">
    <div className="dashboard-overview">
      <h1>Platform overview</h1>
      <label className="dashboard-filter">
        <CalendarDays size={16} strokeWidth={1.75} aria-hidden="true" />
        <select aria-label="Dashboard date range" value={days} onChange={(event) => setDays(Number(event.target.value))}>
          <option value="7">Last 7 days</option><option value="30">Last 30 days</option><option value="90">Last 90 days</option>
        </select>
        <ChevronDown size={16} aria-hidden="true" />
      </label>
    </div>
    <DashboardPeriod key={`${days}-${end.getTime()}`} days={days} end={end} directoryFeeds={directoryFeeds}
      applications={applications} queueError={queueError} onNavigate={onNavigate} />
    <Attention onNavigate={onNavigate} applications={applications} queueError={queueError} bankQueue={bankQueue} />
  </div>
}
