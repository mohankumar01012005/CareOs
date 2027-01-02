import React, { useState } from 'react';
import { authApi } from '../../api/auth.api';
import { PhoneCodeForm } from '../../components/auth/PhoneCodeForm';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { usePhoneLoginAvailable } from '../../hooks/usePhoneLoginAvailable';
import { useToast } from '../../hooks/useToast';
import { indianMobile, showMobile } from '../../utils/phone';

/** Turn "sign in with phone number" on, change the number, or turn it off. */
export function PhoneLoginCard({ user, onChange }) {
  const available = usePhoneLoginAvailable();
  const toast = useToast();
  const [open, setOpen] = useState(false);
  if (!available && !user.loginPhone) return null;

  const turnOff = async () => {
    try {
      onChange((await authApi.unlinkPhone()).user);
      toast.success('Phone login is off');
    } catch (err) {
      toast.error(err.message || 'Could not save. Please try again.');
    }
  };

  return (
    <Card className="space-y-3">
      <h2 className="text-lg font-bold">Sign in with phone number</h2>
      <p className="text-sm text-on-surface-variant">
        {user.loginPhone
          ? `On. You can sign in with ${showMobile(user.loginPhone)} and a code by SMS.`
          : 'Off. Turn it on to sign in without a password.'}
      </p>
      {open ? (
        <PhoneCodeForm
          phone={user.loginPhone ? '' : indianMobile(user.phone) || ''}
          intro="We will send a code by SMS to check the number is yours."
          submitLabel="Check the code"
          onSubmit={async (number, code) => {
            onChange((await authApi.linkPhone(number, code)).user);
            setOpen(false);
            toast.success('Phone login is on');
          }}
        />
      ) : (
        <div className="flex flex-wrap gap-3">
          {available && (
            <Button variant="outline" size="lg" icon="call" onClick={() => setOpen(true)}>
              {user.loginPhone ? 'Use a different number' : 'Turn on phone login'}
            </Button>
          )}
          {user.loginPhone && (user.hasPassword !== false || user.googleLogin || user.facebookLogin) && (
            <Button variant="surface" size="lg" onClick={turnOff}>
              Turn off
            </Button>
          )}
        </div>
      )}
    </Card>
  );
}
