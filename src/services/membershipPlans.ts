import { recordText, watchRecords } from './liveRecords'
import { isRemovedBusiness } from './businessApplications'
import { watchMemberships } from './customerMemberships'
import type { LiveFeed, LiveRecord } from './liveRecords'
import { amountInRupees, transactionPaymentStatus, transactionText } from './transactions'

type PaymentStatus = 'active' | 'inactive' | 'checking' | 'unavailable'
export type BusinessPlan = {
  businessId: string; businessName: string; business: LiveRecord; plan: LiveRecord; paymentStatus: PaymentStatus; members?: number
}
export type MembershipPlanFeed = {
  plans: BusinessPlan[]; loading: boolean; errors: string[]; paymentError?: string; memberError?: string
}

const completedStatuses = new Set(['captured', 'paid', 'success', 'succeeded', 'successful', 'completed'])
const reversedStatuses = new Set(['refunded', 'fully_refunded', 'partially_refunded', 'reversed', 'chargeback'])
const subscriptionTypes = new Set(['merchant_subscription', 'basic_membership'])

function normalizePaymentStatus(value: string) {
  return value.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase().replace(/[.\s-]+/g, '_').replace(/^payment_/, '')
}

function hasCompletedPayment(transaction: LiveRecord) {
  const status = normalizePaymentStatus(transactionText(transaction, 'status'))
  const paymentStatus = normalizePaymentStatus(transactionPaymentStatus(transaction))
  if (reversedStatuses.has(status) || reversedStatuses.has(paymentStatus)) return false
  const details = transaction.details && typeof transaction.details === 'object' ? transaction.details : {}
  const fields = { ...details, ...transaction }
  const refunded = amountInRupees(fields, ['amountRefundedPaise', 'refundedAmountPaise', 'refundAmountPaise', 'amount_refunded'],
    ['refundedAmountInr', 'refundAmountInr'])
  if (refunded && refunded > 0) return false
  const refunds = fields.refunds
  if (Array.isArray(refunds) && refunds.some((refund) => refund && typeof refund === 'object' &&
    ['complete', 'completed', 'processed', 'refunded', 'success', 'successful', 'succeeded'].includes(recordText(refund, 'status').toLowerCase()))) return false
  return completedStatuses.has(paymentStatus)
}

type PlanReference = {
  planId: string
  providerPlanId: string
  planName: string
  customerId: string
  purchased?: boolean
}

type CompletedPayment = PlanReference & {
  purchaseWithoutPlan: boolean
  needsSubscription: boolean
}

function completedPayments(records: LiveRecord[], customerSubscriptions: LiveRecord[]) {
  const subscriptionsById = new Map(customerSubscriptions.flatMap((subscription) =>
    [subscription.id, recordText(subscription, 'subscriptionId')].filter(Boolean).map((id) => [id, subscription] as const)))
  const subscriptionsByProviderId = new Map(customerSubscriptions.flatMap((subscription) => {
    const providerId = recordText(subscription, 'razorpaySubscriptionId')
    return providerId ? [[providerId, subscription] as const] : []
  }))
  const paymentsByBusiness = new Map<string, CompletedPayment[]>()

  for (const record of records) {
    if (!hasCompletedPayment(record)) continue
    const businessId = transactionText(record, 'businessId')
    const reference = transactionText(record, 'subscriptionId')
    const providerReference = transactionText(record, 'razorpaySubscriptionId')
    const subscription = subscriptionsByProviderId.get(providerReference || reference) ?? subscriptionsById.get(reference)
    const subscriptionBusiness = subscription ? recordText(subscription, 'businessId') : ''
    const providerId = subscription ? recordText(subscription, 'razorpaySubscriptionId') : ''
    const paymentId = transactionText(record, 'razorpayPaymentId', 'gatewayPaymentId', 'paymentId') || record.id
    const subscriptionPaymentIds = subscription
      ? [recordText(subscription, 'razorpayPaymentId'), recordText(subscription, 'lastPaymentId')] : []
    // A subscription document can be reused when a customer changes plans.
    const linkConfirmed = subscription && subscriptionBusiness && (!businessId || businessId === subscriptionBusiness) &&
      ((providerId && providerId === (providerReference || reference)) ||
        subscriptionPaymentIds.includes(paymentId))
    const linked = linkConfirmed ? subscription : undefined

    const owner = businessId || (linked ? subscriptionBusiness : '')
    const planId = transactionText(record, 'planId') || (linked ? recordText(linked, 'planId') : '')
    const providerPlanId = transactionText(record, 'razorpayPlanId') || (linked ? recordText(linked, 'razorpayPlanId') : '')
    const planName = (transactionText(record, 'planName') || (linked ? recordText(linked, 'planName') : '')).toLowerCase()
    const hasPlan = Boolean(planId || providerPlanId || planName)
    if (!owner && !reference && !providerReference) continue
    const payment: CompletedPayment = {
      planId, providerPlanId, planName,
      customerId: transactionText(record, 'customerId') || (linked ? recordText(linked, 'customerId') : ''),
      purchaseWithoutPlan: !hasPlan && !reference && !providerReference &&
        !subscriptionTypes.has(transactionText(record, 'type', 'transactionType').toLowerCase()),
      needsSubscription: Boolean((reference || providerReference) && (!owner || !hasPlan)),
    }
    const matches = paymentsByBusiness.get(owner)
    if (matches) matches.push(payment)
    else paymentsByBusiness.set(owner, [payment])
  }
  return paymentsByBusiness
}

function matchingPlan(plans: LiveRecord[], payment: PlanReference) {
  const direct = plans.find((plan) => plan.id === payment.planId)
  if (direct) return direct

  if (payment.planId || payment.providerPlanId) {
    const matches = plans.filter((plan) =>
      (payment.planId && [recordText(plan, 'planId'), recordText(plan, 'razorpayPlanId')].includes(payment.planId)) ||
      (payment.providerPlanId && recordText(plan, 'razorpayPlanId') === payment.providerPlanId))
    return matches.length === 1 ? matches[0] : undefined
  }

  const matches = plans.filter((plan) => payment.planName && recordText(plan, 'name', 'title').toLowerCase() === payment.planName)
  return matches.length === 1 ? matches[0] : undefined
}

export function watchMembershipPlans(update: (feed: MembershipPlanFeed) => void) {
  const subscriptions = new Map<string, () => void>()
  const planFeeds = new Map<string, LiveFeed>()
  let businesses: LiveRecord[] | undefined
  let directoryError: string | undefined
  let transactions: LiveFeed | undefined
  let customerSubscriptions: LiveFeed | undefined
  let payments: ReturnType<typeof completedPayments> | undefined
  const enrollments = new Map<string, PlanReference[]>()

  function publish() {
    if (!businesses) return
    const unresolvedPayment = [...(payments?.values() ?? [])].some((records) => records.some((record) => record.needsSubscription))
    const paymentError = transactions?.error || (unresolvedPayment ? customerSubscriptions?.error : undefined)
    update({
      plans: businesses.flatMap((business) => {
        const plans = planFeeds.get(business.id)?.records ?? []
        const businessPayments = payments?.get(business.id) ?? []
        const members = new Map<string, Set<string>>()
        function addMember(plan: LiveRecord | undefined, customerId: string) {
          if (!plan || !customerId) return
          const ids = members.get(plan.id) ?? new Set<string>()
          ids.add(customerId)
          members.set(plan.id, ids)
        }
        const purchasePlans = plans.filter((plan) => plan.planType === 'purchaseMembership')
        const activePlanIds = new Set(businessPayments.map((payment) => {
          const plan = payment.purchaseWithoutPlan && purchasePlans.length === 1
            ? purchasePlans[0] : matchingPlan(plans, payment)
          addMember(plan, payment.customerId)
          return plan?.id
        }))
        for (const enrollment of enrollments.get(business.id) ?? []) {
          const plan = matchingPlan(plans, enrollment)
          addMember(plan, enrollment.customerId)
          if (plan && enrollment.purchased) activePlanIds.add(plan.id)
        }
        const paidPurchase = businessPayments.some((payment) => payment.purchaseWithoutPlan)
        const unresolvedSubscription = businessPayments.some((payment) => payment.needsSubscription) || Boolean(payments?.has(''))
        const unpaidStatus: PaymentStatus = transactions?.error || (unresolvedSubscription && customerSubscriptions?.error)
          ? 'unavailable' : !payments || (unresolvedSubscription && !customerSubscriptions) ? 'checking' : 'inactive'
        return plans.map((plan) => ({
          businessId: business.id,
          businessName: recordText(business, 'businessName', 'name'),
          business,
          plan,
          members: customerSubscriptions?.records && transactions?.records
            ? members.get(plan.id)?.size ?? (customerSubscriptions.error ? undefined : 0) : undefined,
          paymentStatus: activePlanIds.has(plan.id) || (paidPurchase && plan.planType === 'purchaseMembership') ? 'active'
            : unpaidStatus,
        }))
      }),
      loading: businesses.some(({ id }) => !planFeeds.has(id)),
      errors: [
        ...(directoryError ? [directoryError] : []),
        ...businesses.flatMap(({ id }) => {
          const error = planFeeds.get(id)?.error
          return error ? [error] : []
        }),
      ],
      paymentError,
      memberError: customerSubscriptions?.error,
    })
  }

  const stopBusinesses = watchRecords('businesses', [], (feed) => {
    directoryError = feed.error
    businesses = feed.records?.filter((record) => !isRemovedBusiness(record)) ?? []
    const ids = new Set(businesses.map(({ id }) => id))
    for (const [id, unsubscribe] of subscriptions) {
      if (ids.has(id)) continue
      unsubscribe()
      subscriptions.delete(id)
      planFeeds.delete(id)
    }
    for (const { id } of businesses) {
      if (subscriptions.has(id)) continue
      subscriptions.set(id, watchRecords(`businesses/${id}/plans`, [], (plans) => {
        planFeeds.set(id, plans)
        publish()
      }))
    }
    publish()
  })
  function refreshPayments() {
    payments = transactions?.records && completedPayments(transactions.records, customerSubscriptions?.records ?? [])
    publish()
  }

  const stopPayments = watchRecords('transactions', [], (feed) => {
    transactions = feed
    refreshPayments()
  })
  const stopCustomerSubscriptions = watchMemberships((feed) => {
    customerSubscriptions = feed
    enrollments.clear()
    for (const record of feed.records ?? []) {
      const businessId = recordText(record, 'businessId')
      const customerId = recordText(record, 'customerId')
      if (!businessId || !customerId) continue
      const group = enrollments.get(businessId) ?? []
      group.push({
        customerId,
        purchased: record.membershipSource === 'customerMemberships' &&
          (hasCompletedPayment(record) || (!record.paymentStatus && recordText(record, 'status').toLowerCase() === 'active')),
        planId: recordText(record, 'planId'),
        providerPlanId: recordText(record, 'razorpayPlanId'),
        planName: recordText(record, 'planName').toLowerCase(),
      })
      enrollments.set(businessId, group)
    }
    refreshPayments()
  })

  return () => {
    stopBusinesses()
    stopPayments()
    stopCustomerSubscriptions()
    for (const unsubscribe of subscriptions.values()) unsubscribe()
  }
}
