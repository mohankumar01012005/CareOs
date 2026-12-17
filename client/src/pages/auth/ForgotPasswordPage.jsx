import React, { useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { useAuth } from '../../hooks/useAuth';
import { useCareCircle } from '../../hooks/useCareCircle';
import { useToast } from '../../hooks/useToast';
import { Input } from '../../components/ui/Input';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Icon } from '../../components/ui/Icon';

/** Forgot password: email → code from the email + new password → signed in. */
export function ForgotPasswordPage() {
  const navigate = useNavigate();
  const location = useLocation();
  const { setSession } = useAuth();
  const { refreshCircles } = useCareCircle();
  const toast = useToast();

  const [step, setStep] = useState('email');
  const [email, setEmail] = useState(location.state?.email || '');
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [isLoading, setIsLoading] = useState(false);
  const [errorMessage, setErrorMessage] = useState('');

  const run = async (action) => {
    setIsLoading(true);
    setErrorMessage('');
    try {
      await action();
    } catch (err) {
      setErrorMessage(err.message || 'Something went wrong. Please try again.');
    } finally {
      setIsLoading(false);
    }
  };

  const handleSendCode = (e) => {
    e.preventDefault();
    run(async () => {
      await authApi.forgotPassword(email.trim());
      setCode('');
      setStep('code');
    });
  };

  const handleReset = (e) => {
    e.preventDefault();
    run(async () => {
      const data = await authApi.resetPassword({ email: email.trim(), code: code.trim(), password });
      setSession(data.tokens, data.user);
      toast.success('Password changed.');
      const circles = await refreshCircles();
      navigate(circles?.length ? '/dashboard' : '/onboarding/create-circle', { replace: true });
    });
  };

  return (
    <Card variant="lowest" padding="lg" className="w-full shadow-lg">
      <div className="text-center mb-6">
        <h1 className="font-serif text-3xl font-bold text-on-surface tracking-tight">Forgot password</h1>
        <p className="text-sm text-on-surface-variant mt-1.5 leading-relaxed">
          {step === 'email'
            ? 'Enter your email. We will send you a code to make a new password.'
            : `If ${email.trim()} has a CareOS account, a 6-digit code is on its way. If you don't see it, look in Spam.`}
        </p>
      </div>

      {errorMessage && (
        <div
          role="alert"
          className="mb-5 p-3.5 rounded-xl bg-error-container text-on-error-container text-sm font-semibold flex items-center gap-2 border border-error/20"
        >
          <Icon name="error" size={18} className="shrink-0" />
          <span>{errorMessage}</span>
        </div>
      )}

      {step === 'email' ? (
        <form key="email" onSubmit={handleSendCode} className="space-y-4">
          <Input
            label="Email Address"
            type="email"
            name="email"
            placeholder="e.g. rahul@family.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            icon="mail"
            required
            autoComplete="email"
            autoFocus
          />
          <Button type="submit" variant="primary" size="lg" isLoading={isLoading} className="w-full text-base font-bold">
            Send code
          </Button>
        </form>
      ) : (
        <form key="code" onSubmit={handleReset} className="space-y-4">
          <Input
            label="Code from the email"
            name="code"
            inputMode="numeric"
            pattern="[0-9]{6}"
            title="6 numbers"
            maxLength={6}
            placeholder="6 numbers"
            value={code}
            onChange={(e) => setCode(e.target.value)}
            icon="pin"
            required
            autoComplete="one-time-code"
            autoFocus
          />
          <Input
            label="New Password"
            type={showPassword ? 'text' : 'password'}
            name="password"
            placeholder="8+ letters, with at least one number"
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            icon="lock"
            required
            minLength={8}
            autoComplete="new-password"
            iconRight={
              <button
                type="button"
                onClick={() => setShowPassword((prev) => !prev)}
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                className="p-1 text-outline hover:text-on-surface"
              >
                <Icon name={showPassword ? 'visibility_off' : 'visibility'} size={18} />
              </button>
            }
          />
          <Button type="submit" variant="primary" size="lg" isLoading={isLoading} className="w-full text-base font-bold">
            Save and sign in
          </Button>
          <button
            type="button"
            onClick={() => {
              setErrorMessage('');
              setStep('email');
            }}
            className="w-full min-h-11 text-sm font-bold text-primary hover:underline"
          >
            No code? Go back and send again
          </button>
        </form>
      )}

      <p className="mt-6 pt-6 border-t border-outline-variant/30 text-center text-sm">
        <Link to="/login" className="font-bold text-primary hover:underline">
          Back to sign in
        </Link>
      </p>
    </Card>
  );
}
