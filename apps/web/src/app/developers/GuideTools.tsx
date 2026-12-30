'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronDown, Copy, ListTree, Terminal } from 'lucide-react';
import styles from './guide.module.css';

const groups = [
  ['Getting started', [
    ['verification-only', 'Verify without payments'], ['quickstart', 'Sample checkout'], ['downloads', 'Downloads and tests'],
    ['connected-test', 'Connect your server'], ['checkout-checks', 'Stop or retry'],
  ]],
  ['Integration', [
    ['setup', 'Account setup'], ['hosted-checkout', 'Hosted checkout'],
    ['payment', 'Payments'], ['operations', 'Reconciliation'], ['release', 'Launch checklist'],
  ]],
  ['API reference', [
    ['dev-section-0', 'Create a claim session'], ['dev-section-1', 'Exchange a code'],
    ['dev-section-2', 'Report a transaction'], ['dev-section-3', 'Student assertions'],
  ]],
  ['More', [
    ['widget-pilot', 'Widget pilot'], ['connections', 'Partner connection options'],
    ['separations', 'Student protections'], ['industry-benefits', 'Industry preview'],
  ]],
] as const;

const firstSection = groups[0][1][0][0];

export function Contents() {
  const [open, setOpen] = useState(false);
  const [current, setCurrent] = useState<string>(firstSection);
  useEffect(() => {
    const sections = groups.flatMap(([, links]) => links.map(([id]) => document.getElementById(id)));
    const update = () => {
      const active = sections.filter(el => el && el.getBoundingClientRect().top <= 130).pop();
      setCurrent(active?.id ?? firstSection);
    };
    update();
    window.addEventListener('scroll', update, { passive: true });
    return () => window.removeEventListener('scroll', update);
  }, []);
  return (
    <nav aria-label="Guide sections" className={styles.index}>
      <button type="button" aria-expanded={open} aria-controls="guide-menu" onClick={() => setOpen(!open)}>
        <ListTree aria-hidden size={18} /> On this page <ChevronDown aria-hidden size={16} />
      </button>
      <div id="guide-menu" data-open={open}>
        {groups.map(([name, links]) => (
          <div key={name}>
            <p>{name}</p>
            {links.map(([id, label]) => (
              <a key={id} href={`#${id}`} aria-current={current === id ? 'location' : undefined}
                onClick={() => setOpen(false)}>{label}</a>
            ))}
          </div>
        ))}
      </div>
    </nav>
  );
}

export function Command({ text, label, action, title = 'Terminal' }: { text: string; label: string; action: string; title?: string }) {
  const [status, setStatus] = useState('');
  useEffect(() => {
    if (!status) return;
    const timeout = window.setTimeout(() => setStatus(''), 3000);
    return () => window.clearTimeout(timeout);
  }, [status]);
  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setStatus('Copied');
    } catch {
      setStatus('Select and copy manually');
    }
  }
  return (
    <div className={styles.command}>
      <div><Terminal size={17} aria-hidden /> {title}
        <button type="button" onClick={copy} aria-label={`Copy ${action}`}>
          {status === 'Copied' ? <Check size={15} aria-hidden /> : <Copy size={15} aria-hidden />}
          <span role="status">{status || 'Copy'}</span>
        </button>
      </div>
      <pre tabIndex={0} aria-label={label}>{text}</pre>
    </div>
  );
}
