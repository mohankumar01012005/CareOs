import React, { useEffect, useState } from 'react';
import { authApi } from '../../api/auth.api';
import { indianMobile, showMobile } from '../../utils/phone';
import { Button } from '../ui/Button';
import { Input } from '../ui/Input';

/**
 * Phone number, then the 6-digit code from the SMS.
 * onSubmit(phone, code) does the work; if it throws, the message is shown under the code.
 */
export function PhoneCodeForm({ phone = '', fixed = false, intro, submitLabel, danger = false, onSubmit }) {
  const [typed, setTyped] = useState(showMobile(phone));
  const [sentTo, setSentTo] = useState(null);
  const [wait, setWait] = useState(0);
  const [code, setCode] = useState('');
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);

  // The server sends at most one code a minute.
  useEffect(() => {
    if (wait <= 0) return undefined;
    const timer = setTimeout(() => setWait(wait - 1), 1000);
    return () => clearTimeout(timer);
  }, [wait]);

  const run = async (work) => {
    setError('');
    setWorking(true);
    try {
      await work();
    } catch (err) {
      setError(err.message || 'Something went wrong. Please try again.');
    } finally {
      setWorking(false);
    }
  };

  const send = (number) => {
    if (!number) {
      setError('Please type a correct 10-digit mobile number.');
      return;
    }
    run(async () => {
      await authApi.sendPhoneCode(number);
      setSentTo(number);
      setCode('');
      setWait(60);
    });
  };

  const submit = (e) => {
    e.preventDefault();
    if (!sentTo) send(indianMobile(typed));
    else if (!/^\d{6}$/.test(code)) setError('Please type the 6 numbers of the code.');
    else run(() => onSubmit(sentTo, code));
  };

  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm text-on-surface-variant">
        {sentTo ? `We sent a 6-digit code by SMS to ${showMobile(sentTo)}.` : intro}
      </p>
      {sentTo ? (
        <Input
          key="code"
          id="sms-code"
          label="Code from the SMS"
          inputMode="numeric"
          autoComplete="one-time-code"
          maxLength={6}
          autoFocus
          value={code}
          onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          error={error || undefined}
        />
      ) : (
        <Input
          key="phone"
          id="login-phone"
          label="Mobile number"
          type="tel"
          autoComplete="tel"
          placeholder="10-digit number"
          icon="call"
          value={typed}
          disabled={fixed}
          onChange={(e) => setTyped(e.target.value)}
          error={error || undefined}
        />
      )}
      <Button type="submit" variant={sentTo && danger ? 'danger' : 'primary'} size="lg" isLoading={working} className="w-full">
        {sentTo ? submitLabel : 'Send code by SMS'}
      </Button>
      {sentTo && (
        <div className="flex flex-wrap justify-between gap-2">
          <Button type="button" variant="surface" disabled={wait > 0 || working} onClick={() => send(sentTo)}>
            {wait > 0 ? `Send again in ${wait}s` : 'Send code again'}
          </Button>
          {!fixed && (
            <Button
              type="button"
              variant="surface"
              disabled={working}
              onClick={() => {
                setError('');
                setSentTo(null);
              }}
            >
              Use a different number
            </Button>
          )}
        </div>
      )}
    </form>
  );
}
