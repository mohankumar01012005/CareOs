import React, { useState } from 'react';
import { authApi } from '../../api/auth.api';
import { SocialButton } from '../../components/auth/SocialButton';
import { PhoneCodeForm } from '../../components/auth/PhoneCodeForm';
import { Button } from '../../components/ui/Button';
import { Input } from '../../components/ui/Input';
import { Modal } from '../../components/ui/Modal';
import { PROVIDER_NAMES } from '../../utils/socialLogin';

/** Password (or an SMS code, Google or Facebook for an account without one) to confirm. Main caretakers of a shared family are asked to hand it over first. */
export function DeleteAccountModal({ user, onClose, onDeleted }) {
  const provider = user.facebookLogin ? 'facebook' : 'google';
  const [password, setPassword] = useState('');
  const [error, setError] = useState('');
  const [families, setFamilies] = useState(null);
  const [working, setWorking] = useState(false);

  const remove = async (e) => {
    e.preventDefault();
    if (!password) {
      setError('Please type your password.');
      return;
    }
    setError('');
    setWorking(true);
    try {
      await authApi.deleteAccount({ password });
      onDeleted();
    } catch (err) {
      if (err.code === 'HAND_OVER_FIRST') setFamilies(err.data?.circles || []);
      else if (err.code === 'PASSWORD_INCORRECT') setError('This password is not correct.');
      else setError(err.message || 'Could not delete. Please try again.');
      setWorking(false);
    }
  };

  const removeWithCode = async (_phone, code) => {
    try {
      await authApi.deleteAccount({ code });
    } catch (err) {
      if (err.code !== 'HAND_OVER_FIRST') throw err;
      setFamilies(err.data?.circles || []);
      return;
    }
    onDeleted();
  };

  if (families) {
    return (
      <Modal isOpen onClose={onClose} title="Choose a new main caretaker first">
        <div className="space-y-3 text-sm">
          <p>You are the main caretaker for:</p>
          <ul className="list-disc pl-5 font-bold">
            {families.map((f) => (
              <li key={f.id}>{f.patientName || f.name}</li>
            ))}
          </ul>
          <p>
            In the CareOS phone app, open Family, tap a person and choose "Make main caretaker". Then delete your account.
          </p>
          <Button size="lg" className="w-full" onClick={onClose}>
            OK
          </Button>
        </div>
      </Modal>
    );
  }

  return (
    <Modal isOpen onClose={onClose} title="Delete your account?" description="This cannot be undone.">
      <div className="space-y-4">
        <ul className="list-disc pl-5 space-y-1 text-sm">
          <li>Families you share keep their records. Your name shows as "Deleted user".</li>
          <li>If you are the only person in a family, the patient and all records are deleted.</li>
          <li>You are signed out on every phone and computer.</li>
        </ul>
        {user.hasPassword === false && !user.loginPhone ? (
          <>
            <p className="text-sm">To be sure it is you, please sign in with {PROVIDER_NAMES[provider]} again.</p>
            <SocialButton provider={provider} purpose="delete" />
          </>
        ) : user.hasPassword === false ? (
          <PhoneCodeForm
            phone={user.loginPhone}
            fixed
            danger
            intro="To be sure it is you, we will send a code by SMS."
            submitLabel="Delete forever"
            onSubmit={removeWithCode}
          />
        ) : (
        <form onSubmit={remove} className="space-y-4" noValidate>
        <Input
          label="Type your password to confirm"
          name="password"
          type="password"
          autoComplete="current-password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          error={error || undefined}
        />
        <Button type="submit" variant="danger" size="lg" isLoading={working} className="w-full">
          Delete forever
        </Button>
        </form>
        )}
      </div>
    </Modal>
  );
}
