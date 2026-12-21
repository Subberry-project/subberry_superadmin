import { useEffect, useState } from 'react'
import { ArrowLeft, CalendarDays, ChevronRight, Search } from 'lucide-react'
import { Link, useMatch, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { BusinessPaymentsHeader, MonthlySummary } from './PaymentReports'
import { businessPeriod } from './services/paymentReports'
import { watchCustomerProfile } from './services/customerProfiles'
import { watchBusinessRecord } from './services/businessApplications'
import { paidAmount, refundedAmount } from './services/customerActivity'
import { dateOf, recordText, watchRecords } from './services/liveRecords'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import {
  amountInRupees, formatTransactionAmount, inPaymentRange, matchesTab, paymentDate, paymentFilters, paymentGroup,
  transactionCategory, transactionFields, transactionPaymentStatus, transactionTabs, transactionText,
} from './services/transactions'
import './Businesses.css'
import './Transactions.css'

const dash = '\u2014'
const pageSize = 25
const dateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })
const timeFormat = new Intl.DateTimeFormat('en-IN', { timeStyle: 'short', timeZone: 'Asia/Kolkata' })
const dateTimeFormat = new Intl.DateTimeFormat('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: 'Asia/Kolkata',
})

function statusLabel(status: string) {
  return status.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ').replace(/^./, (letter) => letter.toUpperCase())
}

function timestamp(value: unknown) {
  const date = dateOf(value)
  return date ? dateTimeFormat.format(date) : undefined
}

function transactionReference(record: LiveRecord) {
  return recordText(record, 'transactionId', 'receiptId', 'receiptNumber') || record.id
}

function customerName(record: LiveRecord) {
  return transactionText(record, 'customerName', 'customerDisplayName', 'displayName')
}

function displayStatus(record: LiveRecord) {
  const status = transactionPaymentStatus(record)
  const overall = recordText(record, 'status')
  if (paymentGroup(overall) === 'Refunded') return overall
  if (paymentGroup(status) === 'Refunded') return status
  const refund = refundedAmount(record)
  if (refund && refund > 0) return refund < (paidAmount(record) ?? 0) ? 'Partially refunded' : 'Refunded'
  return status
}

function paymentDetails(record: LiveRecord) {
  const date = paymentDate(record)
  return [
    transactionReference(record), date ? dateTimeFormat.format(date) : '',
    customerName(record) || recordText(record, 'customerId'),
    transactionCategory(record) || statusLabel(recordText(record, 'transactionType', 'type', 'source')),
    formatTransactionAmount(paidAmount(record), record.currency) || '', statusLabel(displayStatus(record)),
  ]
}

function discount(record: LiveRecord) {
  const amount = amountInRupees(record, ['discountPaise', 'discountAmountPaise'], ['discountAmountInr', 'discountInr'])
  const rate = recordText(record, 'discountPercent', 'discountPercentage')
  return formatTransactionAmount(amount, record.currency) || (rate && rate + '%')
}

function watchTransactionHistory(update: (feed: LiveFeed) => void) {
  const customerNames = new Map<string, string>()
  const customerWatches = new Map<string, () => void>()
  const businesses = new Map<string, string>()
  const businessWatches = new Map<string, () => void>()
  let feed: LiveFeed

  function publish() {
    update({
      ...feed,
      records: feed.records?.map((record) => {
        const name = customerNames.get(transactionText(record, 'customerId'))
        const businessName = recordText(record, 'businessName') || businesses.get(record.businessId)
        return { ...record, customerName: customerName(record) || name, businessName }
      }),
    })
  }

  const stopTransactions = watchRecords('transactions', [], (next) => {
    feed = { ...next, records: next.records?.map(transactionFields) }
    const missingBusinesses = new Set((feed.records ?? []).flatMap((record) => {
      const id = recordText(record, 'businessId')
      return id && !id.includes('/') && !recordText(record, 'businessName') ? [id] : []
    }))
    for (const [id, unsubscribe] of businessWatches) {
      if (missingBusinesses.has(id)) continue
      unsubscribe()
      businessWatches.delete(id)
      businesses.delete(id)
    }
    for (const id of missingBusinesses) {
      if (businessWatches.has(id)) continue
      businessWatches.set(id, watchBusinessRecord(id, (business) => {
        businesses.set(id, recordText(business, 'businessName', 'name'))
        publish()
      }, () => {
        businesses.delete(id)
        publish()
      }))
    }
    const missingIds = new Set((feed.records ?? []).flatMap((record) => {
      const id = transactionText(record, 'customerId')
      return id && !id.includes('/') && !customerName(record) ? [id] : []
    }))
    for (const [id, unsubscribe] of customerWatches) {
      if (missingIds.has(id)) continue
      unsubscribe()
      customerWatches.delete(id)
      customerNames.delete(id)
    }
    for (const id of missingIds) {
      if (customerWatches.has(id)) continue
      customerWatches.set(id, watchCustomerProfile(id, ({ customer }) => {
        const name = customer?.name ?? ''
        if (name === (customerNames.get(id) ?? '')) return
        customerNames.set(id, name)
        publish()
      }, 'name'))
    }
    publish()
  })

  return () => {
    stopTransactions()
    for (const unsubscribe of businessWatches.values()) unsubscribe()
    for (const unsubscribe of customerWatches.values()) unsubscribe()
  }
}

function PaymentStatus({ status }: { status: string }) {
  if (!status) return null
  return <span className="approval-status transaction-status" data-status={paymentGroup(status)}>
    {statusLabel(status)}
  </span>
}

function records(value: unknown): Record<string, unknown>[] {
  return Array.isArray(value) ? value.filter((item): item is Record<string, unknown> =>
    Boolean(item) && typeof item === 'object' && !Array.isArray(item)) : []
}

type TransactionField = [label: string, value: string | undefined]

function DetailFields({ fields }: { fields: TransactionField[] }) {
  return <dl className="transaction-fields">
    {fields.map(([label, value]) => value ? <div key={label}><dt>{label}</dt><dd>{value}</dd></div> : null)}
  </dl>
}

function DetailsSection({ title, fields }: { title: string; fields: TransactionField[] }) {
  if (!fields.some(([, value]) => value)) return null
  return <section className="transaction-detail-section">
    <h2>{title}</h2>
    <DetailFields fields={fields} />
  </section>
}

function TransactionDetails({ record }: { record: LiveRecord }) {
  const reference = transactionReference(record)
  const status = displayStatus(record)
  const transactionStatus = recordText(record, 'status')
  const date = paymentDate(record)
  const customer = customerName(record)
  const business = recordText(record, 'businessName')
  const customerId = transactionText(record, 'customerId')
  const businessId = recordText(record, 'businessId')
  const currency = recordText(record, 'currency')
  const finalAmount = formatTransactionAmount(paidAmount(record), currency)
  const summaryFields: TransactionField[] = [
    ['Customer name', customer],
    ['Business name', business],
    ['Transaction date', date ? dateTimeFormat.format(date) : undefined],
  ].filter((field): field is TransactionField => Boolean(field[1]))
  const receipt = recordText(record, 'receiptNumber', 'receiptId')
  const money = (paise: string[], rupees: string[]) =>
    formatTransactionAmount(amountInRupees(record, paise, rupees), currency)
  const rawItems = record.purchaseItems ?? record.productNames ?? record.items
  const items = Array.isArray(rawItems) ? rawItems.flatMap((item) => {
    if (typeof item === 'string' && item.trim()) return [{ name: item.trim(), quantity: '', amount: '' }]
    if (!item || typeof item !== 'object') return []
    const name = recordText(item, 'name', 'productName', 'itemName', 'title', 'productId')
    return name ? [{
      name,
      quantity: recordText(item, 'quantity', 'qty'),
      amount: formatTransactionAmount(amountInRupees(item, ['totalAmountPaise', 'amountPaise'], ['totalAmountInr', 'amountInr', 'amount']), currency),
    }] : []
  }) : []
  const hasQuantity = items.some((item) => item.quantity)
  const hasItemAmounts = items.some((item) => item.amount)
  const refunds = records(record.refunds).map((refund, index) => {
    const id = recordText(refund, 'refundId', 'razorpayRefundId', 'id')
    const fields: TransactionField[] = [
      ['Refund ID', id],
      ['Amount', formatTransactionAmount(amountInRupees(refund, ['amountPaise'], ['amountInr', 'amount']), refund.currency ?? currency)],
      ['Status', statusLabel(recordText(refund, 'status'))],
      ['Date', timestamp(refund.createdAt) ?? timestamp(refund.date)],
      ['Reason', recordText(refund, 'reason')],
    ]
    return { key: id || index, fields }
  }).filter(({ fields }) => fields.some(([, value]) => value))

  return <>
    <header className="transaction-detail-heading">
      <h1>Transaction details</h1>
    </header>
    {(finalAmount || status || summaryFields.length > 0) && <div className="transaction-summary">
      {(finalAmount || status) && <div className="transaction-summary-payment">
        {finalAmount && <div className="transaction-summary-total">
          <span>Final amount</span>
          <strong>{finalAmount}</strong>
        </div>}
        <PaymentStatus status={status} />
      </div>}
      {summaryFields.length > 0 && <dl className="transaction-summary-fields">
        {summaryFields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
      </dl>}
    </div>}
    <div className="transaction-detail-sections">
      <div className="transaction-detail-column">
        <DetailsSection title="Payment" fields={[
          ['Payment method', statusLabel(recordText(record, 'paymentMethod'))],
          ['Payment provider', recordText(record, 'paymentProvider', 'gateway')],
          ['Payment date', timestamp(record.paidAt) ?? timestamp(record.capturedAt)],
          ['Verification status', statusLabel(recordText(record, 'paymentVerificationStatus'))],
          ['Verified at', timestamp(record.verifiedAt)],
          ['Failure reason', recordText(record, 'failureReason', 'paymentFailureReason')],
        ]} />
        <DetailsSection title="Amounts" fields={[
          ['Bill amount', money(['billAmountPaise', 'originalAmountPaise'], ['billAmountInr', 'originalAmountInr'])],
          ['Discount', discount(record)],
          ['Tax', money(['taxPaise', 'taxAmountPaise'], ['taxInr', 'taxAmountInr'])],
          ['Qualifying spend', money(['qualifyingSpendPaise'], ['qualifyingSpendInr'])],
          ['Refunded amount', money(['refundedAmountPaise', 'refundAmountPaise'], ['refundedAmountInr', 'refundAmountInr'])],
          ['Currency', currency],
        ]} />
        <DetailsSection title="Transaction information" fields={[
          ['Type', statusLabel(recordText(record, 'transactionType', 'type'))],
          ['Transaction status', transactionStatus.toLowerCase() !== status.toLowerCase() ? statusLabel(transactionStatus) : undefined],
          ['Last updated', timestamp(record.updatedAt)],
          ['Description', recordText(record, 'description')],
        ]} />
      </div>
      <div className="transaction-detail-column">
        <DetailsSection title="References" fields={[
          ['Transaction ID', reference],
          ['Receipt', receipt !== reference ? receipt : undefined],
          ['Membership ID', recordText(record, 'membershipId')],
          ['Payment ID', recordText(record, 'razorpayPaymentId', 'gatewayPaymentId', 'paymentId')],
          ['Order ID', recordText(record, 'razorpayOrderId', 'gatewayOrderId', 'orderId')],
          ['QR code ID', recordText(record, 'razorpayQrCodeId')],
          ['Customer ID', customerId],
          ['Business ID', businessId],
          ['Firestore document ID', reference !== record.id ? record.id : undefined],
        ]} />
        <DetailsSection title="Membership and offers" fields={[
          ['Plan', recordText(record, 'planName')], ['Plan ID', recordText(record, 'planId')],
          ['Subscription ID', recordText(record, 'subscriptionId')],
          ['Offer', recordText(record, 'offerName', 'discountName')],
          ['Offer ID', recordText(record, 'offerId', 'discountId')],
          ['Coupon code', recordText(record, 'couponCode', 'promoCode')],
        ]} />
      </div>
      {items.length > 0 && <section className="transaction-detail-section">
        <h2>Purchase items</h2>
        <table className="transaction-items" aria-label="Purchase items">
          <thead><tr>
            <th scope="col">Item</th>
            {hasQuantity && <th scope="col" className="transaction-item-number">Quantity</th>}
            {hasItemAmounts && <th scope="col" className="transaction-item-number">Amount</th>}
          </tr></thead>
          <tbody>{items.map(({ name, quantity, amount }, index) => <tr key={index}>
            <td>{name}</td>
            {hasQuantity && <td className="transaction-item-number">{quantity || '—'}</td>}
            {hasItemAmounts && <td className="transaction-item-number">{amount || '—'}</td>}
          </tr>)}</tbody>
        </table>
      </section>}
      {refunds.length > 0 && <section className="transaction-detail-section">
        <h2>Refunds</h2>
        <ul className="transaction-refunds">
          {refunds.map(({ key, fields }) => <li key={key}>
            <DetailFields fields={fields} />
          </li>)}
        </ul>
      </section>}
    </div>
  </>
}

export function Transactions() {
  const [feed, setFeed] = useState<LiveFeed>()
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const { transactionId: pathId, businessId } = useParams()
  const monthly = useMatch('/transactions/monthly-summary')
  const [params, setParams] = useSearchParams()
  const navigate = useNavigate()
  const transactionId = params.get('transactionId') || pathId
  const tab = transactionTabs.find((item) => item === params.get('tab')) ?? transactionTabs[0]
  const search = params.get('q') ?? ''
  const { from, to } = businessId ? businessPeriod(params) : { from: params.get('from') ?? '', to: params.get('to') ?? '' }
  const status = paymentFilters.find((item) => item === params.get('status')) ?? ''
  useEffect(() => watchTransactionHistory(setFeed), [])

  function applyRange(start: string, end: string) {
    const next = new URLSearchParams(params)
    next.set('period', start && end ? 'Custom Date Range' : 'All Time')
    if (start && end) {
      next.set('from', start)
      next.set('to', end)
    } else {
      next.delete('from')
      next.delete('to')
    }
    setParams(next, { replace: true })
    setVisibleCount(pageSize)
  }

  function change(key: string, value: string) {
    const next = new URLSearchParams(params)
    if (value) next.set(key, value)
    else next.delete(key)
    setParams(next, { replace: true })
    setVisibleCount(pageSize)
  }

  if (monthly) return <MonthlySummary feed={feed} details={paymentDetails} />
  if (transactionId) {
    const record = feed?.records?.find((item) => item.id === transactionId)
    const back = new URLSearchParams(params)
    back.delete('transactionId')
    const returnBusiness = back.get('returnBusiness')
    back.delete('returnBusiness')
    return <section className="admin-section business-section transaction-detail-page">
      <Link to={{ pathname: returnBusiness ? '/transactions/business/' + encodeURIComponent(returnBusiness) : '/transactions', search: back.toString() }}
        className="businesses-back-link"><ArrowLeft size={16} aria-hidden="true" /> Back to {returnBusiness ? 'business payments' : 'transactions'}</Link>
      {record ? <TransactionDetails record={record} /> : <div className="business-detail-header">
        <div>
          <h1>Transaction details</h1>
          {feed?.error ? <p role="alert">Could not load this transaction. {feed.error}</p>
            : !feed ? <p role="status">Loading transaction details...</p> : <p>Transaction not found.</p>}
        </div>
      </div>}
    </section>
  }

  const term = search.trim().toLowerCase()
  const invalidRange = from && to && from > to
  const rows = businessId ? feed?.records?.filter((row) => recordText(row, 'businessId') === businessId) ?? [] : feed?.records ?? []
  const filtered = rows.filter((record) => {
    if (status && paymentGroup(displayStatus(record)) !== status) return false
    if (!inPaymentRange(paymentDate(record), from, to)) return false
    return !term || [record.id, customerName(record), ...[
      'transactionId', 'receiptId', 'receiptNumber', 'customerId', 'businessName', 'businessId',
      'razorpayPaymentId', 'gatewayPaymentId', 'paymentId', 'razorpayOrderId', 'gatewayOrderId',
      'orderId', 'membershipId', 'subscriptionId', 'razorpaySubscriptionId', 'planName',
    ].map((key) => recordText(record, key))].some((value) => value.toLowerCase().includes(term))
  })
  const matching = filtered.filter((record) => matchesTab(record, tab)).sort((a, b) =>
    (paymentDate(b)?.getTime() ?? -Infinity) - (paymentDate(a)?.getTime() ?? -Infinity) || a.id.localeCompare(b.id))
  const showDiscount = !businessId && (tab === 'Pay Bills' || matching.some(discount))
  function location(id: string) {
    const next = new URLSearchParams(params)
    next.set('transactionId', id)
    if (businessId) next.set('returnBusiness', businessId)
    return { pathname: '/transactions', search: next.toString() }
  }

  return <section className="admin-section business-section businesses-directory transaction-directory">
    {businessId ? feed?.records && <BusinessPaymentsHeader id={businessId} rows={rows} onApply={applyRange}
      exportRows={feed.error ? [] : matching} tab={tab} details={paymentDetails} /> :
      <div className="tx-heading">
        <h1>Transactions</h1>
        <Link className="tx-summary-button" to="/transactions/monthly-summary"><CalendarDays size={17} aria-hidden="true" />Monthly Summary</Link>
      </div>}
    <div className="transaction-tabs" role="tablist" aria-label="Transaction type">
      {transactionTabs.map((item, index) => <button key={item} type="button" role="tab"
        id={'tx-tab-' + index} aria-selected={tab === item} aria-controls="tx-panel" tabIndex={tab === item ? 0 : -1}
        onClick={() => change('tab', item)} onKeyDown={(event) => {
          if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return
          event.preventDefault()
          const count = transactionTabs.length
          const target = event.key === 'Home' ? 0 : event.key === 'End' ? count - 1
            : (index + (event.key === 'ArrowRight' ? 1 : -1) + count) % count
          change('tab', transactionTabs[target])
          event.currentTarget.parentElement?.querySelectorAll('button')[target].focus()
        }}>{item}</button>)}
    </div>
    {!businessId && <div className="businesses-controls">
      <label className="businesses-search">Search
        <span className="businesses-search-input"><Search size={16} aria-hidden="true" />
          <input type="search" value={search} placeholder="Customer, business or payment ID"
            onChange={(event) => change('q', event.target.value)} />
        </span>
      </label>
      <label>From<input type="date" value={from} max={to || undefined} onChange={(event) => change('from', event.target.value)} /></label>
      <label>To<input type="date" value={to} min={from || undefined} onChange={(event) => change('to', event.target.value)} /></label>
      <label>Payment status<select value={status} onChange={(event) => change('status', event.target.value)}>
        <option value="">All Statuses</option>
        {paymentFilters.map((item) => <option key={item}>{item}</option>)}
      </select></label>
      {(search || from || to || status) && <button type="button" className="tx-clear" onClick={() => {
        setParams({ tab }, { replace: true })
        setVisibleCount(pageSize)
      }}>Clear filters</button>}
    </div>}
    <div id="tx-panel" role="tabpanel" aria-labelledby={'tx-tab-' + transactionTabs.indexOf(tab)}>
      {feed?.error ? <p role="alert">Could not load transaction history. {feed.error}</p>
        : !feed ? <p role="status">Loading transaction history...</p>
          : invalidRange ? <p role="alert">Choose an end date on or after the start date.</p>
            : !matching.length ? <p className="tx-empty" role="status">{term || from || to || status
              ? 'No transactions match these filters.' : 'No transactions recorded for ' + tab + '.'}</p>
              : <>
                <div className="businesses-table-wrap">
                  <table className="businesses-table transactions-table" aria-label={tab + ' transactions'}>
                    <thead><tr>
                      <th scope="col">Transaction ID</th>
                      {businessId && <th scope="col">Date</th>}
                      <th scope="col">Customer Name</th><th scope="col">{businessId ? 'Payment Type' : 'Business'}</th>
                      <th scope="col" className="transaction-table-amount">Amount</th>
                      {showDiscount && <th scope="col" className="transaction-table-amount">Discount</th>}
                      {!businessId && <th scope="col">Payment date</th>}<th scope="col">Status</th>
                      <th scope="col" aria-label="Open transaction details" />
                    </tr></thead>
                    <tbody>{matching.slice(0, visibleCount).map((record) => {
                      const reference = transactionReference(record)
                      const date = paymentDate(record)
                      const dateCell = <td>{date ? <time className="transaction-table-date" dateTime={date.toISOString()}>
                        {dateFormat.format(date)}<span>{timeFormat.format(date)}</span>
                      </time> : dash}</td>
                      const state = displayStatus(record)
                      const details = location(record.id)
                      return <tr key={record.id} onClick={(event) => {
                        if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                        void navigate(details)
                      }}>
                        <td><Link className="transaction-table-reference" title={reference} to={details}>{reference}</Link></td>
                        {businessId && dateCell}
                        <td>{customerName(record) || recordText(record, 'customerId') || dash}</td>
                        <td>{businessId ? transactionCategory(record) || statusLabel(recordText(record, 'transactionType', 'type', 'source')) || dash
                          : recordText(record, 'businessName', 'businessId') || dash}</td>
                        <td className="transaction-table-amount">{formatTransactionAmount(paidAmount(record), record.currency) || dash}</td>
                        {showDiscount && <td className="transaction-table-amount">{discount(record) || dash}</td>}
                        {!businessId && dateCell}
                        <td>{state ? <PaymentStatus status={state} /> : dash}</td>
                        <td className="businesses-chevron"><ChevronRight size={17} aria-hidden="true" /></td>
                      </tr>
                    })}</tbody>
                  </table>
                </div>
                <div className="businesses-pagination">
                  <span role="status">Showing {Math.min(visibleCount, matching.length)} of {matching.length} transactions</span>
                  {matching.length > visibleCount && <button type="button" className="approval-cancel"
                    onClick={() => setVisibleCount((count) => count + pageSize)}>Show more transactions</button>}
                </div>
              </>}
    </div>
  </section>
}
