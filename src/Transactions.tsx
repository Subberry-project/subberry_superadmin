import { useEffect, useState } from 'react'
import { ArrowLeft, ChevronRight, Search } from 'lucide-react'
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { watchCustomerProfile } from './services/customerProfiles'
import { dateOf, recordText, watchRecords } from './services/liveRecords'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import { amountInRupees, formatTransactionAmount, transactionAmount, transactionDate, transactionDetailsLocation, transactionPaymentStatus, transactionText } from './services/transactions'
import './Businesses.css'
import './Transactions.css'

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

function transactionFields(record: LiveRecord): LiveRecord {
  const { details } = record
  return details && typeof details === 'object' && !Array.isArray(details) ? { ...details, ...record } : record
}

function customerName(record: LiveRecord) {
  return transactionText(record, 'customerName', 'customerDisplayName', 'displayName')
}

function watchTransactionHistory(update: (feed: LiveFeed) => void) {
  const customerNames = new Map<string, string>()
  const customerWatches = new Map<string, () => void>()
  let feed: LiveFeed

  function publish() {
    update({
      ...feed,
      records: feed.records?.map((record) => {
        const name = customerNames.get(transactionText(record, 'customerId'))
        return name && !customerName(record) ? { ...record, customerName: name } : record
      }),
    })
  }

  const stopTransactions = watchRecords('transactions', [], (next) => {
    feed = next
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
    for (const unsubscribe of customerWatches.values()) unsubscribe()
  }
}

function PaymentStatus({ status }: { status: string }) {
  if (!status) return null
  const failed = /^(?:payment[ _-]+)?(?:failed|rejected|declined)$/i.test(status)
  return <span className={`approval-status ${failed ? 'business-status-rejected' : 'transaction-status'}`}>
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
  const status = transactionPaymentStatus(record)
  const transactionStatus = recordText(record, 'status')
  const date = transactionDate(record)
  const customer = customerName(record)
  const business = recordText(record, 'businessName')
  const customerId = transactionText(record, 'customerId')
  const businessId = recordText(record, 'businessId')
  const currency = recordText(record, 'currency')
  const finalAmount = formatTransactionAmount(transactionAmount(record), currency)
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
          ['Discount', money(['discountPaise', 'discountAmountPaise'], ['discountAmountInr'])],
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
  const [search, setSearch] = useState('')
  const [visibleCount, setVisibleCount] = useState(pageSize)
  const { transactionId: pathId } = useParams()
  const [params] = useSearchParams()
  const navigate = useNavigate()
  const transactionId = params.get('transactionId') || pathId
  useEffect(() => watchTransactionHistory(setFeed), [])

  if (transactionId) {
    const record = feed?.records?.find((item) => item.id === transactionId)
    return <section className="admin-section business-section transaction-detail-page">
      <Link to="/transactions" className="businesses-back-link"><ArrowLeft size={16} aria-hidden="true" /> Back to transactions</Link>
      {record ? <TransactionDetails record={transactionFields(record)} /> : <div className="business-detail-header">
        <div>
          <h1>Transaction details</h1>
          {feed?.error ? <p role="alert">Could not load this transaction. {feed.error}</p>
            : !feed ? <p role="status">Loading transaction details…</p> : <p>Transaction not found.</p>}
        </div>
      </div>}
    </section>
  }

  const term = search.trim().toLowerCase()
  const matching = (feed?.records ?? []).map(transactionFields).filter((record) => !term || [
    record.id, recordText(record, 'transactionId'), recordText(record, 'receiptId', 'receiptNumber'),
    customerName(record), transactionText(record, 'customerId'),
    recordText(record, 'businessName'), recordText(record, 'businessId'),
    recordText(record, 'razorpayPaymentId', 'gatewayPaymentId', 'paymentId'),
    recordText(record, 'razorpayOrderId', 'gatewayOrderId', 'orderId'),
  ].some((value) => value.toLowerCase().includes(term))).sort((a, b) =>
    (transactionDate(b)?.getTime() ?? -Infinity) - (transactionDate(a)?.getTime() ?? -Infinity) || a.id.localeCompare(b.id))

  return <section className="admin-section business-section businesses-directory">
    <h1>Transactions</h1>
    <div className="businesses-controls">
      <label className="businesses-search">
        <span>Find a transaction</span>
        <span className="businesses-search-input"><Search size={16} aria-hidden="true" />
          <input type="search" value={search} placeholder="Transaction ID, customer, or business"
            onChange={(event) => { setSearch(event.target.value); setVisibleCount(pageSize) }} />
        </span>
      </label>
    </div>
    {feed?.error ? <p role="alert">Could not load transaction history. {feed.error}</p>
      : !feed ? <p role="status">Loading transaction history…</p>
        : matching.length === 0 ? <p>{feed.records?.length ? 'No transactions match your search.' : 'No transactions recorded.'}</p>
          : <>
            <div className="businesses-table-wrap">
              <table className="businesses-table transactions-table" aria-label="Transaction history">
                <thead><tr>
                  <th scope="col">Transaction</th><th scope="col">Date</th><th scope="col">Customer</th>
                  <th scope="col">Business</th><th scope="col" className="transaction-table-amount">Amount</th>
                  <th scope="col">Payment status</th><th scope="col" aria-label="Open transaction details" />
                </tr></thead>
                <tbody>{matching.slice(0, visibleCount).map((record) => {
                  const reference = transactionReference(record)
                  const date = transactionDate(record)
                  const status = transactionPaymentStatus(record)
                  const details = transactionDetailsLocation(record.id)
                  return <tr key={record.id} onClick={(event) => {
                    if (event.defaultPrevented || event.button !== 0 || event.ctrlKey || event.metaKey || event.shiftKey || event.altKey) return
                    void navigate(details)
                  }}>
                    <td><Link className="transaction-table-reference" title={reference} to={details}>
                      {reference}
                    </Link></td>
                    <td>{date ? <time className="transaction-table-date" dateTime={date.toISOString()}>
                      {dateFormat.format(date)}<span>{timeFormat.format(date)}</span>
                    </time> : '—'}</td>
                    <td>{customerName(record) || '—'}</td>
                    <td>{recordText(record, 'businessName') || '—'}</td>
                    <td className="transaction-table-amount">{formatTransactionAmount(transactionAmount(record), record.currency) || '—'}</td>
                    <td>{status ? <PaymentStatus status={status} /> : '—'}</td>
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
  </section>
}
