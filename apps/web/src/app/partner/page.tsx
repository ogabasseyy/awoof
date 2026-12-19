import Link from 'next/link';
import { ArrowRight, ArrowUpRight, BadgeCheck, Cable, GraduationCap } from 'lucide-react';
import PublicShell from '@/components/public/PublicShell';
import { buildPublicMetadata } from '@/lib/public-metadata';
import { publicPageMetadata } from '@/content/public/page-metadata';
import { merchantSteps, partnerIntro, universityBody } from '@/content/public/partners';
import styles from './partner.module.css';

export const metadata = buildPublicMetadata(publicPageMetadata['/partner']);

function SampleReceipt() {
  return (
    <figure className={styles.art}>
      <div className={styles.ticket}>
        <figcaption>Example checkout <span>01 / NGN</span></figcaption>
        <div className={styles.item}>
          <Cable size={54} strokeWidth={1.6} aria-hidden />
          <div>USB cable<small>Quantity 1</small></div>
        </div>
        <dl>
          <div><dt>Regular price</dt><dd>₦1,000</dd></div>
          <div><dt>Student discount</dt><dd>−₦200</dd></div>
          <div><dt>Student price</dt><dd>₦800</dd></div>
        </dl>
        <div className={styles.barcode} aria-hidden />
        <div className={styles.stamp} aria-hidden><BadgeCheck size={29} />20% off</div>
      </div>
    </figure>
  );
}

export default function PartnerPage() {
  return (
    <PublicShell>
      <div className={styles.page}>
        <section className={styles.hero} aria-labelledby="trial">
          <div>
            <span className={styles.label}>Awoof for businesses</span>
            <h1 id="trial">Offer a better price <em>for students.</em></h1>
            <p>{partnerIntro}</p>
            <div className={styles.actions}>
              <Link href="/developers#quickstart">Try a sample checkout <ArrowRight size={18} aria-hidden /></Link>
              <Link href="/developers#connected-test">Plan a connected test <ArrowUpRight size={17} aria-hidden /></Link>
            </div>
          </div>
          <SampleReceipt />
        </section>
        <section className={styles.process} aria-labelledby="merchant-journey">
          <div>
            <span className={styles.label}>Merchant guide</span>
            <h2 id="merchant-journey">How partnering works</h2>
            <p>Start with one product. Agree who funds the discount, how many people can use it and what happens on a return.</p>
            <Link href="/developers">Developer guide <ArrowRight size={17} aria-hidden /></Link>
          </div>
          <ol>
            {merchantSteps.map((step) => (
              <li key={step.title}><h3>{step.title}</h3><p>{step.body}</p></li>
            ))}
          </ol>
        </section>
        <section className={styles.account} aria-labelledby="account-title">
          <div><h2 id="account-title">Set up your offer</h2><p>Registration alone doesn’t activate a live discount.</p></div>
          <nav aria-label="Merchant account" className={styles.actions}>
            <Link href="/auth/vendor/register">Create a business account <ArrowRight size={17} aria-hidden /></Link>
            <Link href="/auth/vendor/login">Sign in to your dashboard</Link>
          </nav>
        </section>
        <section className={styles.resources} aria-labelledby="connection-options">
          <div>
            <h2 id="connection-options">Choose how to participate</h2>
            <p>List an offer for students to discover, or integrate a hosted eligibility check into your checkout. A listing alone does not confirm eligibility.</p>
            <Link href="/developers#connections">Compare options <ArrowRight size={16} aria-hidden /></Link>
          </div>
          <div>
            <h2 id="partner-legal">Partner legal documents</h2>
            <p>Business use requires an accepted order. Sharing personal data also requires a completed data protection schedule and annexes.</p>
            <nav aria-label="Partner legal documents">
              <Link href="/legal/merchant-terms">Merchant partnership terms <ArrowUpRight size={16} aria-hidden /></Link>
              <Link href="/legal/data-protection">Partner data-protection schedule <ArrowUpRight size={16} aria-hidden /></Link>
            </nav>
          </div>
        </section>
        <section aria-labelledby="universities-heading" id="universities" className={styles.schools}>
          <GraduationCap aria-hidden size={38} />
          <div>
            <h2 id="universities-heading">For universities</h2>
            {universityBody.map((paragraph) => <p key={paragraph}>{paragraph}</p>)}
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
