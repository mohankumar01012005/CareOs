import React, { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import legal from '../../content/legal.json';

const SUPPORT_EMAIL = (import.meta.env.VITE_SUPPORT_EMAIL || '').trim();
const TABS = ['terms', 'privacy'];

/**
 * Public Terms & Privacy page (/terms and /privacy), also the link for the Play Store.
 * The text comes from the mobile app: run `npm run legal:export` there instead of editing legal.json.
 */
export function LegalPage({ tab }) {
  const [lang, setLang] = useState('en');
  const text = legal[lang];
  const { intro, ...sections } = text[tab];
  const date = new Date(`${legal.version}T00:00:00`).toLocaleDateString(lang === 'hi' ? 'hi-IN' : 'en-IN', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });

  useEffect(() => {
    const before = document.title;
    document.title = `${text.title} | CareOS`;
    return () => {
      document.title = before;
    };
  }, [text.title]);

  const pill = (on) =>
    `min-h-12 px-4 flex-1 flex items-center justify-center rounded-xl text-base font-bold ${
      on ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container'
    }`;

  return (
    <div className="min-h-screen bg-surface text-on-surface" lang={lang}>
      <div className="max-w-2xl mx-auto p-4 sm:p-8 space-y-5">
        <header className="flex items-center justify-between gap-3">
          <Link to="/" className="font-serif text-2xl font-bold text-primary">
            CareOS
          </Link>
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            className="min-h-12 px-4 rounded-xl border border-outline-variant text-base font-bold text-primary"
          >
            {lang === 'en' ? 'हिन्दी' : 'English'}
          </button>
        </header>

        <h1 className="font-serif text-3xl font-bold">{text.title}</h1>

        <nav className="flex gap-1 p-1 rounded-2xl bg-surface-container-low">
          {TABS.map((key) => (
            <Link key={key} to={`/${key}`} replace aria-current={key === tab ? 'page' : undefined} className={pill(key === tab)}>
              {key === 'terms' ? text.tabTerms : text.tabPrivacy}
            </Link>
          ))}
        </nav>

        <p className="text-base text-on-surface-variant">{intro}</p>

        <div className="rounded-2xl border border-outline-variant/40 bg-surface-container-lowest divide-y divide-outline-variant/30">
          {Object.entries(sections).map(([key, section]) => (
            <section key={key} className="p-5 space-y-1.5">
              <h2 className="text-lg font-bold">{section.title}</h2>
              <p className="text-base leading-relaxed text-on-surface-variant">{section.text}</p>
            </section>
          ))}
        </div>

        {SUPPORT_EMAIL && (
          <a href={`mailto:${SUPPORT_EMAIL}`} className="inline-flex min-h-12 items-center text-base font-bold text-primary underline">
            {text.contact}
          </a>
        )}
        <p className="text-sm text-on-surface-variant">{text.updated.replace('{{date}}', date)}</p>
      </div>
    </div>
  );
}
