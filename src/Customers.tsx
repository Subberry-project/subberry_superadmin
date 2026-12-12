import { useEffect, useState } from 'react'
import { ArrowLeft, ArrowRight, UserRound } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { customerProfileFields, watchCustomerProfile } from './services/customerProfiles'
import type { CustomerProfileResult } from './services/customerProfiles'
import { watchCustomers } from './services/liveRecords'
import type { LiveFeed } from './services/liveRecords'

const customerDateFormat = new Intl.DateTimeFormat('en-IN', { dateStyle: 'medium', timeZone: 'Asia/Kolkata' })

function CustomerInitials({ name }: { name: string }) {
  const words = name.trim().split(/\s+/).filter(Boolean)
  const first = Array.from(words[0] ?? '')[0] ?? ''
  const last = words.length > 1 ? Array.from(words.at(-1) ?? '')[0] : ''
  return <span className="customer-initials" aria-hidden="true">
    {first ? `${first}${last ?? ''}`.toLocaleUpperCase() : <UserRound size={16} />}
  </span>
}

function CustomerDirectory() {
  const [feed, setFeed] = useState<LiveFeed>()
  useEffect(() => watchCustomers(setFeed), [])

  const customers = (feed?.records ?? []).map((customer) => ({ id: customer.id, ...customerProfileFields(customer) }))
    .sort((a, b) => (b.registered?.getTime() ?? -Infinity) - (a.registered?.getTime() ?? -Infinity) ||
      a.name.localeCompare(b.name))

  return <section className="admin-section customers-page">
    {!feed ? <p role="status">Loading customers…</p>
      : feed.error ? <p role="alert">Could not load customer records. {feed.error}</p>
        : !customers.length ? <p>No customer profiles found.</p>
          : <ul className="customer-directory" aria-label="Customer directory">
            {customers.map(({ id, name, registered }) => <li key={id}>
              <Link className="customer-row" to={`/customers/${encodeURIComponent(id)}`}>
                <CustomerInitials name={name} />
                <span className="customer-row-name">{name || 'Unnamed customer'}</span>
                <span className="customer-row-date" aria-label={registered ? undefined : 'Registration date unavailable'}>
                  {registered ? <time dateTime={registered.toISOString()}>{customerDateFormat.format(registered)}</time> : '—'}
                </span>
                <ArrowRight className="customer-row-arrow" size={17} aria-hidden="true" />
              </Link>
            </li>)}
          </ul>}
  </section>
}

function CustomerDetails({ customerId }: { customerId: string }) {
  const [result, setResult] = useState<CustomerProfileResult>()
  const validId = !customerId.includes('/')

  useEffect(() => {
    if (validId) return watchCustomerProfile(customerId, setResult)
  }, [customerId, validId])

  const customer = result?.customer
  const name = customer?.name ?? ''
  const registered = customer?.registered
  const missingValue = result?.checkingDetails ? 'Checking saved details…' : result?.detailsError ? 'Could not check' : 'Not recorded'
  const fields = customer ? [
    ['Full name', name],
    ['Customer ID', customerId],
    ['Email address', customer.email],
    ['Phone number', customer.phone],
    ['Registered date', registered ? customerDateFormat.format(registered) : ''],
  ] : []

  return <section className="admin-section customers-page">
    <Link className="customer-back-link" to="/customers"><ArrowLeft size={16} aria-hidden="true" /> Back to customers</Link>
    <div className="customer-detail-heading">
      {customer && <CustomerInitials name={name} />}
      <h1>{customer ? name || 'Unnamed customer' : 'Customer details'}</h1>
    </div>
    {!validId ? <p>Customer profile not found.</p>
      : !result ? <p role="status">Loading customer profile…</p>
        : result.error ? <p role="alert">Could not load this customer profile. {result.error}</p>
          : !customer ? <p>Customer profile not found.</p>
            : <dl className="customer-profile-fields">
              {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value || missingValue}</dd></div>)}
            </dl>}
  </section>
}

export function Customers() {
  const { customerId } = useParams()
  return customerId ? <CustomerDetails key={customerId} customerId={customerId} /> : <CustomerDirectory />
}
