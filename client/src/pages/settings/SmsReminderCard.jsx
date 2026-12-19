import React, { useState } from 'react';
import { authApi } from '../../api/auth.api';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { useSmsOptions } from '../../hooks/usePhoneLoginAvailable';
import { useToast } from '../../hooks/useToast';
import { showMobile } from '../../utils/phone';

/** "Text me if a medicine is missed". Only to a number checked with a code (phone login). */
export function SmsReminderCard({ user, onChange }) {
  const { smsReminders: available } = useSmsOptions();
  const toast = useToast();
  const [saving, setSaving] = useState(false);
  if (!available) return null;
  const on = Boolean(user.smsReminders);

  const change = async () => {
    setSaving(true);
    try {
      onChange((await authApi.updateProfile({ smsReminders: !on })).user);
      toast.success(on ? 'SMS reminders are off' : 'SMS reminders are on');
    } catch (err) {
      toast.error(err.message || 'Could not save. Please try again.');
    } finally {
      setSaving(false);
    }
  };

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-bold">SMS if a medicine is missed</h2>
      <p className="text-sm text-on-surface-variant">
        {!user.loginPhone
          ? 'We can send you an SMS when a medicine is still not marked 1½ hours late. First turn on phone login above, so we know the number is yours.'
          : `${on ? 'On.' : 'Off.'} We send an SMS to ${showMobile(user.loginPhone)} when a medicine is still not marked 1½ hours late. Patients and doctors do not get it.`}
      </p>
      {user.loginPhone && (
        <Button variant={on ? 'surface' : 'outline'} size="lg" isLoading={saving} onClick={change}>
          {on ? 'Turn off SMS' : 'Turn on SMS'}
        </Button>
      )}
    </Card>
  );
}
