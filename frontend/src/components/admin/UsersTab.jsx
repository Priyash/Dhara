import { useCallback, useEffect, useRef, useState } from 'react'
import { Search, X, Loader2, Crown, ShieldOff, ChevronLeft, ChevronRight } from 'lucide-react'
import { listAdminUsers, getAdminUser, updateAdminUserSubscription } from '../../services/api'
import styles from './UsersTab.module.css'

const fmtDate = (d) => (d ? new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : '—')
const fmtMoney = (paise, cur = 'INR') => (paise == null ? '—' : new Intl.NumberFormat('en-IN', { style: 'currency', currency: cur }).format(paise / 100))

function statusOf(u) {
  const now = Date.now()
  if (u.subscriptionStatus === 'active' && u.subscriptionExpiresAt && new Date(u.subscriptionExpiresAt) > now) {
    return u.subscriptionCancelledAt ? { label: 'Cancelled · until ' + fmtDate(u.subscriptionExpiresAt), tone: 'warn' } : { label: 'Active', tone: 'ok' }
  }
  if (u.subscriptionStatus === 'trial') return { label: 'Trial', tone: 'info' }
  if (u.subscriptionStatus === 'grace') return { label: 'Payment issue', tone: 'bad' }
  return { label: 'Free', tone: 'muted' }
}

export default function UsersTab({ showToast }) {
  const [q, setQ]             = useState('')
  const [query, setQuery]     = useState('')
  const [page, setPage]       = useState(1)
  const [data, setData]       = useState({ users: [], total: 0, pages: 1 })
  const [loading, setLoading] = useState(true)
  const [error, setError]     = useState('')
  const [openId, setOpenId]   = useState(null)
  const reqRef = useRef(0)

  const load = useCallback(async (nextQuery, nextPage) => {
    const ticket = ++reqRef.current
    setLoading(true); setError('')
    try {
      const res = await listAdminUsers({ q: nextQuery, page: nextPage })
      if (ticket === reqRef.current) setData({ users: [], total: 0, pages: 1, ...res, users: Array.isArray(res?.users) ? res.users : [] })
    } catch (e) {
      if (ticket === reqRef.current) setError(e?.message || 'Could not load users')
    } finally {
      if (ticket === reqRef.current) setLoading(false)
    }
  }, [])

  useEffect(() => { load(query, page) }, [load, query, page])

  const submitSearch = (e) => { e.preventDefault(); setPage(1); setQuery(q.trim()) }

  return (
    <section className={styles.wrap} aria-label="Users">
      <form className={styles.searchRow} onSubmit={submitSearch} role="search">
        <div className={styles.searchBox}>
          <Search size={15} aria-hidden="true" />
          <input
            className={styles.searchInput}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search by email or name"
            aria-label="Search users"
            maxLength={80}
          />
          {q && <button type="button" className={styles.clearBtn} onClick={() => { setQ(''); setQuery(''); setPage(1) }} aria-label="Clear search"><X size={14} /></button>}
        </div>
        <button className={styles.primaryBtn} type="submit">Search</button>
        <span className={styles.count}>{loading ? '…' : `${data.total} user${data.total === 1 ? '' : 's'}`}</span>
      </form>

      {error && <div className={styles.error} role="alert">{error} <button className={styles.linkBtn} onClick={() => load(query, page)}>Retry</button></div>}

      <div className={styles.table} role="table" aria-label="Users">
        <div className={`${styles.row} ${styles.head}`} role="row">
          <span role="columnheader">User</span><span role="columnheader">Subscription</span><span role="columnheader">Expires</span><span role="columnheader">Joined</span><span role="columnheader">Last seen</span>
        </div>
        {loading && !data.users.length ? (
          <div className={styles.empty}><Loader2 size={18} className={styles.spin} /> Loading…</div>
        ) : data.users.length === 0 ? (
          <div className={styles.empty}>{query ? `No one matches “${query}”.` : 'No users yet.'}</div>
        ) : data.users.map((u) => {
          const st = statusOf(u)
          return (
            <button key={u._id} className={`${styles.row} ${styles.userRow}`} role="row" onClick={() => setOpenId(u._id)}>
              <span className={styles.who}>
                <strong>{u.displayName || u.email}</strong>
                <em>{u.displayName ? u.email : ''}{u.isCreator ? ' · creator' : ''}{u.emailVerified ? '' : ' · unverified'}</em>
              </span>
              <span><i className={`${styles.pill} ${styles[st.tone]}`}>{st.label}</i>{u.subscriptionPlan ? <small className={styles.plan}>{u.subscriptionPlan}</small> : null}</span>
              <span>{fmtDate(u.subscriptionExpiresAt)}</span>
              <span>{fmtDate(u.createdAt)}</span>
              <span>{fmtDate(u.lastLoginAt)}</span>
            </button>
          )
        })}
      </div>

      {data.pages > 1 && (
        <div className={styles.pager}>
          <button className={styles.ghostBtn} disabled={page <= 1 || loading} onClick={() => setPage((p) => p - 1)}><ChevronLeft size={14} /> Previous</button>
          <span>Page {page} of {data.pages}</span>
          <button className={styles.ghostBtn} disabled={page >= data.pages || loading} onClick={() => setPage((p) => p + 1)}>Next <ChevronRight size={14} /></button>
        </div>
      )}

      {openId && <UserDrawer id={openId} onClose={() => setOpenId(null)} onChanged={() => load(query, page)} showToast={showToast} />}
    </section>
  )
}

function UserDrawer({ id, onClose, onChanged, showToast }) {
  const [info, setInfo]       = useState(null)
  const [error, setError]     = useState('')
  const [days, setDays]       = useState(30)
  const [plan, setPlan]       = useState('monthly')
  const [reason, setReason]   = useState('')
  const [busy, setBusy]       = useState(false)
  const [confirmRevoke, setConfirmRevoke] = useState(false)

  const refresh = useCallback(async () => {
    try { setInfo(await getAdminUser(id)); setError('') }
    catch (e) { setError(e?.message || 'Could not load this user') }
  }, [id])
  useEffect(() => { refresh() }, [refresh])

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const act = async (body, okMsg) => {
    if (!reason.trim()) { setError('Please give a reason — it is saved in the audit log.'); return }
    setBusy(true); setError('')
    try {
      await updateAdminUserSubscription(id, { ...body, reason: reason.trim() })
      showToast?.({ type: 'success', message: okMsg })
      setReason(''); setConfirmRevoke(false)
      await refresh(); onChanged?.()
    } catch (e) {
      setError(e?.message || 'That did not work')
    } finally { setBusy(false) }
  }

  const u = info?.user
  const st = u ? statusOf(u) : null
  const daysOk = Number.isInteger(Number(days)) && Number(days) >= 1 && Number(days) <= 366

  return (
    <div className={styles.backdrop} onClick={onClose}>
      <aside className={styles.drawer} role="dialog" aria-modal="true" aria-label="User details" onClick={(e) => e.stopPropagation()}>
        <header className={styles.drawerHead}>
          <div>
            <h3>{u ? (u.displayName || u.email) : 'User'}</h3>
            {u && <p>{u.email}</p>}
          </div>
          <button className={styles.clearBtn} onClick={onClose} aria-label="Close"><X size={16} /></button>
        </header>

        {!info && !error && <div className={styles.empty}><Loader2 size={18} className={styles.spin} /> Loading…</div>}
        {error && <div className={styles.error} role="alert">{error}</div>}

        {u && (
          <>
            <dl className={styles.facts}>
              <div><dt>Status</dt><dd><i className={`${styles.pill} ${styles[st.tone]}`}>{st.label}</i></dd></div>
              <div><dt>Plan</dt><dd>{u.subscriptionPlan || '—'}</dd></div>
              <div><dt>Access until</dt><dd>{fmtDate(u.subscriptionExpiresAt || u.graceEndsAt || u.trialEndsAt)}</dd></div>
              <div><dt>Joined</dt><dd>{fmtDate(u.createdAt)}</dd></div>
              <div><dt>Email</dt><dd>{u.emailVerified ? 'Verified' : 'Not verified'}</dd></div>
              <div><dt>Creator</dt><dd>{u.isCreator ? u.creatorStatus : 'No'}</dd></div>
            </dl>

            <div className={styles.block}>
              <h4><Crown size={14} /> Access</h4>
              <label className={styles.field}>Reason <span>(saved in the audit log)</span>
                <input className={styles.input} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Charged on 12 Dec, payment didn't activate" maxLength={300} />
              </label>
              <div className={styles.grantRow}>
                <label className={styles.field}>Days
                  <input className={styles.input} type="number" min="1" max="366" value={days} onChange={(e) => setDays(e.target.value)} />
                </label>
                <label className={styles.field}>Plan
                  <select className={styles.input} value={plan} onChange={(e) => setPlan(e.target.value)}>
                    <option value="monthly">Monthly</option><option value="annual">Annual</option><option value="family">Family</option>
                  </select>
                </label>
                <button className={styles.primaryBtn} disabled={busy || !daysOk} onClick={() => act({ action: 'grant', days: Number(days), plan }, `Added ${days} days`)}>
                  {busy ? <Loader2 size={14} className={styles.spin} /> : null} Add {daysOk ? days : '…'} days
                </button>
              </div>
              {!confirmRevoke ? (
                <button className={styles.dangerBtn} disabled={busy || st.tone === 'muted'} onClick={() => setConfirmRevoke(true)}>
                  <ShieldOff size={14} /> Revoke access
                </button>
              ) : (
                <div className={styles.confirm}>
                  <span>End this person's access now?</span>
                  <button className={styles.dangerBtn} disabled={busy} onClick={() => act({ action: 'revoke' }, 'Access revoked')}>Yes, revoke</button>
                  <button className={styles.ghostBtn} onClick={() => setConfirmRevoke(false)}>Keep</button>
                </div>
              )}
            </div>

            <div className={styles.block}>
              <h4>Payments</h4>
              {info.transactions.length === 0 ? <p className={styles.muted}>No payments.</p> : (
                <table className={styles.mini}>
                  <thead><tr><th>Date</th><th>Plan</th><th>Amount</th><th>Status</th></tr></thead>
                  <tbody>{info.transactions.map((t) => (
                    <tr key={t._id} title={t.failureReason || t.paymentId || t.orderId}>
                      <td>{fmtDate(t.createdAt)}</td><td>{t.planSnapshot?.label || t.plan}</td><td>{fmtMoney(t.amount, t.currency)}</td>
                      <td><i className={`${styles.pill} ${t.status === 'paid' ? styles.ok : t.status === 'failed' ? styles.bad : styles.muted}`}>{t.status}</i></td>
                    </tr>))}</tbody>
                </table>
              )}
            </div>

            {info.actions.length > 0 && (
              <div className={styles.block}>
                <h4>Admin history</h4>
                <ul className={styles.history}>{info.actions.map((a) => (
                  <li key={a._id}><strong>{a.action.replace(/_/g, ' ')}</strong> · {a.adminEmail} · {fmtDate(a.createdAt)}{a.metadata?.reason ? <em> — {a.metadata.reason}</em> : null}</li>
                ))}</ul>
              </div>
            )}
          </>
        )}
      </aside>
    </div>
  )
}
