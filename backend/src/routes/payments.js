import { Router } from 'express'
import mongoose from 'mongoose'
import { User } from '../models/User.js'
import { Transaction } from '../models/Transaction.js'
import { CreatorPayout } from '../models/CreatorPayout.js'
import { CreatorEarning } from '../models/CreatorEarning.js'
import { requireAuth } from '../middleware/auth.js'
import { getActiveProvider } from '../providers/index.js'
import {
  GRACE_DAYS,
  PLANS,
  extendPlanFrom,
  getExpectedProviderPlanId,
  planEnvKey,
  validateRazorpaySubscriptionPayment,
} from './payments.helpers.js'
import { emailPaymentSuccess } from '../config/email.js'

const router = Router()

function planExpiresAt(plan) {
  return new Date(Date.now() + PLANS[plan].days * 86_400_000)
}

/**
 * POST /api/payments/create-order
 */
router.post('/create-order', requireAuth, async (req, res, next) => {
  try {
    const { plan } = req.body
    if (!PLANS[plan]) return res.status(400).json({ error: 'Invalid plan' })

    const { adapter } = await getActiveProvider()

    const order = await adapter.createOrder({
      amount:   PLANS[plan].amount,
      currency: 'INR',
      receipt:  `dhara_${req.user._id.toString().slice(-8)}_${Date.now()}`,
      notes:    { userId: req.user._id.toString(), plan },
    })

    // Create a pending transaction record immediately
    await Transaction.create({
      userId:    req.user._id,
      userEmail: req.user.email,
      plan,
      amount:    order.amount,
      currency:  order.currency,
      gateway:   'razorpay',
      orderId:   order.orderId,
      status:    'pending',
      planSnapshot: {
        label:  PLANS[plan].label,
        days:   PLANS[plan].days,
        amount: PLANS[plan].amount,
      },
    })

    res.json({
      orderId:  order.orderId,
      amount:   order.amount,
      currency: order.currency,
      plan,
      keyId:    adapter.publicKey,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/payments/verify
 * 4-step backend verification before activating subscription.
 */
router.post('/verify', requireAuth, async (req, res, next) => {
  try {
    const { razorpay_order_id, razorpay_payment_id, razorpay_signature, plan } = req.body

    if (!razorpay_order_id || !razorpay_payment_id || !razorpay_signature || !plan) {
      return res.status(400).json({ error: 'Missing required payment fields' })
    }
    if (!PLANS[plan]) {
      return res.status(400).json({ error: 'Invalid plan' })
    }

    const { adapter } = await getActiveProvider()

    // 1. Verify HMAC signature
    const signatureValid = adapter.verifyPaymentSignature({
      orderId:   razorpay_order_id,
      paymentId: razorpay_payment_id,
      signature: razorpay_signature,
    })
    if (!signatureValid) {
      await Transaction.findOneAndUpdate(
        { orderId: razorpay_order_id },
        { $set: { status: 'failed', failureReason: 'Invalid HMAC signature', paymentId: razorpay_payment_id } }
      )
      return res.status(400).json({ error: 'Payment verification failed' })
    }

    // 2 & 3. Fetch order and validate status + amount
    const order = await adapter.fetchOrder(razorpay_order_id)
    if (order.status !== 'paid') {
      await Transaction.findOneAndUpdate(
        { orderId: razorpay_order_id },
        { $set: { status: 'failed', failureReason: `Order status: ${order.status}` } }
      )
      return res.status(400).json({ error: 'Order has not been paid' })
    }
    if (order.amount !== PLANS[plan].amount) {
      await Transaction.findOneAndUpdate(
        { orderId: razorpay_order_id },
        { $set: { status: 'failed', failureReason: 'Amount mismatch' } }
      )
      return res.status(400).json({ error: 'Payment amount does not match selected plan' })
    }

    // 4. Ensure the order belongs to this user
    if (order.notes?.userId !== req.user._id.toString()) {
      return res.status(403).json({ error: 'Order does not belong to this account' })
    }

    // Mark the order paid AND activate the subscription in ONE transaction, with the
    // "already paid?" check inside it. If the user write fails, the status flip rolls
    // back too, so a retry (or Razorpay's webhook) can still finish the job — the user
    // is never left "charged but not subscribed". A concurrent request that loses the
    // race sees the order as paid and falls through to the already-processed reply.
    let user, expiresAt, alreadyProcessed = false
    const session = await mongoose.startSession()
    try {
      await session.withTransaction(async () => {
        alreadyProcessed = false
        const prevTx = await Transaction.findOneAndUpdate(
          { orderId: razorpay_order_id, status: { $ne: 'paid' } },
          { $set: { status: 'paid', paymentId: razorpay_payment_id } },
          { new: false, session }
        )
        if (!prevTx) { alreadyProcessed = true; return }

        const currentUser = await User.findById(req.user._id).select('subscriptionExpiresAt').session(session).lean()
        expiresAt = extendPlanFrom(plan, currentUser?.subscriptionExpiresAt)

        user = await User.findByIdAndUpdate(
          req.user._id,
          {
            $set: {
              subscriptionStatus:    'active',
              subscriptionPlan:      plan,
              subscriptionStartedAt: new Date(),
              subscriptionExpiresAt: expiresAt,
              graceEndsAt:           null,
              subscriptionCancelledAt: null,
            },
          },
          { new: true, session }
        )
      })
    } finally {
      session.endSession()
    }

    if (alreadyProcessed) {
      // Already paid (the webhook beat us, or this is a retry).
      const userFresh = await User.findById(req.user._id)
      return res.json({
        success:               true,
        alreadyProcessed:      true,
        isSubscribed:          userFresh?.isSubscriptionActive ?? req.user.isSubscriptionActive,
        subscriptionStatus:    userFresh?.subscriptionStatus    ?? req.user.subscriptionStatus,
        subscriptionPlan:      userFresh?.subscriptionPlan      ?? req.user.subscriptionPlan,
        subscriptionExpiresAt: userFresh?.subscriptionExpiresAt ?? req.user.subscriptionExpiresAt,
      })
    }

    emailPaymentSuccess(req.user.displayName || req.user.email, req.user.email, plan, expiresAt).catch(() => {})

    res.json({
      success:               true,
      isSubscribed:          user.isSubscriptionActive,
      subscriptionStatus:    user.subscriptionStatus,
      subscriptionPlan:      user.subscriptionPlan,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/payments/verify-subscription
 * Verifies HMAC from Razorpay subscription checkout and activates the user.
 */
router.post('/verify-subscription', requireAuth, async (req, res, next) => {
  try {
    const { razorpay_payment_id, razorpay_subscription_id, razorpay_signature, plan } = req.body
    if (!razorpay_payment_id || !razorpay_subscription_id || !razorpay_signature || !plan) {
      return res.status(400).json({ error: 'Missing required subscription fields' })
    }
    if (!PLANS[plan]) return res.status(400).json({ error: 'Invalid plan' })

    const { adapter, config } = await getActiveProvider()

    const signatureValid = adapter.verifySubscriptionSignature({
      paymentId:      razorpay_payment_id,
      subscriptionId: razorpay_subscription_id,
      signature:      razorpay_signature,
    })
    if (!signatureValid) {
      return res.status(400).json({ error: 'Subscription verification failed' })
    }

    const tx = await Transaction.findOne({ subscriptionId: razorpay_subscription_id })
      .sort({ createdAt: -1 })
    if (!tx) {
      return res.status(400).json({ error: 'Subscription record not found' })
    }
    if (tx.userId.toString() !== req.user._id.toString()) {
      return res.status(403).json({ error: 'Subscription does not belong to this account' })
    }
    if (tx.plan !== plan) {
      return res.status(400).json({ error: 'Subscription plan does not match checkout plan' })
    }

    if (tx.status === 'paid') {
      const userFresh = await User.findById(req.user._id)
      return res.json({
        success:               true,
        alreadyProcessed:      true,
        isSubscribed:          userFresh?.isSubscriptionActive ?? req.user.isSubscriptionActive,
        subscriptionStatus:    userFresh?.subscriptionStatus    ?? req.user.subscriptionStatus,
        subscriptionPlan:      userFresh?.subscriptionPlan      ?? req.user.subscriptionPlan,
        subscriptionExpiresAt: userFresh?.subscriptionExpiresAt ?? req.user.subscriptionExpiresAt,
      })
    }
    if (tx.status !== 'pending') {
      return res.status(409).json({ error: `Subscription transaction is ${tx.status}` })
    }

    const expectedPlanId = getExpectedProviderPlanId(config.activeProvider, tx.plan)
    if (!expectedPlanId) {
      return res.status(501).json({
        error: `Recurring billing not configured for this plan (missing ${planEnvKey(config.activeProvider, tx.plan)})`,
      })
    }

    const [subscription, payment] = await Promise.all([
      adapter.fetchSubscription(razorpay_subscription_id),
      adapter.fetchPayment(razorpay_payment_id),
    ])

    validateRazorpaySubscriptionPayment({
      subscription,
      payment,
      expectedPlan:           tx.plan,
      expectedPlanId,
      expectedUserId:         req.user._id.toString(),
      expectedSubscriptionId: razorpay_subscription_id,
      expectedPaymentId:      razorpay_payment_id,
    })

    const currentUser = await User.findById(req.user._id).select('subscriptionExpiresAt').lean()
    const expiresAt = extendPlanFrom(tx.plan, currentUser?.subscriptionExpiresAt)

    const paidTx = await Transaction.findOneAndUpdate(
      {
        _id:    tx._id,
        status: 'pending',
        plan:   tx.plan,
      },
      { $set: { status: 'paid', paymentId: razorpay_payment_id, amount: payment.amount, currency: payment.currency || 'INR' } },
      { new: false }
    )

    if (!paidTx) {
      const userFresh = await User.findById(req.user._id)
      return res.json({
        success:               true,
        alreadyProcessed:      true,
        isSubscribed:          userFresh?.isSubscriptionActive ?? req.user.isSubscriptionActive,
        subscriptionStatus:    userFresh?.subscriptionStatus    ?? req.user.subscriptionStatus,
        subscriptionPlan:      userFresh?.subscriptionPlan      ?? req.user.subscriptionPlan,
        subscriptionExpiresAt: userFresh?.subscriptionExpiresAt ?? req.user.subscriptionExpiresAt,
      })
    }

    const user = await User.findByIdAndUpdate(
      req.user._id,
      {
        $set: {
          subscriptionStatus:     'active',
          subscriptionPlan:       tx.plan,
          subscriptionStartedAt:  new Date(),
          subscriptionExpiresAt:  expiresAt,
          razorpaySubscriptionId: razorpay_subscription_id,
          graceEndsAt:            null,
          trialEndsAt:            null,
          subscriptionCancelledAt: null,
        },
      },
      { new: true }
    )

    emailPaymentSuccess(req.user.displayName || req.user.email, req.user.email, tx.plan, expiresAt).catch(() => {})

    res.json({
      success:               true,
      isSubscribed:          user.isSubscriptionActive,
      subscriptionStatus:    user.subscriptionStatus,
      subscriptionPlan:      user.subscriptionPlan,
      subscriptionExpiresAt: user.subscriptionExpiresAt,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/payments/create-subscription
 * Recurring billing via provider plan IDs.
 */
router.post('/create-subscription', requireAuth, async (req, res, next) => {
  try {
    const { plan } = req.body
    if (!PLANS[plan]) return res.status(400).json({ error: 'Invalid plan' })

    const { adapter, config } = await getActiveProvider()

    const expectedPlanEnvKey = planEnvKey(config.activeProvider, plan)
    const planId = process.env[expectedPlanEnvKey]
    if (!planId) {
      return res.status(501).json({ error: `Recurring billing not configured for this plan (missing ${expectedPlanEnvKey})` })
    }

    const subscription = await adapter.createSubscription({
      planId,
      totalCount: plan === 'monthly' ? 12 : 1,
      notes:      { userId: req.user._id.toString(), plan },
    })

    await Transaction.create({
      userId:         req.user._id,
      userEmail:      req.user.email,
      plan,
      amount:         PLANS[plan].amount,
      currency:       'INR',
      gateway:        'razorpay',
      orderId:        `sub_init_${subscription.id}`,
      subscriptionId: subscription.id,
      status:         'pending',
      planSnapshot: {
        label:  PLANS[plan].label,
        days:   PLANS[plan].days,
        amount: PLANS[plan].amount,
      },
    })

    res.json({
      subscriptionId: subscription.id,
      plan,
      keyId: adapter.publicKey,
    })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/payments/webhook
 * Raw body — verified via HMAC before any state changes.
 */
router.post('/webhook', async (req, res, next) => {
  try {
    const { adapter } = await getActiveProvider()

    const signatureValid = adapter.verifyWebhookSignature({
      body:      req.body,
      signature: req.headers['x-razorpay-signature'],
    })
    if (!signatureValid) {
      return res.status(400).json({ error: 'Invalid webhook signature' })
    }

    const event = JSON.parse(req.body.toString())

    switch (event.event) {
      case 'payment.captured': {
        const entity = event.payload.payment.entity
        if (entity.subscription_id) {
          // Subscription payments are handled by subscription.charged, where we can
          // validate the subscription plan_id and notes alongside the payment.
          break
        }
        const { userId, plan } = entity.notes || {}
        if (!userId || !PLANS[plan]) {
          console.warn('[webhook] payment.captured skipped: missing userId or invalid plan', { userId, plan, orderId: entity.order_id })
          break
        }
        const user = await User.findById(userId)
        if (!user) {
          console.warn('[webhook] payment.captured skipped: user not found', { userId })
          break
        }

        // Atomic upsert — captures the pre-update status in one round-trip.
        // new:false returns the doc as it was BEFORE the update (or null on insert).
        // Status flip and subscription grant share one transaction: if the user write
        // fails, the flip rolls back and Razorpay's retry can finish the job.
        const session = await mongoose.startSession()
        try {
        await session.withTransaction(async () => {
        const prevTx = await Transaction.findOneAndUpdate(
          { orderId: entity.order_id },
          {
            $setOnInsert: {
              userId:    user._id,
              userEmail: user.email,
              plan,
              amount:    entity.amount,
              currency:  entity.currency || 'INR',
              gateway:   'razorpay',
              orderId:   entity.order_id,
              planSnapshot: {
                label:  PLANS[plan].label,
                days:   PLANS[plan].days,
                amount: PLANS[plan].amount,
              },
            },
            $set: {
              status:    'paid',
              paymentId: entity.id,
            },
          },
          { upsert: true, new: false, session }
        )

        if (prevTx?.status !== 'paid') {
          await User.findByIdAndUpdate(userId, {
            $set: {
              subscriptionStatus:    'active',
              subscriptionPlan:      plan,
              subscriptionStartedAt: new Date(),
              subscriptionExpiresAt: extendPlanFrom(plan, user.subscriptionExpiresAt),
              graceEndsAt:           null,
              subscriptionCancelledAt: null,
            },
          }, { session })
        }
        })
        } finally {
          session.endSession()
        }
        break
      }

      case 'subscription.charged': {
        const entity    = event.payload.subscription.entity
        const payment   = event.payload.payment?.entity
        const paymentId = payment?.id
        const { userId, plan } = entity.notes || {}
        if (!userId || !PLANS[plan]) {
          console.warn('[webhook] subscription.charged skipped: missing userId or invalid plan', { userId, plan, subscriptionId: entity.id })
          break
        }
        if (paymentId && await Transaction.exists({ paymentId })) break

        const user = await User.findById(userId)
        if (!user) {
          console.warn('[webhook] subscription.charged skipped: user not found', { userId })
          break
        }

        const { config } = await getActiveProvider()
        const expectedPlanId = getExpectedProviderPlanId(config.activeProvider, plan)
        if (!expectedPlanId) {
          console.warn('[webhook] subscription.charged skipped: missing plan id env', { plan, subscriptionId: entity.id })
          break
        }

        try {
          validateRazorpaySubscriptionPayment({
            subscription:            entity,
            payment,
            expectedPlan:            plan,
            expectedPlanId,
            expectedUserId:          user._id.toString(),
            expectedSubscriptionId:  entity.id,
            expectedPaymentId:       paymentId,
          })
        } catch (err) {
          console.warn('[webhook] subscription.charged skipped:', err.message, { plan, subscriptionId: entity.id, paymentId })
          break
        }

        const expiresAt = extendPlanFrom(plan, user.subscriptionExpiresAt)
        const pendingTx = await Transaction.findOne({ subscriptionId: entity.id, status: 'pending' })

        if (pendingTx) {
          await Transaction.findByIdAndUpdate(pendingTx._id, {
            $set: {
              status:    'paid',
              paymentId,
              amount:    payment.amount,
              currency:  payment.currency || 'INR',
            },
          })
        } else {
          await Transaction.create({
            userId:    user._id,
            userEmail: user.email,
            plan,
            amount:    payment.amount,
            currency:  payment.currency || 'INR',
            gateway:   'razorpay',
            orderId:   `sub_renewal_${entity.id}_${Date.now()}`,
            paymentId,
            subscriptionId: entity.id,
            status:    'paid',
            planSnapshot: {
              label:  PLANS[plan].label,
              days:   PLANS[plan].days,
              amount: PLANS[plan].amount,
            },
          })
        }

        await User.findByIdAndUpdate(userId, {
          $set: {
            subscriptionStatus:     'active',
            subscriptionPlan:       plan,
            subscriptionExpiresAt:  expiresAt,
            razorpaySubscriptionId: entity.id,
            graceEndsAt:            null,
            subscriptionCancelledAt: null,
          },
        })
        break
      }

      case 'subscription.halted': {
        const entity = event.payload.subscription.entity
        const { userId } = entity.notes || {}
        if (!userId) break
        await User.findByIdAndUpdate(userId, {
          $set: {
            subscriptionStatus:    'grace',
            graceEndsAt:           new Date(Date.now() + GRACE_DAYS * 86_400_000),
            subscriptionExpiresAt: null,  // clear stale expiry so renewal stacks from now
          },
        })
        break
      }

      case 'subscription.cancelled':
      case 'subscription.completed': {
        const entity = event.payload.subscription.entity
        const { userId } = entity.notes || {}
        if (!userId) break
        const u = await User.findById(userId).select('subscriptionStatus subscriptionExpiresAt')
        if (u?.subscriptionStatus === 'active' && u.subscriptionExpiresAt && u.subscriptionExpiresAt > new Date()) {
          // Renewal has stopped, but the period they paid for still runs.
          await User.findByIdAndUpdate(userId, { $set: { subscriptionCancelledAt: new Date(), razorpaySubscriptionId: null } })
          break
        }
        await User.findByIdAndUpdate(userId, {
          $set: {
            subscriptionStatus:      'lapsed',
            subscriptionExpiresAt:   null,
            graceEndsAt:             null,
            razorpaySubscriptionId:  null,
            subscriptionCancelledAt: null,
          },
        })
        break
      }

      // RazorpayX payout events — referenced via reference_id, which the
      // payout job (config/payoutJob.js) sets to our CreatorPayout._id.
      case 'payout.processed': {
        const entity = event.payload?.payout?.entity
        const payout = entity?.reference_id && await CreatorPayout.findById(entity.reference_id)
        if (!payout || payout.status === 'paid') break
        payout.status      = 'paid'
        payout.paidAt       = payout.paidAt || new Date()
        payout.referenceId = entity.utr || entity.id
        await payout.save()
        break
      }

      case 'payout.failed':
      case 'payout.reversed': {
        // 'failed' happens before settlement (skip if somehow already paid);
        // 'reversed' happens AFTER settlement, so it's expected to flip a
        // 'paid' record back — don't guard it away.
        const entity = event.payload?.payout?.entity
        const payout = entity?.reference_id && await CreatorPayout.findById(entity.reference_id)
        if (!payout) break
        if (event.event === 'payout.failed' && payout.status === 'paid') break
        payout.status = 'failed'
        payout.notes   = `${payout.notes ? payout.notes + ' | ' : ''}RazorpayX ${event.event}: ${entity.failure_reason || entity.status || 'unknown reason'}`
        await payout.save()
        if (payout.earningIds?.length) {
          await CreatorEarning.updateMany(
            { _id: { $in: payout.earningIds }, status: 'paid', payoutId: payout._id },
            { $set: { status: 'pending' }, $unset: { payoutId: '' } }
          )
        }
        break
      }

      default:
        break
    }

    res.json({ received: true })
  } catch (err) {
    next(err)
  }
})

/**
 * POST /api/payments/cancel
 * Stops renewal. A paying subscriber keeps access until the end of the period they
 * already paid for; a trial or a lapsed-payment (grace) account ends straight away,
 * since there is no paid time to protect. The recurring plan at Razorpay is cancelled
 * best-effort either way.
 */
router.post('/cancel', requireAuth, async (req, res, next) => {
  try {
    const { subscriptionStatus, razorpaySubscriptionId, subscriptionExpiresAt, subscriptionCancelledAt } = req.user
    if (!['trial', 'active', 'grace'].includes(subscriptionStatus)) {
      return res.status(400).json({ error: 'No active subscription to cancel' })
    }
    if (subscriptionCancelledAt) {
      return res.status(400).json({ error: 'Your subscription is already cancelled' })
    }

    // Best-effort provider cancellation — don't block on failure
    if (razorpaySubscriptionId) {
      try {
        const { adapter } = await getActiveProvider()
        await adapter.cancelSubscription(razorpaySubscriptionId)
      } catch (err) {
        console.error('[cancel] provider cancel failed:', err.message)
      }
    }

    const paidThrough = subscriptionStatus === 'active' && subscriptionExpiresAt && subscriptionExpiresAt > new Date()
      ? subscriptionExpiresAt
      : null

    if (paidThrough) {
      await User.findByIdAndUpdate(req.user._id, {
        $set: { subscriptionCancelledAt: new Date(), razorpaySubscriptionId: null },
      })
      return res.json({ success: true, subscriptionStatus: 'active', accessUntil: paidThrough })
    }

    await User.findByIdAndUpdate(req.user._id, {
      $set: {
        subscriptionStatus:      'lapsed',
        subscriptionExpiresAt:   null,
        graceEndsAt:             null,
        trialEndsAt:             null,
        razorpaySubscriptionId:  null,
        subscriptionCancelledAt: null,
      },
    })

    res.json({ success: true, subscriptionStatus: 'lapsed' })
  } catch (err) {
    next(err)
  }
})

/**
 * GET /api/payments/history
 * Returns the authenticated user's own transaction history.
 */
router.get('/history', requireAuth, async (req, res, next) => {
  try {
    const transactions = await Transaction.find({ userId: req.user._id })
      .sort({ createdAt: -1 })
      .limit(50)
      .lean()

    res.json(transactions.map((t) => ({
      id:         t._id,
      plan:       t.plan,
      planLabel:  t.planSnapshot?.label || t.plan,
      amount:     t.amount,
      currency:   t.currency,
      status:     t.status,
      orderId:    t.orderId,
      paymentId:  t.paymentId,
      date:       t.createdAt,
    })))
  } catch (err) {
    next(err)
  }
})

export default router
