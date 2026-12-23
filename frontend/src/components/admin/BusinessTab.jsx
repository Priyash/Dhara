import { useEffect, useState } from 'react'
import { Loader2, RefreshCw } from 'lucide-react'
import { getBusinessMetrics } from '../../services/api'
import styles from './BusinessTab.module.css'

const inr = (paise) => new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 }).format((paise || 0) / 100)
const num = (n) => new Intl.NumberFormat('en-IN').format(n || 0)
const pct = (v) => (v == null ? 'Not enough data' : `${v}%`)

function Stat({ label, value, hint }) {
  return (
    <div className={styles.stat}>
      <span className={styles.label}>{label}</span>
      <span className={styles.value}>{value}</span>
      {hint && <span className={styles.hint}>{hint}</span>}
    </div>
  )
}

export default function BusinessTab({ showToast }) {
  const [m, setM] = useState(null)
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(true)

  const load = async () => {
    setLoading(true); setError('')
    try { setM(await getBusinessMetrics()) }
    catch (e) { setError(e?.message || 'Could not load metrics'); showToast?.('Could not load business metrics', 'error') }
    finally { setLoading(false) }
  }
  useEffect(() => { load() }, []) // eslint-disable-line react-hooks/exhaustive-deps

  if (loading && !m) return <div className={styles.center}><Loader2 className={styles.spin} size={20} /> Loading…</div>
  if (error && !m) return <div className={styles.center}>{error} <button className={styles.btn} onClick={load}>Try again</button></div>
  if (!m) return null

  const days = m.users?.signupsByDay || []
  const max = Math.max(1, ...days.map((d) => d.count))

  return (
    <div className={styles.wrap}>
      <div className={styles.head}>
        <p className={styles.sub}>Computed live from your own data. Updated {new Date(m.generatedAt).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' })}.</p>
        <button className={styles.btn} onClick={load} disabled={loading}><RefreshCw size={14} /> Refresh</button>
      </div>

      <h3 className={styles.h}>Revenue</h3>
      <div className={styles.grid}>
        <Stat label="Monthly recurring revenue" value={inr(m.derived.mrr)} hint="Estimate: each paying user's latest plan, annual spread over 12 months" />
        <Stat label="Paying subscribers" value={num(m.subscriptions.paying)} hint={`${num(m.subscriptions.trialing)} on trial · ${num(m.subscriptions.lapsed)} lapsed`} />
        <Stat label="Revenue, last 30 days" value={inr(m.revenue.last30dPaise)} hint={`${num(m.revenue.payments30d)} payments · ${num(m.revenue.refunds30d)} refunds`} />
        <Stat label="Average per subscriber / month" value={m.derived.arpu == null ? '—' : inr(m.derived.arpu)} />
      </div>

      <h3 className={styles.h}>Growth and engagement</h3>
      <div className={styles.grid}>
        <Stat label="Total users" value={num(m.users.total)} hint={`${num(m.users.new30d)} new in the last 30 days`} />
        <Stat label="Active: day / week / month" value={`${num(m.engagement.dau)} / ${num(m.engagement.wau)} / ${num(m.engagement.mau)}`} hint="By last sign-in" />
        <Stat label="Stickiness (daily ÷ monthly)" value={pct(m.derived.stickiness)} hint="Above 20% is healthy for streaming" />
        <Stat label="Cancelled, still active" value={num(m.subscriptions.cancelledPending)} hint={m.derived.churnRisk == null ? undefined : `${m.derived.churnRisk}% of subscribers will not renew`} />
      </div>

      <h3 className={styles.h}>Funnel</h3>
      <div className={styles.grid}>
        <Stat label="Activation" value={pct(m.derived.activationRate)} hint={`Watched within 7 days of signing up · ${m.cohorts.activation.size} people`} />
        <Stat label="Free → paid" value={pct(m.derived.paidConversion)} hint={`Signed up 30–180 days ago, ever paid · ${m.cohorts.conversion.size} people`} />
      </div>

      <h3 className={styles.h}>Sign-ups, last 30 days</h3>
      {days.length === 0 ? <p className={styles.sub}>No sign-ups in this period.</p> : (
        <div className={styles.bars} role="img" aria-label={`Sign-ups per day, peak ${max}`}>
          {days.map((d) => <span key={d.date} className={styles.bar} style={{ height: `${Math.max(6, (d.count / max) * 100)}%` }} title={`${d.date}: ${d.count}`} />)}
        </div>
      )}
    </div>
  )
}
