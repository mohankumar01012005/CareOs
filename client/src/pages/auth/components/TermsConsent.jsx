import React from 'react';
import legal from '../../../content/legal.json';

/** Saved with the new account, so we know which text the person agreed to. */
export const TERMS_VERSION = legal.version;
export const TERMS_REQUIRED = 'Please agree to the Terms & Privacy Policy to continue.';

/** "I agree" tick box. The links open in a new tab, so what was typed in the form stays. */
export function TermsConsent({ checked, onChange }) {
  const link = (to, label) => (
    <a href={to} target="_blank" rel="noopener noreferrer" className="font-bold text-primary underline">
      {label}
    </a>
  );
  return (
    <div className="flex items-start gap-3 py-2">
      <input
        id="agree-terms"
        type="checkbox"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
        className="mt-0.5 w-5 h-5 shrink-0 accent-primary"
      />
      <label htmlFor="agree-terms" className="text-sm text-on-surface leading-relaxed">
        I agree to the {link('/terms', 'Terms')} and {link('/privacy', 'Privacy Policy')}
      </label>
    </div>
  );
}
