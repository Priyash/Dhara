import { useEffect } from 'react'
import { Link, useParams, Navigate } from 'react-router-dom'
import styles from './Info.module.css'

// Plain-language DRAFT policies. They describe how the service works today, but they are
// not legal advice — have a lawyer review them (and fill in the operator details) before
// going live with real payments.
const PAGES = {
  about: {
    title: 'About Dhara',
    intro: 'Dhara is a streaming home for Bengali films, series and short clips.',
    sections: [
      ['What we do', 'We bring Bengali stories — from classics to new voices — to one place you can watch on your phone, laptop or TV, with subtitles.'],
      ['Free and Premium', 'Some titles are free to watch. Premium unlocks the full catalogue. You can start with a free trial where offered and cancel whenever you like.'],
      ['Get in touch', 'Questions, feedback or a title you want to see? Write to support@dhara.example and we will reply as soon as we can.'],
    ],
  },
  terms: {
    title: 'Terms of Use',
    draft: true,
    intro: 'By creating an account or watching on Dhara you agree to these terms.',
    sections: [
      ['Your account', 'You are responsible for your login and for activity on your account. Share it only within your household. We may suspend accounts used to share or resell access.'],
      ['Using the service', 'Dhara is for personal, non-commercial viewing. Do not copy, record, download or redistribute content, or try to bypass playback protection.'],
      ['Premium plans', 'Premium plans are billed in Indian Rupees through Razorpay. Prices are shown before you pay. A plan gives access for the period you paid for; it renews only if you chose a recurring plan.'],
      ['Content', 'Titles can be added or removed as licences change. We do not promise that any particular title will always be available.'],
      ['Changes and contact', 'We may update these terms; continuing to use Dhara after a change means you accept it. Contact support@dhara.example with any question.'],
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    draft: true,
    intro: 'What we collect, why, and the choices you have.',
    sections: [
      ['What we collect', 'Your email and name, what you watch and where you stopped (so we can resume it), your plan and payment status, and basic device and error information.'],
      ['Payments', 'Payments are handled by Razorpay. We never see or store your card or UPI details; we keep only the payment reference and status.'],
      ['How we use it', 'To run your account, remember your progress, provide support, prevent abuse and improve the service. We do not sell your personal data.'],
      ['Who else sees it', 'Service providers who help us run Dhara (sign-in, video delivery, hosting, payments), and authorities where the law requires.'],
      ['Your choices', 'You can ask to see, correct or delete your data by writing to support@dhara.example.'],
    ],
  },
  refunds: {
    title: 'Refunds and Cancellation',
    draft: true,
    intro: 'How cancelling and refunds work.',
    sections: [
      ['Cancel any time', 'Cancel from your Profile page. If you have paid for a period, you keep Premium until it ends and it will not renew. Trials end immediately on cancellation.'],
      ['Refunds', 'Because access starts as soon as you pay, payments are generally non-refundable. If you were charged twice, or charged and not given access, tell us within 7 days and we will fix it or refund the extra charge.'],
      ['How refunds are paid', 'Approved refunds go back to the original payment method and usually take 5–7 working days to appear.'],
      ['Contact', 'Write to support@dhara.example with your account email and the payment reference.'],
    ],
  },
  help: {
    title: 'Help',
    intro: 'Quick answers to common problems.',
    sections: [
      ['I paid but Premium is not on', 'Do not pay again. Reload the page; confirmation can take a few minutes. If it is still off, email support@dhara.example with your payment reference.'],
      ['Video will not play or keeps buffering', 'Check your connection, then try a lower quality from the player settings. Reloading the page often clears a stuck stream. Only one device can stream per account at a time.'],
      ['I forgot my password', 'On the sign-in screen, enter your email and tap “Forgot password?”. We will email you a reset link.'],
      ['How do I cancel?', 'Open Profile, then Manage subscription. You keep access until the period you paid for ends.'],
      ['Still stuck?', 'Email support@dhara.example and tell us what you were watching and on which device.'],
    ],
  },
}

export default function Info() {
  const { slug } = useParams()
  const page = PAGES[slug]

  useEffect(() => {
    if (!page) return
    const prev = document.title
    document.title = `${page.title} · Dhara`
    window.scrollTo(0, 0)
    return () => { document.title = prev }
  }, [page])

  if (!page) return <Navigate to="/404" replace />

  return (
    <main className={styles.page}>
      <article className={styles.card}>
        <h1 className={styles.title}>{page.title}</h1>
        {page.draft && (
          <p className={styles.draft} role="note">Draft for review — not yet checked by a lawyer.</p>
        )}
        <p className={styles.intro}>{page.intro}</p>
        {page.sections.map(([h, body]) => (
          <section key={h} className={styles.section}>
            <h2>{h}</h2>
            <p>{body}</p>
          </section>
        ))}
        <nav className={styles.more} aria-label="More information">
          {Object.entries(PAGES).filter(([k]) => k !== slug).map(([k, v]) => (
            <Link key={k} to={`/info/${k}`}>{v.title}</Link>
          ))}
        </nav>
      </article>
    </main>
  )
}
