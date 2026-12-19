import React, { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { authApi } from '../../api/auth.api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { Input } from '../../components/ui/Input';
import { ROLE_LABELS } from '../../constants/roles';
import { useAuth } from '../../hooks/useAuth';
import { useCareCircle } from '../../hooks/useCareCircle';
import { useToast } from '../../hooks/useToast';
import { DeleteAccountModal } from './DeleteAccountModal';
import { PhoneLoginCard } from './PhoneLoginCard';
import { PhotoCard } from './PhotoCard';
import { SmsReminderCard } from './SmsReminderCard';
import { WeeklyEmailCard } from './WeeklyEmailCard';

/** My name and phone, the families I am in, password help, terms, and deleting my account. */
export function SettingsPage() {
  const navigate = useNavigate();
  const toast = useToast();
  const { user, setSession, logout } = useAuth();
  const { memberships } = useCareCircle();
  const [name, setName] = useState(user?.name || '');
  const [phone, setPhone] = useState(user?.phone || '');
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);

  // Signing out clears the user a moment before the page changes.
  if (!user) return null;

  const changed = name.trim() !== (user.name || '') || phone.trim() !== (user.phone || '');
  const errorFor = (field) => (problem?.field === field ? problem.message : undefined);

  const save = async (e) => {
    e.preventDefault();
    if (name.trim().length < 2) {
      setProblem({ field: 'name', message: 'Please write your name (at least 2 letters).' });
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      const data = await authApi.updateProfile({ name: name.trim(), phone: phone.trim() });
      setSession(null, data.user);
      setName(data.user.name);
      setPhone(data.user.phone || '');
      toast.success('Saved');
    } catch (err) {
      setProblem({ field: err.errors?.[0]?.field, message: err.message || 'Could not save. Please try again.' });
    } finally {
      setSaving(false);
    }
  };

  // A full page load: signing out inside the app always leads to the login page.
  const changePassword = async () => {
    await logout();
    window.location.assign('/forgot-password');
  };

  return (
    <div className="max-w-2xl space-y-6">
      <h1 className="font-serif text-3xl font-bold text-on-surface">Settings & Profile</h1>

      <PhotoCard user={user} onChange={(next) => setSession(null, next)} />

      <Card>
        <form onSubmit={save} className="space-y-4" noValidate>
          <h2 className="text-lg font-bold">My profile</h2>
          <Input label="Full name" name="name" value={name} maxLength={100} onChange={(e) => setName(e.target.value)} error={errorFor('name')} />
          <Input
            label="Phone number"
            name="phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            helperText="Your family can call you from the app."
            error={errorFor('phone')}
          />
          {user.email && (
            <Input label="Email" value={user.email} disabled helperText="Email cannot be changed. You log in with it." />
          )}
          {problem && !['name', 'phone'].includes(problem.field) && (
            <p role="alert" className="text-sm text-error">
              {problem.message}
            </p>
          )}
          <Button type="submit" size="lg" icon="check" isLoading={saving} disabled={!changed}>
            Save changes
          </Button>
        </form>
      </Card>

      <PhoneLoginCard user={user} onChange={(next) => setSession(null, next)} />
      <SmsReminderCard user={user} onChange={(next) => setSession(null, next)} />
      <WeeklyEmailCard user={user} onChange={(next) => setSession(null, next)} />

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">My families</h2>
        <ul className="divide-y divide-outline-variant/30">
          {memberships.map((m) => (
            <li key={m.id} className="py-2 flex justify-between gap-3 text-sm">
              <span className="font-bold">{m.careRecipient?.fullName || m.name}</span>
              <span className="text-on-surface-variant">{ROLE_LABELS[m.role] || m.role}</span>
            </li>
          ))}
        </ul>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">Password and privacy</h2>
        {user.hasPassword !== false && (
          <p className="text-sm text-on-surface-variant">
            To change your password, we sign you out here and email you a 6-digit code.
          </p>
        )}
        <div className="flex flex-wrap items-center gap-4">
          {user.hasPassword !== false && (
            <Button variant="outline" size="lg" icon="lock_reset" onClick={changePassword}>
              Change password
            </Button>
          )}
          <Link to="/terms" className="min-h-12 inline-flex items-center text-sm font-bold text-primary underline">
            Terms & Privacy
          </Link>
        </div>
      </Card>

      <Card className="space-y-3">
        <h2 className="text-lg font-bold">Delete account</h2>
        <p className="text-sm text-on-surface-variant">Remove your CareOS account and your details.</p>
        <Button variant="danger" size="lg" icon="delete" onClick={() => setDeleting(true)}>
          Delete my account
        </Button>
      </Card>

      {deleting && (
        <DeleteAccountModal
          user={user}
          onClose={() => setDeleting(false)}
          onDeleted={() => {
            toast.success('Your CareOS account has been deleted.');
            logout().then(() => navigate('/login'));
          }}
        />
      )}
    </div>
  );
}
