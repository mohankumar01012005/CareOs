import React, { useState } from 'react';
import { Link } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { useAuth } from '../../hooks/useAuth';
import { TermsConsent, TERMS_REQUIRED, TERMS_VERSION } from '../../pages/auth/components/TermsConsent';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';
import { PhoneCodeForm } from './PhoneCodeForm';

/** Sign in with number + SMS code. A new number is asked for a name first. onDone runs when signed in. */
export function PhoneLogin({ phone, fixed, onDone }) {
  const { setSession } = useAuth();
  const [newPhone, setNewPhone] = useState(null);

  const finish = async (data) => {
    setSession(data.tokens, data.user);
    await onDone();
  };

  if (newPhone) return <NameForm newPhone={newPhone} onCreated={finish} />;
  return (
    <PhoneCodeForm
      phone={phone}
      fixed={fixed}
      intro="We will send you a code by SMS. No password needed."
      submitLabel="Sign in"
      onSubmit={async (number, code) => {
        const data = await authApi.verifyPhoneCode(number, code);
        if (data.isNew) setNewPhone(data);
        else await finish(data);
      }}
    />
  );
}

function NameForm({ newPhone, onCreated }) {
  const [name, setName] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  const submit = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) return setError('Please write your name (at least 2 letters).');
    if (!agreed) return setError(TERMS_REQUIRED);
    setError('');
    setWorking(true);
    try {
      await onCreated(
        await authApi.registerWithPhone({
          signupToken: newPhone.signupToken,
          name: name.trim(),
          termsVersion: TERMS_VERSION,
        })
      );
    } catch (err) {
      setError(err.message || 'Could not create the account. Please try again.');
      setWorking(false);
    }
    return undefined;
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <h2 className="text-lg font-bold">You are new here. What is your name?</h2>
      {newPhone.hasEmailAccount && (
        <p className="p-3 rounded-xl bg-warning-container/20 border border-warning/30 text-sm">
          You may already have a CareOS account with your email. Sign in with it, then turn on phone login in Settings.
        </p>
      )}
      <Input
        id="new-name"
        label="Full name"
        autoComplete="name"
        maxLength={100}
        autoFocus
        value={name}
        onChange={(e) => setName(e.target.value)}
      />
      <TermsConsent checked={agreed} onChange={setAgreed} />
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      <Button type="submit" size="lg" isLoading={working} className="w-full">
        Create account
      </Button>
      <Link to="/login" reloadDocument className="block text-center text-sm font-bold text-primary hover:underline">
        I have an account with email
      </Link>
    </form>
  );
}
