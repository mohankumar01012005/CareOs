import React, { useState } from 'react';
import { useSmsOptions } from '../../hooks/usePhoneLoginAvailable';
import { openSocialLogin, PROVIDER_NAMES } from '../../utils/socialLogin';
import { Button } from '../ui/Button';

/** "Continue with Google" and "Continue with Facebook", as far as the server offers them. */
export function SocialButtons({ from, className = '' }) {
  const options = useSmsOptions();
  const offered = Object.keys(PROVIDER_NAMES).filter((provider) => options[`${provider}Login`]);
  if (!offered.length) return null;
  return (
    <div className={`space-y-3 ${className}`}>
      {offered.map((provider) => (
        <SocialButton key={provider} provider={provider} from={from} />
      ))}
    </div>
  );
}

/** One of them, without asking the server first (the account already uses it). */
export function SocialButton({ provider, purpose = 'login', from }) {
  const name = PROVIDER_NAMES[provider];
  const [working, setWorking] = useState(false);
  const [error, setError] = useState('');

  const open = async () => {
    setError('');
    setWorking(true);
    try {
      await openSocialLogin(provider, purpose, from);
    } catch (err) {
      setError(err.message || `${name} sign in did not work. Please try again.`);
      setWorking(false);
    }
  };

  return (
    <div>
      <Button type="button" variant="outline" size="lg" className="w-full" isLoading={working} onClick={open}>
        <span className="inline-flex items-center gap-2">
          {provider === 'google' ? <GoogleLogo /> : <FacebookLogo />}
          Continue with {name}
        </span>
      </Button>
      {error && (
        <p role="alert" className="mt-2 text-sm text-error">
          {error}
        </p>
      )}
    </div>
  );
}

function GoogleLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#4285F4" d="M22.56 12.25c0-.78-.07-1.53-.2-2.25H12v4.26h5.92a5.06 5.06 0 0 1-2.2 3.32v2.77h3.57c2.08-1.92 3.27-4.74 3.27-8.1z" />
      <path fill="#34A853" d="M12 23c2.97 0 5.46-.98 7.28-2.66l-3.57-2.77c-.98.66-2.23 1.06-3.71 1.06-2.86 0-5.29-1.93-6.16-4.53H2.18v2.84C3.99 20.53 7.7 23 12 23z" />
      <path fill="#FBBC05" d="M5.84 14.09a6.6 6.6 0 0 1 0-4.18V7.07H2.18a11 11 0 0 0 0 9.86l3.66-2.84z" />
      <path fill="#EA4335" d="M12 5.38c1.62 0 3.06.56 4.21 1.64l3.15-3.15C17.45 2.09 14.97 1 12 1 7.7 1 3.99 3.47 2.18 7.07l3.66 2.84c.87-2.6 3.3-4.53 6.16-4.53z" />
    </svg>
  );
}

function FacebookLogo() {
  return (
    <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true">
      <path fill="#1877F2" d="M24 12.07C24 5.4 18.63 0 12 0S0 5.4 0 12.07C0 18.1 4.39 23.1 10.13 24v-8.44H7.08v-3.49h3.05V9.41c0-3.02 1.79-4.69 4.53-4.69 1.31 0 2.68.24 2.68.24v2.97h-1.51c-1.49 0-1.96.93-1.96 1.89v2.25h3.33l-.53 3.49h-2.8V24C19.61 23.1 24 18.1 24 12.07z" />
    </svg>
  );
}
