import { doc, getDoc, limit, orderBy } from 'firebase/firestore'
import { db } from './firebase'
import { customersCollection, dateOf, recordText, registrationDate, supportCollections, watchCustomers, watchRecords } from './liveRecords'
import type { LiveFeed, LiveRecord } from './liveRecords'
import { formatTransactionAmount, transactionAmount, transactionDate, transactionPaymentStatus } from './transactions'

type ActivityKind = 'business' | 'customer' | 'plan' | 'support' | 'admin'
type ActivitySection = 'business' | 'customer'
type ActivitySource = 'audit' | 'transaction' | 'registration'
type ActivityField = { label: string; value: string }

export type ActivityEntry = {
  id: string
  kind: ActivityKind
  section?: ActivitySection
  action: string
  fields: ActivityField[]
  date?: Date
}

export type ActivityFeed = { entries: ActivityEntry[]; loading: boolean; errors: string[] }

const recentLimit = 50
const actionLabels = new Map([
  ['business_registration_approved', 'Business approved and published'],
  ['business_registration_rejected', 'Business registration rejected'],
  ['business_registration_suspended', 'Business suspended'],
  ['business_verification_updated', 'Business verification updated'],
  ['customer_registered', 'Customer registered'],
])
const customerRegistrationActions = new Set(['customer_registered', 'customer_registration_completed', 'customer_created'])

function labelFor(value: string) {
  const label = value.replace(/([a-z0-9])([A-Z])/g, '$1 $2').replace(/[_-]+/g, ' ')
  return label.charAt(0).toUpperCase() + label.slice(1)
}

function hasPlanActivity(field: (...keys: string[]) => string, context: string) {
  return /membership|subscription|\bplans?\b/.test(context.replaceAll('_', ' ')) ||
    Boolean(field('planId', 'planName', 'subscriptionId', 'razorpayPlanId', 'razorpaySubscriptionId'))
}

function activitySource(record: LiveRecord, source: ActivitySource) {
  const details = record.details && typeof record.details === 'object' ? record.details : {}
  const field = (...keys: string[]) => recordText(record, ...keys) || recordText(details, ...keys)
  const rawAction = field('action', 'eventType', 'event')
  const actionKey = rawAction.replace(/([a-z0-9])([A-Z])/g, '$1_$2').replace(/[\s-]+/g, '_').toLowerCase()
  const category = field('category', 'entityType', 'targetType', 'transactionType', 'type').toLowerCase()
  const context = `${actionKey} ${category}`
  const businessId = field('businessId')
  const customerId = field('customerId')
  const businessContext = /business|bank/.test(context)
  const customerContext = /customer/.test(context)
  const support = source === 'audit' && /support|ticket|query/.test(context)
  const kind: ActivityKind = support ? 'support'
    : hasPlanActivity(field, context) ? 'plan'
      : source === 'transaction' || source === 'registration' ? 'customer'
        : businessContext ? 'business'
          : customerContext || customerId ? 'customer'
            : businessId ? 'business' : 'admin'
  let section: ActivitySection | undefined
  if (kind === 'business' || ((kind === 'plan' || support) && source === 'audit' &&
      !customerContext && !customerId && (businessContext || (support && businessId)))) {
    section = 'business'
  } else if (kind === 'customer' || kind === 'plan' || (support && (customerContext || customerId))) {
    section = 'customer'
  }
  const target = field('targetId', 'targetUid', 'entityId')
  const date = source === 'transaction'
    ? dateOf(record.paidAt) ?? dateOf(record.capturedAt) ?? transactionDate(record)
    : dateOf(record.createdAt ?? details.createdAt) ?? dateOf(record.timestamp ?? details.timestamp)
  const status = field('status', 'decision', 'verificationStatus', 'subscriptionStatus')
  const paymentStatus = source === 'transaction' ? transactionPaymentStatus(record) : field('paymentStatus')
  const published = record.published ?? details.published
  const reviewedDocuments = record.reviewedDocuments ?? details.reviewedDocuments
  const fields = [
    { label: 'Status', value: status !== paymentStatus ? labelFor(status) : '' },
    { label: 'Payment status', value: labelFor(paymentStatus) },
    { label: 'Verification status', value: labelFor(field('paymentVerificationStatus')) },
    { label: 'Published', value: typeof published === 'boolean' ? (published ? 'Yes' : 'No') : '' },
    { label: 'Reviewed documents', value: Array.isArray(reviewedDocuments)
      ? reviewedDocuments.filter((document): document is string => typeof document === 'string').map(labelFor).filter(Boolean).join(', ') : '' },
    { label: 'Amount', value: formatTransactionAmount(transactionAmount({ ...details, ...record }), field('currency')) },
    { label: 'Payment method', value: labelFor(field('paymentMethod')) },
    { label: 'Billing period', value: labelFor(field('billingPeriod')) },
    { label: 'Performed by', value: field('actorName', 'reviewedByName', 'adminName') },
    { label: 'Reason', value: field('reason', 'remarks', 'paymentFailureReason', 'failureReason') },
  ].filter(({ value }) => value)
  const entry: Omit<ActivityEntry, 'fields'> = {
    id: `${source}:${record.id}`,
    kind,
    section,
    action: source === 'transaction' ? (kind === 'plan' ? 'Membership plan payment' : 'Customer transaction')
      : actionLabels.get(actionKey) ?? (labelFor(actionKey) || 'Admin activity'),
    date,
  }
  return {
    entry,
    fields,
    businessId: businessId || (kind === 'business' ? target : ''),
    customerId: customerId || (source === 'audit' && (kind === 'customer' || customerContext) ? target : ''),
    isCustomerRegistration: customerRegistrationActions.has(actionKey),
    planId: field('planId'),
    ticketId: field('ticketId', 'queryId') || (kind === 'support' ? target : ''),
    businessName: field('businessName'),
    customerName: field('customerName', 'customerDisplayName'),
    planName: field('planName'),
    ticketTitle: field('ticketTitle', 'subject', 'queryTitle'),
    relatedName: field('relatedName', 'targetName'),
    supportCollection: section === 'business' ? supportCollections.business : supportCollections.customer,
  }
}

type ActivityRow = ReturnType<typeof activitySource>

function activityEntry(row: ActivityRow, names = row): ActivityEntry {
  const fields = [
    { label: 'Business', value: names.businessName },
    { label: 'Customer', value: names.customerName },
    { label: 'Plan', value: names.planName },
    { label: 'Query', value: names.ticketTitle },
  ].filter(({ value }) => value)
  if (row.relatedName && !fields.some(({ value }) => value === row.relatedName)) {
    fields.push({ label: 'Related to', value: row.relatedName })
  }
  return { ...row.entry, fields: [...fields, ...row.fields] }
}

function newestFirst(a: ActivityRow, b: ActivityRow) {
  return (b.entry.date?.getTime() ?? -Infinity) - (a.entry.date?.getTime() ?? -Infinity)
}

export function watchActivityLogs(onFeed: (feed: ActivityFeed) => void) {
  const names = new Map<string, Promise<string>>()
  let audit: LiveFeed | undefined
  let payments: LiveFeed | undefined
  let customers: LiveFeed | undefined
  let revision = 0

  function lookupName(collectionPath: string | undefined, id: string, keys: string[]) {
    if (!collectionPath || !id || id.includes('/')) return Promise.resolve('')
    const path = `${collectionPath}/${id}`
    const cached = names.get(path)
    if (cached) return cached
    const request = Promise.resolve().then(() => getDoc(doc(db, collectionPath, id))).then((snapshot) => {
      const data = snapshot.data()
      return data ? recordText(data, ...keys) ||
        [recordText(data, 'firstName'), recordText(data, 'lastName')].filter(Boolean).join(' ') : ''
    }).catch(() => {
      names.delete(path)
      return ''
    })
    names.set(path, request)
    return request
  }

  function publish() {
    const current = ++revision
    const auditRows = (audit?.records ?? []).map((record) => activitySource(record, 'audit'))
    const registeredIds = new Set(auditRows.filter((row) => row.isCustomerRegistration).map((row) => row.customerId))
    const registrationRows = (customers?.records ?? []).flatMap((customer) => {
      const createdAt = registrationDate(customer)
      if (!createdAt || registeredIds.has(customer.id)) return []
      return [activitySource({
        id: customer.id, customerId: customer.id, action: 'customer_registered', createdAt,
        customerName: recordText(customer, 'fullName', 'displayName', 'name'),
      }, 'registration')]
    }).sort(newestFirst).slice(0, recentLimit)
    const paymentRows = (payments?.records ?? []).flatMap((record) => {
      const row = activitySource(record, 'transaction')
      return row.customerId || row.customerName || row.entry.kind === 'plan' ? [row] : []
    }).sort(newestFirst)
      .slice(0, recentLimit)
    const rows = [...auditRows, ...registrationRows, ...paymentRows]
    const loading = !audit || !payments || !customers
    const errors = [audit?.error, payments?.error, customers?.error].filter((error): error is string => Boolean(error))
    onFeed({ entries: rows.map((row) => activityEntry(row)), loading, errors })

    void Promise.all(rows.map(async (row) => {
      const [ticketTitle, businessName, customerName, planName] = await Promise.all([
        row.ticketTitle || lookupName(row.supportCollection, row.ticketId, ['subject', 'title']),
        row.businessName || lookupName('businesses', row.businessId, ['businessName', 'name']),
        row.customerName || lookupName(customersCollection, row.customerId, ['fullName', 'displayName', 'name']),
        row.planName || lookupName(row.businessId && !row.businessId.includes('/') ? `businesses/${row.businessId}/plans` : undefined,
          row.planId, ['name', 'title']),
      ])
      return activityEntry(row, { ...row, ticketTitle, businessName, customerName, planName })
    })).then((entries) => {
      if (revision === current) onFeed({ entries, loading, errors })
    })
  }

  const stopAudit = watchRecords('adminAuditLogs', [orderBy('createdAt', 'desc'), limit(recentLimit)], (feed) => {
    audit = feed
    publish()
  })
  const stopPayments = watchRecords('transactions', [], (feed) => {
    payments = feed
    publish()
  })
  const stopCustomers = watchCustomers((feed) => {
    customers = feed
    publish()
  })

  return () => {
    revision++
    stopAudit()
    stopPayments()
    stopCustomers()
  }
}
