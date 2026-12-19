import React, { useState } from 'react';
import { authApi } from '../../api/auth.api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useSmsOptions } from '../../hooks/usePhoneLoginAvailable';
import { useToast } from '../../hooks/useToast';

/** Sunday's email with the numbers of the week. Hidden for accounts without an email. */
export function WeeklyEmailCard({ user, onChange }) {
  const { weeklyEmail: available } = useSmsOptions();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  if (!available || !user.email) return null;
  const on = Boolean(user.weeklyEmail);

  const change = async () => {
    setSaving(true);
    try {
      onChange((await authApi.updateProfile({ weeklyEmail: !on })).user);
      toast.success(on ? 'The weekly email is off' : 'The weekly email is on');
    } catch (err) {
      toast.error(err.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-bold">Weekly email</h2>
      <p className="text-sm text-on-surface-variant">
        {`${on ? 'On.' : 'Off.'} Every Sunday: medicines given, work done, readings and notes of the week, as numbers only. Sent to ${user.email}. Patients and doctors do not get it.`}
      </p>
      <Button variant={on ? 'surface' : 'outline'} size="lg" isLoading={saving} onClick={change}>
        {on ? 'Turn off the email' : 'Turn on the email'}
      </Button>
    </Card>
  );
}
