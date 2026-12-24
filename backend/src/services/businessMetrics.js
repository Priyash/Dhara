import { User } from '../models/User.js'
import { Transaction } from '../models/Transaction.js'
import { ViewEvent } from '../models/ViewEvent.js'

const DAY = 86_400_000
const PLAN_MONTHS = { monthly: 1, family: 1, annual: 12 }

const pct = (num, den) => (den > 0 ? Math.round((num / den) * 1000) / 10 : null)

/** Pure maths on raw counts, kept separate from the queries so it can be tested. */
export function deriveMetrics(raw) {
  return {
    activationRate: pct(raw.activatedOfCohort, raw.activationCohort),
    paidConversion: pct(raw.everPaidOfCohort, raw.conversionCohort),
    stickiness:     pct(raw.dau, raw.mau),            // DAU / MAU
    mrr:            Math.round(raw.mrrPaise),
    arpu:           raw.payingNow > 0 ? Math.round(raw.mrrPaise / raw.payingNow) : null,
    churnRisk:      pct(raw.cancelledPending, raw.payingNow),
  }
}

export function monthlyEquivalentPaise(plan, amountPaise) {
  return Math.round(amountPaise / (PLAN_MONTHS[plan] || 1))
}

export async function computeBusinessMetrics(now = Date.now()) {
  const d = (n) => new Date(now - n * DAY)
  const since30 = d(30)

  const [totalUsers, newUsers30, signupsByDay, payingUsers, trialing, lapsed, cancelledPending,
         wau, mau, dau, revenue30, refunds30] = await Promise.all([
    User.countDocuments({}),
    User.countDocuments({ createdAt: { $gte: since30 } }),
    User.aggregate([
      { $match: { createdAt: { $gte: since30 } } },
      { $group: { _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } }, n: { $sum: 1 } } },
      { $sort: { _id: 1 } },
    ]),
    User.find({ subscriptionStatus: 'active', subscriptionExpiresAt: { $gt: new Date(now) } },
              { _id: 1, subscriptionPlan: 1 }).lean(),
    User.countDocuments({ subscriptionStatus: 'trial' }),
    User.countDocuments({ subscriptionStatus: 'lapsed' }),
    User.countDocuments({ subscriptionStatus: 'active', subscriptionExpiresAt: { $gt: new Date(now) }, subscriptionCancelledAt: { $ne: null } }),
    User.countDocuments({ lastLoginAt: { $gte: d(7) } }),
    User.countDocuments({ lastLoginAt: { $gte: since30 } }),
    User.countDocuments({ lastLoginAt: { $gte: d(1) } }),
    Transaction.aggregate([{ $match: { status: 'paid', createdAt: { $gte: since30 } } }, { $group: { _id: null, paise: { $sum: '$amount' }, n: { $sum: 1 } } }]),
    Transaction.countDocuments({ status: 'refunded', createdAt: { $gte: since30 } }),
  ])

  // MRR: each paying user's most recent paid transaction, normalised to a month.
  const payingIds = payingUsers.map((u) => u._id)
  const latest = payingIds.length
    ? await Transaction.aggregate([
        { $match: { status: 'paid', userId: { $in: payingIds } } },
        { $sort: { createdAt: -1 } },
        { $group: { _id: '$userId', plan: { $first: '$plan' }, amount: { $first: '$amount' } } },
      ])
    : []
  const mrrPaise = latest.reduce((s, t) => s + monthlyEquivalentPaise(t.plan, t.amount), 0)

  // Activation: of people who signed up 8–37 days ago, how many watched anything in their first week?
  const cohortStart = d(37), cohortEnd = d(8)
  const cohort = await User.find({ createdAt: { $gte: cohortStart, $lte: cohortEnd } }, { _id: 1, createdAt: 1 }).limit(20000).lean()
  let activated = 0
  if (cohort.length) {
    const ids = cohort.map((u) => u._id)
    const created = new Map(cohort.map((u) => [String(u._id), u.createdAt.getTime()]))
    const firstViews = await ViewEvent.aggregate([
      { $match: { userId: { $in: ids } } },
      { $group: { _id: '$userId', first: { $min: '$viewedAt' } } },
    ])
    activated = firstViews.filter((v) => v.first.getTime() - created.get(String(v._id)) <= 7 * DAY).length
  }

  // Paid conversion: of everyone who signed up 30+ days ago (last 180 days), how many ever paid?
  const convStart = d(180), convEnd = d(30)
  const convCohort = await User.countDocuments({ createdAt: { $gte: convStart, $lte: convEnd } })
  const everPaidIds = convCohort
    ? await Transaction.distinct('userId', { status: 'paid' })
    : []
  const everPaid = convCohort
    ? await User.countDocuments({ _id: { $in: everPaidIds }, createdAt: { $gte: convStart, $lte: convEnd } })
    : 0

  const raw = {
    activationCohort: cohort.length, activatedOfCohort: activated,
    conversionCohort: convCohort, everPaidOfCohort: everPaid,
    dau, mau, mrrPaise, payingNow: payingUsers.length, cancelledPending,
  }

  return {
    generatedAt: new Date(now).toISOString(),
    users: { total: totalUsers, new30d: newUsers30, signupsByDay: signupsByDay.map((x) => ({ date: x._id, count: x.n })) },
    engagement: { dau, wau, mau },
    subscriptions: { paying: payingUsers.length, trialing, lapsed, cancelledPending },
    revenue: { last30dPaise: revenue30[0]?.paise || 0, payments30d: revenue30[0]?.n || 0, refunds30d: refunds30 },
    derived: deriveMetrics(raw),
    cohorts: { activation: { size: cohort.length, window: 'signed up 8–37 days ago, watched within 7 days' },
               conversion: { size: convCohort, window: 'signed up 30–180 days ago, ever paid' } },
  }
}
