import { completedPurchase, joined, paidAmount, refundedAmount } from './customerActivity'
import { dateOf } from './liveRecords'
import type { LiveRecord } from './liveRecords'
import { transactionDate, transactionFields } from './transactions'

export const rewardLevels = 12
const discountLimit = 20

// Plan settings come from the owner's live document, never a customer's saved snapshot.
export function planRewards(plan: LiveRecord) {
  const weight = plan.rewardTerms?.totalValueWeight
  const allocation = Number.isFinite(weight) && weight >= 0 && weight <= 100 ? weight : undefined
  const cap = plan.maximumDiscountPercent
  const maximum = Number.isFinite(cap) && cap >= 0 ? Math.min(discountLimit, cap) : undefined
  function portion(name: string, unit: string, share?: number) {
    const limit = maximum !== undefined && share !== undefined ? maximum * share / 100 : undefined
    return { name, unit, allocation: share, maximum: limit, increment: limit === undefined ? undefined : limit / rewardLevels }
  }
  return {
    maximum,
    spend: portion('Spend Rewards', 'checkpoint', allocation),
    loyalty: portion('Loyalty Streak', 'level', allocation === undefined ? undefined : 100 - allocation),
  }
}
const indiaOffset = 330 * 60_000

// Calendar months in India, independent of the administrator's browser zone.
function month(time: number) {
  const local = new Date(time + indiaOffset)
  return local.getUTCFullYear() * 12 + local.getUTCMonth()
}

export function nextRewardMonth(time: number) {
  const local = new Date(time + indiaOffset)
  return Date.UTC(local.getUTCFullYear(), local.getUTCMonth() + 1, 1) - indiaOffset
}

export function rewardActivity(transactions: LiveRecord[]) {
  const byMembership = new Map<string, LiveRecord[]>()
  for (const transaction of transactions) {
    const row = transactionFields(transaction)
    const membership = row.membershipId || row.customerMembershipId
    const id = membership || row.subscriptionId
    if (!id || row.source === 'subberry_membership_checkout' ||
      ['merchant_subscription', 'basic_membership'].includes(row.type ?? row.transactionType) ||
      !completedPurchase(row)) continue
    const key = JSON.stringify([membership ? 'customerMemberships' : 'subscriptions', id])
    const rows = byMembership.get(key) ?? []
    rows.push(row)
    byMembership.set(key, rows)
  }
  return byMembership
}

export function memberActivity(activity: Map<string, LiveRecord[]>, member: LiveRecord) {
  const rows = activity.get(JSON.stringify([member.membershipSource, member.id])) ?? []
  if (member.membershipSource !== 'customerMemberships' || !member.subscriptionId) return rows
  return rows.concat(activity.get(JSON.stringify(['subscriptions', member.subscriptionId])) ?? [])
}

const percent = (value: number) => Math.round(value * 100) / 100
const level = (value: number) => Math.max(0, Math.min(rewardLevels, Math.floor(value)))

export function rewardRules(plan: LiveRecord, member?: LiveRecord) {
  const snapshot = member?.plan
  const terms = plan.rewardTerms ?? snapshot?.rewardTerms
  const target = terms?.annualSpendingTargetPaise
  const weight = terms?.totalValueWeight
  const maximum = Math.min(discountLimit, plan.maximumDiscountPercent ?? snapshot?.maximumDiscount ?? discountLimit)
  const minimum = plan.minimumBillPaise ?? snapshot?.minimumBillPaise ?? 0
  const required = terms?.monthlyPurchaseRequirement ?? plan.monthlyPurchaseRequirement ??
    plan.qualifyingPurchasesPerIncrease ?? snapshot?.qualifyingPurchases ?? 1
  return { target, weight, maximum, minimum, required }
}

export function membershipRewards(plan: LiveRecord, member: LiveRecord, activity: LiveRecord[], now: number) {
  const { target, weight, maximum, minimum, required } = rewardRules(plan, member)
  const start = joined(member)?.getTime()
  const expiry = dateOf(member.expiryDate ?? member.expiresAt)?.getTime()
  const end = Math.min(now, expiry === undefined ? now : expiry - 1)
  const purchases = activity.flatMap((row) => {
    if ((row.customerId && row.customerId !== member.customerId) ||
        (row.businessId && row.businessId !== member.businessId)) return []
    const time = transactionDate(row)?.getTime()
    const paid = paidAmount(row)
    if (time == null || time > end || (start != null && time < start) || paid == null) return []
    const amount = Math.round((paid - (refundedAmount(row) ?? 0)) * 100)
    if (!(amount > 0) || (row.billAmountPaise ?? amount) < minimum) return []
    return [{ time, amount }]
  }).sort((a, b) => a.time - b.time)

  const savings = member.totalSavingsPaise
  const visits = Math.max(member.completedVisits ?? 0, purchases.length)
  const savedSpend = member.totalSpendingPaise
  const savedLevel = member.loyaltyLevel
  const active = visits > 0 || savedSpend > 0 || savedLevel > 0
  if (!Number.isFinite(target) || target <= 0 || !Number.isFinite(weight) || weight < 0 || weight > 100 ||
      !Number.isInteger(required) || required < 1 || !Number.isFinite(maximum) || maximum < 0) {
    return { visits, savings, spending: savedSpend, reward: active ? undefined :
      { checkpoints: 0, loyalty: 0, spendReward: 0, streakReward: 0, discount: 0, trend: 0 } }
  }
  let spending = 0
  let loyalty = 0
  let previous = 0
  function totals() {
    const checkpoints = level(spending * rewardLevels / target)
    const spend = maximum * weight / 100 * checkpoints / rewardLevels
    const streak = maximum * (100 - weight) / 100 * loyalty / rewardLevels
    const discount = percent(Math.min(discountLimit, spend + streak))
    return { checkpoints, loyalty, spendReward: percent(spend), streakReward: percent(streak),
      discount, trend: Math.sign(discount - previous) }
  }

  // One event per qualifying purchase or missed closed month. Never penalize an open month.
  let current = month(start ?? purchases[0]?.time ?? end)
  let count = 0
  function advance(to: number) {
    while (current < to) {
      if (count < required) {
        previous = totals().discount
        loyalty = level(loyalty - 1)
      }
      current++
      count = 0
    }
  }
  for (const purchase of purchases) {
    advance(month(purchase.time))
    previous = totals().discount
    spending += purchase.amount
    if (++count === required) loyalty = level(loyalty + 1)
  }
  advance(month(end))

  // A saved progress snapshot may cover purchases that are absent from the visible history.
  // Never add the aggregate to the matching receipts.
  if (visits > purchases.length || savedSpend > spending || (!purchases.length && savedLevel > 0)) {
    if (Number.isFinite(savedSpend)) spending = Math.max(0, savedSpend)
    if (Number.isFinite(savedLevel)) loyalty = level(savedLevel)
    previous = member.previousDiscount ?? totals().discount
  }
  return { visits, savings, spending, reward: totals() }
}
