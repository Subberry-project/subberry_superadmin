import { doc, onSnapshot, or, where } from 'firebase/firestore'
import { db } from './firebase'
import { firebaseError } from './businessApplications'
import { watchMemberships } from './customerMemberships'
import { dateOf, recordText, watchRecords } from './liveRecords'
import type { LiveFeed, LiveRecord } from './liveRecords'
import { amountInRupees, formatTransactionAmount, transactionAmount, transactionDate, transactionFields, transactionPaymentStatus, transactionText } from './transactions'

export function watchCustomerRecords(path: 'memberships' | 'transactions', customerId: string | undefined, update: (feed: LiveFeed) => void) {
  if (path === 'memberships') {
    const filter = customerId ? or(where('customerId', '==', customerId), where('details.customerId', '==', customerId),
      where('customerUid', '==', customerId)) : []
    return watchMemberships((feed) => update({
      ...feed, records: feed.records?.filter((row) => row.customerId && (!customerId || row.customerId === customerId)),
    }), filter)
  }
  const filters = customerId ? or(where('customerId', '==', customerId), where('details.customerId', '==', customerId)) : []
  return watchRecords(path, filters, (feed) => {
    if (!feed.records) return update(feed)
    const records = feed.records.flatMap((record) => {
      const owner = transactionText(record, 'customerId')
      if (!owner || (customerId && owner !== customerId)) return []
      const details = record.details && typeof record.details === 'object' ? record.details : {}
      return [{ ...details, ...record, customerId: owner }]
    })
    update({ records })
  })
}

const checkoutSource = 'subberry_membership_checkout'

export function watchMembershipReceipts(update: (feed: LiveFeed) => void) {
  return watchRecords('transactions', [where('source', '==', checkoutSource)], update)
}

export function membershipReceipts(memberships: LiveRecord[], transactions: LiveRecord[]) {
  const byId = new Map(memberships.filter((m) => m.membershipSource !== 'subscriptions').map((row) => [row.id, row]))
  const receipts = new Map<string, LiveRecord[]>()
  for (const transaction of transactions) {
    if (transaction.source !== checkoutSource || typeof transaction.membershipId !== 'string') continue
    const member = byId.get(transaction.membershipId)
    if (!member) continue
    const row = transactionFields(transaction)
    if ((row.customerId && member.customerId && row.customerId !== member.customerId) ||
        (row.businessId && member.businessId && row.businessId !== member.businessId) || !completedPurchase(row)) continue
    const matches = receipts.get(member.id) ?? []
    matches.push(row)
    receipts.set(member.id, matches)
  }
  return receipts
}

export function customerCounts(records?: LiveRecord[]) {
  if (!records) return
  const counts = new Map<string, number>()
  for (const record of records) counts.set(record.customerId, (counts.get(record.customerId) ?? 0) + 1)
  return counts
}

export function joined(record: LiveRecord) {
  return dateOf(record.subscriptionDate) ?? dateOf(record.joinedAt) ?? dateOf(record.joiningDate) ?? dateOf(record.startDate) ??
    dateOf(record.startedAt) ?? dateOf(record.activatedAt) ?? dateOf(record.createdAt)
}

function membershipTier(record: LiveRecord, plan?: LiveRecord) {
  const tier = record.currentTier ?? record.tier
  const tierName = tier && typeof tier === 'object' ? recordText(tier, 'name', 'title', 'level') : recordText(record, 'currentTier', 'tier')
  const saved = (tierName || recordText(record, 'currentTierName', 'tierName', 'currentLevel', 'level')).toLowerCase()
  if (saved === 'gold' || saved === 'platinum') return 'Gold'

  const snapshot = record.plan ?? record.planSnapshot
  const config = plan?.tierVisits || plan?.tierPurchases ? plan : snapshot
  const steps = config?.tierVisits ?? config?.tierPurchases
  const progress = config?.tierVisits ? record.completedVisits : record.completedPurchases ?? record.verifiedPurchaseCount
  // Each configured step is additional progress from the preceding tier.
  const silver = steps?.silver
  const gold = steps?.gold
  if (Number.isSafeInteger(progress) && Number.isSafeInteger(silver) && silver > 0 && progress >= silver) {
    return Number.isSafeInteger(gold) && gold > 0 && progress >= silver + gold ? 'Gold' : 'Silver'
  }
  return saved === 'silver' ? 'Silver' : 'Bronze'
}

export function membershipDetails(record: LiveRecord, plan?: LiveRecord) {
  const tier = record.currentTier ?? record.tier
  const discount = recordText(record, 'currentDiscountPercent', 'currentDiscount', 'discountPercent', 'discountPercentage') ||
    (tier && typeof tier === 'object' ? recordText(tier, 'discountPercent') : '') ||
    (plan ? recordText(plan, 'discountPercent') : '')
  return {
    name: recordText(record, 'planName', 'planTitle') || (plan ? recordText(plan, 'name', 'title') : ''),
    tier: membershipTier(record, plan),
    discount: discount ? /^\d+(\.\d+)?$/.test(discount) ? discount + '%' : discount : recordText(record, 'discount'),
    joined: joined(record),
    expiry: dateOf(record.expiresAt) ?? dateOf(record.expiryDate) ?? dateOf(record.expiryAt) ??
      dateOf(record.endDate) ?? dateOf(record.endsAt) ?? dateOf(record.currentPeriodEnd),
    status: recordText(record, 'membershipStatus', 'status', 'subscriptionStatus') ||
      (typeof record.isActive === 'boolean' ? record.isActive ? 'Active' : 'Inactive' : ''),
  }
}

function paymentState(value: string) {
  return value.toLowerCase().replace(/[^a-z]/g, '').replace(/^payment/, '')
}

export function completedPurchase(record: LiveRecord) {
  const status = paymentState(transactionPaymentStatus(record))
  const overall = paymentState(recordText(record, 'status'))
  if ([overall, status].some((value) => /^(refunded|fullyrefunded|reversed|chargeback|voided)$/.test(value))) return false
  const refund = refundedAmount(record)
  const amount = paidAmount(record)
  if (refund !== undefined && refund > 0 && amount !== undefined && refund >= amount) return false
  return /^(captured|paid|success|successful|succeeded|completed|partiallyrefunded)$/.test(status)
}

export function refundedAmount(record: LiveRecord) {
  const total = amountInRupees(record, ['amountRefundedPaise', 'refundedAmountPaise', 'refundAmountPaise', 'amount_refunded'],
    ['refundedAmountInr', 'refundAmountInr'])
  if (total || !Array.isArray(record.refunds)) return total
  let sum: number | undefined
  for (const refund of record.refunds) {
    if (!refund || !/^(complete|completed|processed|refunded|success|successful|succeeded)$/i.test(refund.status)) continue
    const amount = amountInRupees(refund, ['amountPaise'], ['amountInr', 'amount'])
    if (amount === undefined) return NaN
    sum = (sum ?? 0) + amount
  }
  return sum
}

export function paidAmount(record: LiveRecord) {
  return amountInRupees(record, ['paidAmountPaise', 'amountPaidPaise'], ['paidAmountInr', 'amountPaidInr']) ?? transactionAmount(record)
}

export function totalSpent(purchases: LiveRecord[]) {
  const totals = new Map<string, number>()
  for (const record of purchases) {
    const currency = recordText(record, 'currency').toUpperCase() || 'INR'
    const amount = paidAmount(record)
    const refund = refundedAmount(record)
    const partial = [transactionPaymentStatus(record), recordText(record, 'status')].some((value) => paymentState(value) === 'partiallyrefunded')
    if (amount === undefined || Number.isNaN(refund) || (partial && refund === undefined)) return ''
    const net = Math.max(0, Math.round(amount * 100) - Math.round((refund ?? 0) * 100))
    totals.set(currency, (totals.get(currency) ?? 0) + net)
  }
  return [...totals].map(([currency, value]) => formatTransactionAmount(value / 100, currency)).join(' / ') ||
    formatTransactionAmount(0, undefined)
}

export function purchaseDetails(record: LiveRecord) {
  const items = record.purchaseItems ?? record.productNames ?? record.items
  const names = Array.isArray(items) ? items.map((item) => {
    if (typeof item === 'string') return item.trim()
    if (!item || typeof item !== 'object') return ''
    const name = recordText(item, 'name', 'productName', 'itemName', 'title')
    const quantity = recordText(item, 'quantity', 'qty')
    return name && quantity ? name + ' × ' + quantity : name
  }).filter(Boolean).join(', ') : ''
  const money = (value?: number) => formatTransactionAmount(value, record.currency)
  const paid = paidAmount(record)
  const recordedPaid = amountInRupees(record, ['paidAmountPaise', 'amountPaidPaise'], ['paidAmountInr', 'amountPaidInr'])
  const refunded = /^(refunded|fullyrefunded|reversed|chargeback)$/.test(paymentState(transactionPaymentStatus(record)))
  return {
    description: names || recordText(record, 'purchaseDetails', 'description', 'planName', 'receiptNumber', 'transactionType', 'type', 'transactionId'),
    date: transactionDate(record),
    bill: money(amountInRupees(record, ['billAmountPaise', 'originalAmountPaise'], ['billAmountInr', 'originalAmountInr'])),
    discount: money(amountInRupees(record, ['discountPaise', 'discountAmountPaise'], ['discountAmountInr', 'discountInr'])),
    paid: money(recordedPaid ?? (completedPurchase(record) || refunded || (refundedAmount(record) ?? 0) > 0 ? paid : undefined)),
    status: transactionPaymentStatus(record),
  }
}

export function watchCustomerReferences(memberships: LiveRecord[], purchases: LiveRecord[], update: (docs: Map<string, LiveRecord>, errors: string[]) => void) {
  const paths = new Set<string>()
  for (const row of [...memberships, ...purchases]) {
    const id = recordText(row, 'businessId')
    if (id && !id.includes('/') && !recordText(row, 'businessName')) paths.add('businesses/' + id)
  }
  for (const row of memberships) {
    const id = recordText(row, 'businessId')
    const plan = recordText(row, 'planId')
    if (id && plan && !id.includes('/') && !plan.includes('/')) paths.add('businesses/' + id + '/plans/' + plan)
  }
  const records = new Map<string, LiveRecord>()
  const errors = new Map<string, string>()
  const publish = () => update(new Map(records), [...new Set(errors.values())])
  const stops = [...paths].map((path) => onSnapshot(doc(db, path), { includeMetadataChanges: true }, (snapshot) => {
    if (snapshot.metadata.fromCache || snapshot.metadata.hasPendingWrites) return
    if (snapshot.exists()) records.set(path, { ...snapshot.data(), id: snapshot.id })
    else records.delete(path)
    publish()
  }, (error) => {
    records.delete(path)
    errors.set(path, firebaseError(error))
    publish()
  }))
  publish()
  return () => stops.forEach((stop) => stop())
}
