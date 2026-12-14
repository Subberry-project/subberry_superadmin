import { useEffect, useState } from 'react'
import type { ReactNode } from 'react'
import { ArrowLeft, ChevronRight, ReceiptText, UserRound, WalletCards, Wallet } from 'lucide-react'
import { Link, useParams, useSearchParams } from 'react-router-dom'
import { customerProfileFields, resolveCustomer, watchCustomerProfile, watchSavedCustomer } from './services/customerProfiles'
import type { CustomerProfileResult, SavedCustomer } from './services/customerProfiles'
import { membershipActive, watchPurchasedMemberships } from './services/customerMemberships'
import { dateOf, recordText, registrationDate, watchCustomers } from './services/liveRecords'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import {
  completedPurchase, customerCounts, joined, membershipDetails, membershipReceipts, purchaseDetails, totalSpent, watchMembershipReceipts,
  watchCustomerRecords, watchCustomerReferences,
} from './services/customerActivity'
import { transactionDate, transactionDetailsLocation } from './services/transactions'
import './Customers.css'

const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const dash = '—'

function DateValue({ date }: { date?: Date }) {
  return date ? <time dateTime={date.toISOString()}>{dateFormat.format(date)}</time> : dash
}

function CustomerInitials({ name }: { name: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = Array.from(words[0] ?? '')[0] ?? ''
  const last = words.length > 1 ? Array.from(words.at(-1) ?? '')[0] : ''
  return <span className="customer-initials" aria-hidden="true">
    {first ? (first + (last ?? '')).toLocaleUpperCase() : <UserRound size={16} />}
  </span>
}

function Status({ value }: { value: string }) {
  if (!value) return dash
  const label = value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').toLowerCase()
  const tone = /^(active|verified|enabled|paid|success|successful|completed|captured|succeeded)$/.test(label) ? 'positive'
    : /pending|processing|trial/.test(label) ? 'waiting'
      : /failed|blocked|suspended|rejected/.test(label) ? 'negative' : 'neutral'
  return <span className="customer-status" data-tone={tone}>{label.charAt(0).toUpperCase() + label.slice(1)}</span>
}

function Table({ title, headings, children }: { title: string; headings: string[]; children: ReactNode }) {
  return <div className="customer-scroll">
    <table aria-label={title}>
      <thead><tr>{headings.map((heading) => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
      <tbody>{children}</tbody>
    </table>
  </div>
}

function ReceiptLinks({ rows }: { rows?: LiveRecord[] }) {
  return rows?.length ? <>{rows.map((row) => <div key={row.id}>
    <Link to={transactionDetailsLocation(row.id)}>{recordText(row, 'receiptNumber', 'receiptId', 'transactionId') || row.id}</Link>
  </div>)}</> : dash
}

export function CustomerMemberships() {
  const [payments, setPayments] = useState<LiveFeed>()
  useEffect(() => watchMembershipReceipts(setPayments), [])
  const [feed, setFeed] = useState<LiveFeed>()
  const [profiles, setProfiles] = useState<LiveFeed>()
  const [params] = useSearchParams()
  useEffect(() => watchPurchasedMemberships(setFeed), [])
  useEffect(() => watchCustomers(setProfiles), [])
  const names = new Map(profiles?.records?.map((row) => [row.id, customerProfileFields(row).name]))
  const from = dateOf(params.get('from'))
  const until = dateOf(params.get('until'))
  const active = params.get('status') === 'active'
  const receipts = membershipReceipts(feed?.records ?? [], payments?.records ?? [])
  const rows = feed?.records?.filter((row) => {
    const date = registrationDate(row)
    return (!active || membershipActive(row)) && (!from || (date && date >= from)) && (!until || (date && date < until))
  }).sort((a, b) => (joined(b)?.getTime() ?? 0) - (joined(a)?.getTime() ?? 0))

  return <section className="admin-section customers-page">
    {(active || from || until) && <p>{active ? 'Active memberships' : 'Memberships'} in the selected period <Link to="/customer-memberships">Show all</Link></p>}
    {profiles?.error && <p role="alert">Could not load customer names. {profiles.error}</p>}
    {payments?.error && <p role="alert">Could not load payment receipts. {payments.error}</p>}
    {feed?.error ? <p role="alert">Could not load memberships. {feed.error}</p>
      : !rows ? <p role="status">Loading memberships...</p>
        : !rows.length ? <p>No matching customer memberships.</p>
          : <Table title="Customer memberships" headings={['Customer', 'Business', 'Plan', 'Joined', 'Expiry', 'Status', 'Receipt']}>
            {rows.map((row) => {
              const details = membershipDetails(row)
              return <tr key={row.id}>
                <td>{row.customerId ? <Link to={'/customers/' + encodeURIComponent(row.customerId)}>
                  {names.get(row.customerId) || row.customerId}</Link> : dash}</td>
                <td>{recordText(row, 'businessName', 'businessId') || dash}</td>
                <td>{details.name || row.planId || dash}</td>
                <td><DateValue date={details.joined} /></td>
                <td><DateValue date={details.expiry} /></td>
                <td><Status value={details.status} /></td>
                <td>{!payments ? 'Loading…' : payments.error ? 'Unavailable' : <ReceiptLinks rows={receipts.get(row.id)} />}</td>
              </tr>
            })}
          </Table>}
  </section>
}

function useActivity(customerId?: string) {
  const [memberships, setMemberships] = useState<LiveFeed>()
  const [transactions, setTransactions] = useState<LiveFeed>()
  useEffect(() => {
    const stopMemberships = watchCustomerRecords('memberships', customerId, setMemberships)
    const stopTransactions = watchCustomerRecords('transactions', customerId, setTransactions)
    return () => {
      stopMemberships()
      stopTransactions()
    }
  }, [customerId])
  const purchases = transactions?.records?.filter(completedPurchase)
  const errors = [memberships?.error, transactions?.error].filter(Boolean)
  return { memberships, transactions, purchases, errors }
}

function DirectoryRow({ profile, memberships, purchases }: {
  profile: LiveRecord; memberships: ReactNode; purchases: ReactNode
}) {
  const [saved, setSaved] = useState<SavedCustomer>()
  useEffect(() => watchSavedCustomer(profile.id, setSaved), [profile.id])
  const { customer, checkingDetails, detailsError } = resolveCustomer(profile, saved)
  const name = customer?.name || ''
  return <tr>
    <td><Link to={'/customers/' + encodeURIComponent(profile.id)}>
      <CustomerInitials name={name} />
      {name || (checkingDetails ? '…' : detailsError ? 'Name unavailable' : 'Name not recorded')}
    </Link></td>
    <td>{memberships}</td>
    <td>{purchases}</td>
    <td><Status value={customer?.status || ''} /><ChevronRight size={16} aria-hidden="true" /></td>
  </tr>
}

function CustomerDirectory() {
  const [feed, setFeed] = useState<LiveFeed>()
  useEffect(() => watchCustomers(setFeed), [])
  const { memberships, transactions, purchases, errors } = useActivity()
  const membershipCounts = customerCounts(memberships?.records)
  const purchaseCounts = customerCounts(purchases)
  const customers = (feed?.records ?? []).map((profile) => ({ profile, ...customerProfileFields(profile) }))
    .sort((a, b) => (b.registered?.getTime() ?? -Infinity) - (a.registered?.getTime() ?? -Infinity) ||
      a.name.localeCompare(b.name))

  return <section className="admin-section customers-page customer-list">
    {errors.map((error) => <p role="alert" key={error}>{error}</p>)}
    {!feed ? <p role="status">Loading customers…</p>
      : feed.error ? <p role="alert">Could not load customer records. {feed.error}</p>
        : !customers.length ? <p>No customer profiles found.</p>
          : <Table title="Customer directory" headings={['Customer Name', 'Memberships', 'Total Purchases', 'Status']}>
            {customers.map(({ profile }) => <DirectoryRow key={profile.id} profile={profile}
              memberships={membershipCounts ? membershipCounts.get(profile.id) ?? 0 : memberships ? dash : '…'}
              purchases={purchaseCounts ? purchaseCounts.get(profile.id) ?? 0 : transactions ? dash : '…'} />)}
          </Table>}
  </section>
}

function CustomerActivity({ customerId }: { customerId: string }) {
  const { memberships, transactions, purchases, errors } = useActivity(customerId)
  const [references, setReferences] = useState<{ docs: Map<string, LiveRecord>; errors: string[] }>()
  const [history, setHistory] = useState(false)
  useEffect(() => watchCustomerReferences(memberships?.records ?? [], transactions?.records ?? [],
    (docs, errors) => setReferences({ docs, errors })), [memberships, transactions])

  const summary = [
    { label: 'Total Memberships', icon: WalletCards, value: memberships?.records?.length ?? (memberships ? dash : '…') },
    { label: 'Total Purchases', icon: ReceiptText, value: purchases?.length ?? (transactions ? dash : '…') },
    { label: 'Total Spent', icon: Wallet, value: purchases ? totalSpent(purchases) || dash : transactions ? dash : '…' },
  ]
  const selected = history ? transactions : memberships
  const receipts = membershipReceipts(memberships?.records ?? [], transactions?.records ?? [])
  const dateFor = history ? transactionDate : joined
  const rows = [...(selected?.records ?? [])].sort((a, b) => (dateFor(b)?.getTime() ?? 0) - (dateFor(a)?.getTime() ?? 0))
  function businessName(row: LiveRecord) {
    const business = references?.docs.get('businesses/' + row.businessId)
    return recordText(row, 'businessName') || (business && recordText(business, 'businessName', 'name')) || dash
  }
  return <>
    <dl className="customer-metrics">
      {summary.map(({ label, icon: Icon, value }) => <div key={label}>
        <dt><Icon size={18} aria-hidden="true" />{label}</dt><dd>{value}</dd>
      </div>)}
    </dl>
    <section className="admin-section customer-activity">
      <div className="customer-tabs" role="tablist" aria-label="Customer activity">
        {['Memberships', 'Purchase History'].map((tab, index) => {
          const active = history === Boolean(index)
          return <button type="button" role="tab" id={'customer-tab-' + index} key={tab}
            aria-selected={active} tabIndex={active ? 0 : -1} aria-controls="customer-panel"
            onClick={() => setHistory(Boolean(index))} onKeyDown={(event) => {
              if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
              event.preventDefault()
              const next = event.key === 'Home' ? false : event.key === 'End' ? true : !history
              setHistory(next)
              event.currentTarget.parentElement?.querySelectorAll('button')[Number(next)].focus()
            }}>{tab}</button>
        })}
      </div>
      {[...new Set([...errors, ...(references?.errors ?? [])])].map((error) => <p key={error} role="alert">{error}</p>)}
      <div id="customer-panel" role="tabpanel" aria-labelledby={'customer-tab-' + Number(history)} tabIndex={0}>
        {!selected ? <p role="status">Loading activity…</p> : selected.error && !rows.length ? null
          : !rows.length ? <p>{history ? 'No purchases recorded.' : 'No memberships recorded.'}</p>
            : history ? <Table title="Purchase History" headings={['Business Name', 'Purchase Details', 'Date', 'Bill Amount', 'Discount', 'Paid Amount', 'Payment Status']}>
              {rows.map((row) => {
                const purchase = purchaseDetails(row)
                return <tr key={row.id}>
                  <td>{businessName(row)}</td><td>{purchase.description || dash}</td>
                  <td><DateValue date={purchase.date} /></td>
                  <td>{purchase.bill || dash}</td><td>{purchase.discount || dash}</td><td>{purchase.paid || dash}</td>
                  <td><Status value={purchase.status} /></td>
                </tr>
              })}
            </Table> : <Table title="Memberships" headings={['Business Name', 'Plan', 'Current Tier', 'Discount', 'Joining Date', 'Expiry Date', 'Status', 'Receipt']}>
              {rows.map((row) => {
                const plan = references?.docs.get('businesses/' + row.businessId + '/plans/' + row.planId)
                const membership = membershipDetails(row, plan)
                return <tr key={row.membershipSource + ':' + row.id}>
                  <td>{businessName(row)}</td><td>{membership.name || dash}</td><td>{membership.tier || dash}</td>
                  <td>{membership.discount || dash}</td><td><DateValue date={membership.joined} /></td>
                  <td><DateValue date={membership.expiry} /></td><td><Status value={membership.status} /></td>
                  <td>{!transactions ? 'Loading…' : transactions.error ? 'Unavailable' : <ReceiptLinks rows={receipts.get(row.id)} />}</td>
                </tr>
              })}
            </Table>}
      </div>
    </section>
  </>
}

function CustomerDetails({ customerId }: { customerId: string }) {
  const [result, setResult] = useState<CustomerProfileResult>()
  const validId = !customerId.includes('/') && customerId !== '.' && customerId !== '..'
  useEffect(() => {
    if (validId) return watchCustomerProfile(customerId, setResult)
  }, [customerId, validId])
  const customer = result?.customer
  return <section className="customers-page customer-details">
    <Link className="customer-back-link" to="/customers"><ArrowLeft size={16} aria-hidden="true" /> Back to customers</Link>
    {!validId ? <p>Customer profile not found.</p>
      : !result ? <p role="status">Loading customer profile…</p>
        : result.error ? <p role="alert">Could not load this customer profile. {result.error}</p>
          : !customer ? <p>Customer profile not found.</p> : <>
            <section className="admin-section customer-personal">
              <div className="customer-detail-heading">
                <CustomerInitials name={customer.name} /><h1>{customer.name || (result.checkingDetails ? 'Loading…' : 'Customer details')}</h1>
                <Status value={customer.status} />
              </div>
              <dl className="customer-contact">
                <div><dt>Email address</dt><dd>{customer.email}</dd></div>
                <div><dt>Phone number</dt><dd>{customer.phone}</dd></div>
                <div><dt>Registered</dt><dd><DateValue date={customer.registered} /></dd></div>
                <div><dt>Customer ID</dt><dd>{customerId}</dd></div>
              </dl>
              {result.detailsError && <p role="alert">{result.detailsError}</p>}
            </section>
            <CustomerActivity customerId={customerId} />
          </>}
  </section>
}

export function Customers() {
  const { customerId } = useParams()
  return customerId ? <CustomerDetails key={customerId} customerId={customerId} /> : <CustomerDirectory />
}
