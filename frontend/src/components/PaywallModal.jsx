import { useState, useEffect, useCallback, useMemo } from 'react'
import { X, Crown, Check, Loader, Clock, AlertCircle } from 'lucide-react'
import { useStore } from '../store/useStore'
import { useLocale } from '../hooks/useLocale'
import { PLANS } from '../data/content'
import { createOrder, verifyPayment, createSubscription, verifySubscription, startTrial } from '../services/api'
import styles from './PaywallModal.module.css'

function loadRazorpayScript() {
  return new Promise((resolve) => {
    if (window.Razorpay) return resolve(true)
    const script = document.createElement('script')
    script.src = 'https://checkout.razorpay.com/v1/checkout.js'
    script.onload = () => resolve(true)
    script.onerror = () => resolve(false)
    document.body.appendChild(script)
  })
}

// Confirming a payment is safe to repeat (the server treats it as idempotent), so a
// dropped connection or a 5xx right after the customer paid is retried quietly.
// A 4xx (bad signature, wrong plan) won't improve on retry, so that stops at once.
async function confirmWithRetry(fn, tries = 4) {
  let lastErr
  for (let i = 0; i < tries; i++) {
    try { return await fn() } catch (err) {
      lastErr = err
      if (err?.status >= 400 && err?.status < 500) break
      if (i < tries - 1) await new Promise((r) => setTimeout(r, 1500 * (i + 1)))
    }
  }
  throw lastErr
}

// The customer has been charged but we couldn't confirm it. Say so plainly — a
// generic error here is what makes people pay a second time.
function paidButUnconfirmed(err, paymentId) {
  if (err?.status >= 400 && err?.status < 500) return err   // genuine rejection: show the server's reason
  const e = new Error(
    `Your payment went through${paymentId ? ` (ref ${paymentId})` : ''}, but we couldn't confirm it just yet. ` +
    `Please don't pay again — your plan will switch on automatically within a few minutes. ` +
    `If it hasn't, reload the page or contact support with this reference.`
  )
  e.paidUnconfirmed = true
  return e
}

// Payment stage machine: idle → loading → checkout → verifying → success | error
const STAGE = {
  IDLE:      'idle',
  LOADING:   'loading',
  CHECKOUT:  'checkout',
  VERIFYING: 'verifying',
  SUCCESS:   'success',
  ERROR:     'error',
}

// Monthly plan uses recurring subscription; annual/family use one-time orders.
const RECURRING_PLANS = new Set(['monthly'])

export default function PaywallModal() {
  const { setShowPaywall, refreshProfile, subscriptionStatus, subscriptionPlan, subscriptionExpiresAt, trialEndsAt, graceEndsAt, user } = useStore()
  const { currency: fxCurrency } = useLocale()

  const currentPlan   = subscriptionPlan ?? user?.subscriptionPlan ?? null
  const isSubscribed  = subscriptionStatus === 'active'
  const isOnTrial     = subscriptionStatus === 'trial'
  const isOnGrace     = subscriptionStatus === 'grace'
  const isFree        = subscriptionStatus === 'free'

  const defaultPlan = useMemo(() => {
    if (isSubscribed && currentPlan) return currentPlan
    return 'annual'
  }, [isSubscribed, currentPlan])

  const [selected, setSelected] = useState(defaultPlan)
  const [stage, setStage]       = useState(STAGE.IDLE)
  const [errorMsg, setErrorMsg] = useState('')
  const [awaitingConfirm, setAwaitingConfirm] = useState(false)

  // Pre-load Razorpay script the moment the modal mounts
  useEffect(() => { loadRazorpayScript() }, [])

  const trialDaysLeft = useMemo(() => {
    if (!isOnTrial || !trialEndsAt) return 0
    const diff = new Date(trialEndsAt).getTime() - Date.now()
    return Math.max(0, Math.ceil(diff / 86_400_000))
  }, [isOnTrial, trialEndsAt])

  // Prevent re-purchasing the plan the user is already on
  const isSamePlan = isSubscribed && selected === currentPlan

  const handleStartTrial = useCallback(async () => {
    setStage(STAGE.LOADING)
    setErrorMsg('')
    try {
      await startTrial()
      await refreshProfile()
      setStage(STAGE.SUCCESS)
      setTimeout(() => setShowPaywall(false), 1800)
    } catch (err) {
      const msg = err.message || ''
      if (msg.includes('already') || msg.includes('409')) {
        setErrorMsg('Your free trial has already been used. Please choose a plan below.')
      } else {
        setErrorMsg(msg || 'Could not start trial. Please try again.')
      }
      setStage(STAGE.ERROR)
    }
  }, [refreshProfile, setShowPaywall])

  const handleSubscribe = useCallback(async () => {
    setStage(STAGE.LOADING)
    setErrorMsg('')

    try {
      const scriptLoaded = await loadRazorpayScript()
      if (!scriptLoaded) throw new Error('Payment service could not be loaded. Please try again.')

      setStage(STAGE.CHECKOUT)

      if (RECURRING_PLANS.has(selected)) {
        // ── Recurring subscription checkout (monthly) ─────────────────────
        // Falls back to one-time order if plan ID isn't configured on the backend.
        let sub = null
        try {
          sub = await createSubscription(selected)
        } catch (err) {
          if (!err.message?.includes('not configured')) throw err
          // Recurring billing not set up — fall through to one-time order below
        }

        if (sub) {
          await new Promise((resolve, reject) => {
            const rzp = new window.Razorpay({
              key:             sub.keyId,
              subscription_id: sub.subscriptionId,
              name:            'ধারা',
              description:     'Monthly Plan — auto-renews every month',
              theme:           { color: '#db2777' },
              modal: {
                ondismiss: () => reject(new Error('dismissed')),
              },
              handler: async (response) => {
                try {
                  setStage(STAGE.VERIFYING)
                  await confirmWithRetry(() => verifySubscription({
                    razorpay_payment_id:      response.razorpay_payment_id,
                    razorpay_subscription_id: response.razorpay_subscription_id,
                    razorpay_signature:       response.razorpay_signature,
                    plan:                     selected,
                  }))
                  await refreshProfile()
                  setStage(STAGE.SUCCESS)
                  setTimeout(() => setShowPaywall(false), 1800)
                  resolve()
                } catch (err) {
                  reject(paidButUnconfirmed(err, response.razorpay_payment_id))
                }
              },
            })
            rzp.open()
          })
          return  // done — skip the one-time order block below
        }
        // Fall through to one-time order when recurring isn't configured
      }

      {
        // ── One-time order checkout (annual / family) ─────────────────────
        const order = await createOrder(selected)

        await new Promise((resolve, reject) => {
          const rzp = new window.Razorpay({
            key:         order.keyId,
            amount:      order.amount,
            currency:    order.currency,
            order_id:    order.orderId,
            name:        'ধারা',
            description: `${selected.charAt(0).toUpperCase() + selected.slice(1)} Plan`,
            theme:       { color: '#db2777' },
            modal: {
              ondismiss: () => reject(new Error('dismissed')),
            },
            handler: async (response) => {
              try {
                setStage(STAGE.VERIFYING)
                await confirmWithRetry(() => verifyPayment({
                  razorpay_order_id:   response.razorpay_order_id,
                  razorpay_payment_id: response.razorpay_payment_id,
                  razorpay_signature:  response.razorpay_signature,
                  plan:                selected,
                }))
                await refreshProfile()
                setStage(STAGE.SUCCESS)
                setTimeout(() => setShowPaywall(false), 1800)
                resolve()
              } catch (err) {
                reject(paidButUnconfirmed(err, response.razorpay_payment_id))
              }
            },
          })
          rzp.open()
        })
      }
    } catch (err) {
      if (err.message === 'dismissed') {
        setStage(STAGE.IDLE)
        setErrorMsg('')
      } else {
        setErrorMsg(err.message || 'Something went wrong. Please try again.')
        setStage(STAGE.ERROR)
        if (err.paidUnconfirmed) {
          // Block a second payment; the server webhook should activate the plan shortly,
          // so look again a couple of times.
          setAwaitingConfirm(true)
          setTimeout(() => { refreshProfile().catch(() => {}) }, 8000)
          setTimeout(() => { refreshProfile().catch(() => {}) }, 30000)
        }
      }
    }
  }, [selected, refreshProfile, setShowPaywall])

  const busy = [STAGE.LOADING, STAGE.CHECKOUT, STAGE.VERIFYING].includes(stage)

  // Escape closes the paywall, but not while a payment is in flight
  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy) setShowPaywall(false) }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [busy, setShowPaywall])

  const idleLabel = isSamePlan
    ? 'Current Plan'
    : isSubscribed
      ? 'Switch to This Plan'
      : `Pay ${PLANS.find((p) => p.id === selected)?.price || ''} now`.replace('  ', ' ').trim()

  const ctaLabel = {
    [STAGE.IDLE]:      idleLabel,
    [STAGE.LOADING]:   'Preparing…',
    [STAGE.CHECKOUT]:  'Complete Payment',
    [STAGE.VERIFYING]: 'Confirming…',
    [STAGE.SUCCESS]:   "You're in!",
    [STAGE.ERROR]:     'Try Again',
  }[stage]

  return (
    <div className={styles.backdrop} role="dialog" aria-modal="true" aria-label="Subscribe to Dhara">
      <div className={`${styles.modal} ${stage === STAGE.SUCCESS ? styles.modalSuccess : ''}`}>

        {/* Header */}
        <div className={styles.header}>
          {stage !== STAGE.SUCCESS && (
            <button
              className={styles.closeBtn}
              onClick={() => setShowPaywall(false)}
              aria-label="Close"
              disabled={busy}
            >
              <X size={16} />
            </button>
          )}

          {stage === STAGE.SUCCESS ? (
            <div className={styles.successHeader}>
              <div className={styles.successIcon}>✓</div>
              <h2 className={styles.heading}>আপনাকে স্বাগতম</h2>
              <p className={styles.sub}>Your subscription is now active. Enjoy!</p>
            </div>
          ) : isOnGrace ? (
            <>
              <div className={styles.eyebrow}>
                <AlertCircle size={16} color="#f87171" />
                <span style={{ color: '#f87171' }}>Payment Issue</span>
              </div>
              <h2 className={styles.heading}>Renew Your Access</h2>
              <p className={styles.sub}>
                {graceEndsAt
                  ? `Your last payment failed. Access continues until ${new Date(graceEndsAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' })} — renew now.`
                  : 'Your last payment failed. Pick a plan below to restore access.'}
              </p>
            </>
          ) : isSubscribed ? (
            <>
              <div className={styles.eyebrow}>
                <Crown size={16} color="#db2777" />
                <span>Manage Plan</span>
              </div>
              <h2 className={styles.heading}>Change Your Plan</h2>
              <p className={styles.sub}>
                {subscriptionExpiresAt
                  ? `Current plan renews on ${new Date(subscriptionExpiresAt).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })} · Switch anytime`
                  : 'Select a different plan to switch — your new period starts immediately'}
              </p>
            </>
          ) : isOnTrial ? (
            <>
              <div className={styles.eyebrow}>
                <Clock size={16} color="#db2777" />
                <span>Free Trial Active</span>
              </div>
              <h2 className={styles.heading}>
                {trialDaysLeft > 0
                  ? `${trialDaysLeft} day${trialDaysLeft !== 1 ? 's' : ''} left in your trial`
                  : 'Your trial has ended'}
              </h2>
              <p className={styles.sub}>Subscribe now to keep watching unlimited Bengali content</p>
            </>
          ) : isFree ? (
            <>
              <div className={styles.eyebrow}>
                <Crown size={16} color="#db2777" />
                <span>Free Trial</span>
              </div>
              <h2 className={styles.heading}>7 Days Free</h2>
              <p className={styles.sub}>Try unlimited Bengali cinema, series & originals — no payment needed</p>
            </>
          ) : (
            <>
              <div className={styles.eyebrow}>
                <Crown size={16} color="#db2777" />
                <span>Upgrade to Pro</span>
              </div>
              <h2 className={styles.heading}>Unlock All Content</h2>
              <p className={styles.sub}>Unlimited Bengali cinema, series & originals</p>
            </>
          )}
        </div>

        {/* Body — hidden on success so the celebration header fills the card */}
        {stage !== STAGE.SUCCESS && (
          <div className={styles.body}>
            {/* Plan cards */}
            <div className={styles.plans}>
              {PLANS.map((plan, i) => (
                <button
                  key={plan.id}
                  className={`${styles.plan} ${selected === plan.id ? styles.planSelected : ''}`}
                  style={{ '--stagger': i }}
                  onClick={() => !busy && setSelected(plan.id)}
                  aria-pressed={selected === plan.id}
                  disabled={busy}
                >
                  <div className={styles.planLeft}>
                    <div className={`${styles.radio} ${selected === plan.id ? styles.radioSelected : ''}`}>
                      {selected === plan.id && <div className={styles.radioDot} />}
                    </div>
                    <div>
                      <p className={styles.planLabel}>
                        {plan.label}
                        {plan.id === 'monthly' && (
                          <span className={styles.planRecurring}> · auto-renews</span>
                        )}
                      </p>
                      <p className={styles.planSub}>{plan.priceNote}</p>
                    </div>
                  </div>
                  <div className={styles.planRight}>
                    {isSubscribed && plan.id === currentPlan
                      ? <span className={styles.planCurrent}>Current</span>
                      : plan.badge && <span className={styles.planBadge}>{plan.badge}</span>
                    }
                    <div className={styles.planPriceCol}>
                      <span className={styles.planPrice}>{plan.price}</span>
                      {fxCurrency && (
                        <span className={styles.planFx}>
                          ~ {fxCurrency.symbol}{(plan.amountInr * fxCurrency.rateFromInr).toFixed(2)} {fxCurrency.currencyCode}
                        </span>
                      )}
                    </div>
                  </div>
                </button>
              ))}
            </div>

            {/* Per-plan feature list — updates when selection changes */}
            {(() => {
              const activePlan = PLANS.find((p) => p.id === selected)
              return activePlan ? (
                <div className={styles.features} key={selected}>
                  {activePlan.features.map((f) => (
                    <div key={f} className={styles.feature}>
                      <Check size={13} color="var(--color-accent)" />
                      <span>{f}</span>
                    </div>
                  ))}
                </div>
              ) : null
            })()}

            {/* Error message */}
            {stage === STAGE.ERROR && errorMsg && (
              <p className={styles.errorMsg}>{errorMsg}</p>
            )}

            {/* Free trial CTA — shown for free-status users who haven't subscribed */}
            {isFree && stage !== STAGE.SUCCESS && (
              <>
                <button
                  className={styles.cta}
                  onClick={handleStartTrial}
                  disabled={busy}
                  style={{ marginBottom: 8 }}
                >
                  {busy && <Loader size={15} className={styles.spinner} />}
                  {busy ? 'Starting…' : 'Start 7-Day Free Trial'}
                </button>
                <p className={styles.fine} style={{ marginBottom: 16 }}>No credit card required · Cancel anytime</p>
                <p className={styles.fine} style={{ opacity: 0.5, marginBottom: 4 }}>— or subscribe directly —</p>
              </>
            )}

            {/* CTA */}
            <button
              className={`${styles.cta} ${isFree ? styles.ctaSecondary : ''} ${busy || isSamePlan ? styles.ctaBusy : ''} ${stage === STAGE.ERROR ? styles.ctaError : ''}`}
              onClick={handleSubscribe}
              disabled={busy || isSamePlan || awaitingConfirm}
            >
              {busy && <Loader size={15} className={styles.spinner} />}
              {ctaLabel}
            </button>
            <p className={styles.fine}>Cancel anytime · Secured payment · No hidden charges</p>
            <p className={styles.fine}>
              By paying you agree to our <a href="/info/terms" target="_blank" rel="noreferrer">Terms</a> and <a href="/info/refunds" target="_blank" rel="noreferrer">Refund policy</a>.
            </p>
          </div>
        )}
      </div>
    </div>
  )
}
