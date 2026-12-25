import React, { useEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { GoogleButton } from '../../components/auth/GoogleButton';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { useAuth } from '../../hooks/useAuth';
import { useCareCircle } from '../../hooks/useCareCircle';
import { forgetGoogle, startedGoogle } from '../../utils/google';
import { TermsConsent, TERMS_REQUIRED, TERMS_VERSION } from './components/TermsConsent';

/** Google's page comes back here: signs in, or asks for the one thing that is still missing. */
export function GoogleLoginPage() {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { setSession, logout } = useAuth();
  const { refreshCircles } = useCareCircle();
  const [started] = useState(startedGoogle);
  const ticket = params.get('ticket');
  const proof = { ticket, secret: started?.secret };
  const deleting = started?.purpose === 'delete';
  const [step, setStep] = useState(null);
  const [error, setError] = useState(() => {
    if (params.get('error') === 'cancelled') return 'Google sign in was cancelled.';
    if (!ticket) return 'Google sign in did not work. Please try again.';
    return started ? '' : 'That took too long. Please try Google sign in again.';
  });

  const answered = async (data) => {
    if (data.next) {
      setStep(data);
      return;
    }
    forgetGoogle();
    setSession(data.tokens, data.user);
    const circles = await refreshCircles();
    navigate(started.from || (circles?.length ? '/dashboard' : '/onboarding/create-circle'), { replace: true });
  };

  const asked = useRef(false);
  useEffect(() => {
    if (asked.current || error || deleting) return;
    asked.current = true;
    authApi.exchangeGoogle(proof).then(answered).catch((err) => setError(err.message));
    // Once, when the page opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const remove = async () => {
    await authApi.deleteAccount({ googleTicket: ticket, googleSecret: started.secret });
    forgetGoogle();
    await logout();
    navigate('/login', { replace: true });
  };

  return (
    <Card variant="lowest" padding="lg" className="w-full shadow-lg space-y-4">
      <h1 className="font-serif text-2xl font-bold text-center">Continue with Google</h1>
      {error ? (
        <>
          <p role="alert" className="text-sm text-error text-center">
            {error}
          </p>
          <GoogleButton always purpose={started?.purpose} from={started?.from} />
          <Link to={deleting ? '/settings' : '/login'} className="block py-2 text-center text-sm font-bold text-primary hover:underline">
            {deleting ? 'Back to Settings' : 'Back to sign in'}
          </Link>
        </>
      ) : deleting ? (
        <DeleteForm onDelete={remove} />
      ) : step?.next === 'register' ? (
        <NewPersonForm step={step} onSubmit={async (input) => answered(await authApi.registerWithGoogle({ ...proof, ...input }))} />
      ) : step?.next === 'link' ? (
        <ConnectForm email={step.email} onSubmit={async (password) => answered(await authApi.linkGoogle({ ...proof, password }))} />
      ) : (
        <LoadingSpinner text="Checking your Google sign in..." />
      )}
    </Card>
  );
}

/** Runs a form's action: button busy, and the message when it fails. */
function useAction(action) {
  const [error, setError] = useState('');
  const [working, setWorking] = useState(false);
  const run = async (...args) => {
    setError('');
    setWorking(true);
    try {
      await action(...args);
    } catch (err) {
      setError(err.message || 'Could not complete this. Please try again.');
      setWorking(false);
    }
  };
  return { error, setError, working, run };
}

const Problem = ({ text }) =>
  text ? (
    <p role="alert" className="text-sm text-error">
      {text}
    </p>
  ) : null;

function NewPersonForm({ step, onSubmit }) {
  const [name, setName] = useState(step.name);
  const [agreed, setAgreed] = useState(false);
  const { error, setError, working, run } = useAction(onSubmit);
  const submit = (e) => {
    e.preventDefault();
    if (name.trim().length < 2) setError('Please write your name (at least 2 letters).');
    else if (!agreed) setError(TERMS_REQUIRED);
    else run({ name: name.trim(), termsVersion: TERMS_VERSION });
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm">You are new here. Please check your name. Your email is {step.email}.</p>
      <Input id="google-name" label="Full name" autoComplete="name" maxLength={100} value={name} onChange={(e) => setName(e.target.value)} />
      <TermsConsent checked={agreed} onChange={setAgreed} />
      <Problem text={error} />
      <Button type="submit" size="lg" isLoading={working} className="w-full">
        Create account
      </Button>
    </form>
  );
}

function ConnectForm({ email, onSubmit }) {
  const [password, setPassword] = useState('');
  const { error, setError, working, run } = useAction(onSubmit);
  const submit = (e) => {
    e.preventDefault();
    if (password) run(password);
    else setError('Please type your password.');
  };
  return (
    <form onSubmit={submit} className="space-y-4" noValidate>
      <p className="text-sm">
        You already have a CareOS account. Type your CareOS password for {email} once. After that, Google is enough.
      </p>
      <Input
        id="google-password"
        label="Password"
        type="password"
        autoComplete="current-password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
      />
      <Problem text={error} />
      <Button type="submit" size="lg" isLoading={working} className="w-full">
        Sign in
      </Button>
      <Link to="/forgot-password" state={{ email }} className="block py-2 text-center text-sm font-bold text-primary hover:underline">
        Forgot password?
      </Link>
    </form>
  );
}

function DeleteForm({ onDelete }) {
  const { error, working, run } = useAction(onDelete);
  return (
    <div className="space-y-4">
      <p className="text-sm">Delete your CareOS account? This cannot be undone.</p>
      <Problem text={error} />
      <Button variant="danger" size="lg" isLoading={working} className="w-full" onClick={() => run()}>
        Delete forever
      </Button>
      <Link to="/settings" className="block py-2 text-center text-sm font-bold text-primary hover:underline">
        Back to Settings
      </Link>
    </div>
  );
}
