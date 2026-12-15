import { ArrowLeft, Download } from 'lucide-react'
import { Link, useSearchParams } from 'react-router-dom'
import type { LiveFeed, LiveRecord } from './services/liveRecords'
import { businessName, businessPayments, businessPeriod, paymentCsv, paymentTotals, reportMonths } from './services/paymentReports'
import { PaymentDateRange } from './PaymentDateRange'
import { inPaymentRange, paymentDate } from './services/transactions'

const summaryPath = '/transactions/monthly-summary'

function ReportNote({ incomplete, other }: { incomplete: boolean; other: boolean }) {
  return <>
    <p className="report-note">Successful payments after refunds, by payment date in India.
      {other && ' Overall totals include other payment types.'}</p>
    {incomplete && <p role="alert">Some totals are unavailable because a payment or refund amount is missing.</p>}
  </>
}

type Details = (record: LiveRecord) => string[]

function ExportButton({ filename, disabled, csv }: { filename: string; disabled: boolean; csv: () => string }) {
  function download() {
    const url = URL.createObjectURL(new Blob(['\uFEFF', csv()], { type: 'text/csv;charset=utf-8' }))
    const link = document.createElement('a')
    link.href = url
    link.download = filename + '.csv'
    link.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }
  return <button type="button" className="plan-export" disabled={disabled} onClick={download}>
    <Download size={16} aria-hidden="true" />Export
  </button>
}

export function MonthlySummary({ feed, details }: { feed?: LiveFeed; details: Details }) {
  const [params, setParams] = useSearchParams()
  const month = params.get('month') || reportMonths(new Date()).current
  const { businesses, missingBusiness } = businessPayments(feed?.records ?? [], month)
  return <section className="admin-section business-section payment-report">
    <Link to="/transactions" className="businesses-back-link"><ArrowLeft size={16} /> Back to transactions</Link>
    <div className="report-heading">
      <h1>Monthly Summary</h1>
      <label>Month<input type="month" value={month} onChange={(event) =>
        setParams({ month: event.target.value }, { replace: true })} /></label>
      <ExportButton filename={'monthly-summary-' + month} disabled={!!feed?.error || !businesses.length}
        csv={() => paymentCsv(businesses, details)} />
    </div>
    {feed?.error ? <p role="alert">Could not load payments. {feed.error}</p>
      : !feed?.records ? <p role="status">Loading payments…</p> : <>
        <ReportNote incomplete={businesses.some((row) => row.incomplete > 0)} other={businesses.some((row) => row.other)} />
        {missingBusiness > 0 && <p role="alert">Transactions without a business ID excluded from this summary: {missingBusiness}</p>}
        {!businesses.length ? <p className="tx-empty">No business transactions for this month.</p>
          : <div className="businesses-table-wrap">
            <table className="businesses-table monthly-payments" aria-label="Monthly payments by business">
              <thead><tr><th scope="col">Business Name</th><th scope="col">Membership Payments</th>
                <th scope="col">Pay Bills</th><th scope="col">Total Amount</th></tr></thead>
              <tbody>{businesses.map((row) => <tr key={row.id}>
                <td><Link className="businesses-row-link" to={{
                  pathname: '/transactions/business/' + encodeURIComponent(row.id),
                  search: new URLSearchParams({ month }).toString(),
                }}>{row.name}</Link></td>
                <td>{row.memberships}</td><td>{row.bills}</td><td><strong>{row.total}</strong></td>
              </tr>)}</tbody>
            </table>
          </div>}
      </>}
  </section>
}

export function BusinessPaymentsHeader({ id, rows, onApply, exportRows, tab, details }: {
  exportRows: LiveRecord[]; tab: string; details: Details
  id: string; rows: LiveRecord[]; onApply: (start: string, end: string) => void
}) {
  const [params] = useSearchParams()
  const { from, to } = businessPeriod(params)
  const month = params.get('month')
  const filtered = rows.filter((row) => inPaymentRange(paymentDate(row), from, to))
  const totals = paymentTotals(filtered)
  const invalid = from && to && from > to
  return <>
    <Link to={{ pathname: summaryPath, search: month ? new URLSearchParams({ month }).toString() : '' }}
      className="businesses-back-link"><ArrowLeft size={16} /> Back to monthly summary</Link>
    <div className="report-heading">
      <h1>{businessName(rows, id)}</h1>
      <PaymentDateRange from={from} to={to} onApply={onApply} />
      <ExportButton filename={[id, tab, from || 'all-time', to].filter(Boolean).join('-')}
        disabled={!!invalid || !exportRows.length}
        csv={() => paymentCsv([{ id, name: businessName(rows, id), rows: exportRows }], details)} />
    </div>
    {!invalid && <>
      <dl className="payment-totals">
        <div><dt>Total Membership Payments</dt><dd>{totals.memberships}</dd></div>
        <div><dt>Total Pay Bills</dt><dd>{totals.bills}</dd></div>
        <div><dt>Overall Cumulative Payments</dt><dd>{totals.total}</dd></div>
      </dl>
      <ReportNote incomplete={totals.incomplete > 0} other={totals.other} />
    </>}
  </>
}
