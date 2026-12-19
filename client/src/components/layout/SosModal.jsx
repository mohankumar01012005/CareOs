import React, { useState } from 'react';
import { SOS_CHANGED, sosApi } from '../../api/sos.api';
import { useToast } from '../../hooks/useToast';
import { Button } from '../ui/Button';
import { Icon } from '../ui/Icon';
import { Modal } from '../ui/Modal';

/** Where this computer is, if the person allows it. SOS works without it. */
const findLocation = () =>
  new Promise((resolve) => {
    if (!navigator.geolocation) return resolve(null);
    return navigator.geolocation.getCurrentPosition(
      ({ coords }) => resolve({ latitude: coords.latitude, longitude: coords.longitude, accuracy: coords.accuracy }),
      () => resolve(null),
      { timeout: 15000, maximumAge: 600000 }
    );
  });

/** Opening this window is the first step and "Tell the family" the second, so a wrong click tells nobody. */
export function SosModal({ circleId, recipient, onClose }) {
  const toast = useToast();
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const contact = recipient?.emergencyContact;

  const send = async () => {
    setSending(true);
    setError('');
    try {
      const sos = await sosApi.send(circleId, null);
      // The place follows when it is found; never wait for it.
      findLocation().then((place) => place && sosApi.setLocation(circleId, sos.id, place).catch(() => {}));
      window.dispatchEvent(new Event(SOS_CHANGED));
      toast.success('Your family has been told');
      onClose();
    } catch {
      setError('Not sent. Please call now, or try again.');
      setSending(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="SOS" description="Everyone looking after the patient gets an alert on their phone.">
      <div className="space-y-3">
        {error && (
          <p role="alert" className="text-sm font-bold text-error">
            {error}
          </p>
        )}
        <button
          type="button"
          onClick={send}
          disabled={sending || !circleId}
          className="w-full h-14 rounded-xl bg-error text-on-error text-lg font-bold flex items-center justify-center gap-2 disabled:opacity-50 cursor-pointer"
        >
          <Icon name="sos" size={24} />
          <span>{sending ? 'Telling your family…' : 'Tell the family: I need help'}</span>
        </button>
        <a href="tel:112" className="w-full h-12 rounded-xl bg-error-container text-on-error-container font-bold flex items-center justify-center gap-2">
          <Icon name="call" size={20} />
          <span>Call 112 (ambulance, police)</span>
        </a>
        {contact?.phone && (
          <a href={`tel:${contact.phone}`} className="w-full h-12 rounded-xl border border-outline-variant font-bold flex items-center justify-center gap-2">
            <Icon name="call" size={20} />
            <span>
              Call {contact.name || contact.phone}
              {contact.relationship ? ` (${contact.relationship})` : ''}
            </span>
          </a>
        )}
        <Button variant="surface" size="lg" className="w-full" onClick={onClose}>
          Cancel
        </Button>
      </div>
    </Modal>
  );
}
