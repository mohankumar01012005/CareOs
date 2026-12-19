import React, { useEffect, useState } from 'react';
import { SOS_CHANGED, sosApi } from '../../api/sos.api';
import { useAuth } from '../../hooks/useAuth';
import { useCareCircle } from '../../hooks/useCareCircle';
import { useToast } from '../../hooks/useToast';
import { useWhenChanged } from '../../hooks/useLiveUpdates';

const CHECK_EVERY_MS = 30 * 1000;
const button = 'min-h-11 px-4 rounded-xl bg-surface-container-lowest text-error font-bold inline-flex items-center cursor-pointer disabled:opacity-50';

/** Red bar on every page while somebody in this family needs help. */
export function SosBanner() {
  const { user } = useAuth();
  const { activeCircleId } = useCareCircle();
  const toast = useToast();
  const [list, setList] = useState({ circleId: null, alerts: [] });
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!activeCircleId) return undefined;
    let open = true;
    const check = () =>
      sosApi
        .listOpen(activeCircleId)
        .then((alerts) => open && setList({ circleId: activeCircleId, alerts }))
        .catch(() => {});
    check();
    const timer = setInterval(check, CHECK_EVERY_MS);
    window.addEventListener(SOS_CHANGED, check);
    return () => {
      open = false;
      clearInterval(timer);
      window.removeEventListener(SOS_CHANGED, check);
    };
  }, [activeCircleId]);

  useWhenChanged(['sos'], () => window.dispatchEvent(new Event(SOS_CHANGED)));

  const answer = async (work) => {
    setBusy(true);
    try {
      await work();
      window.dispatchEvent(new Event(SOS_CHANGED));
    } catch (err) {
      toast.error(err.message || 'Could not save. Please try again.');
    } finally {
      setBusy(false);
    }
  };

  // Never show one family's alert on another family's page.
  const alerts = list.circleId === activeCircleId ? list.alerts : [];
  return alerts.map((sos) => {
    const mine = sos.sentBy?.id === user?.id;
    const coming = sos.helpers.map((h) => (h.user?.id === user?.id ? 'You' : h.user?.name || 'Someone'));
    const { location } = sos;
    return (
      <section key={sos.id} role="alert" className="bg-error text-on-error px-4 sm:px-6 lg:px-8 py-4 space-y-3">
        <div>
          <p className="text-lg font-bold">{mine ? 'Your SOS is on' : `SOS: ${sos.sentBy?.name || 'Someone'} needs help`}</p>
          <p className="text-sm">
            Since {new Date(sos.createdAt).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}.{' '}
            {coming.length ? `Coming: ${coming.join(', ')}` : 'Nobody has answered yet.'}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          {!mine && !coming.includes('You') && (
            <button type="button" className={button} disabled={busy} onClick={() => answer(() => sosApi.helping(activeCircleId, sos.id))}>
              I am coming
            </button>
          )}
          {!mine && sos.sentBy?.phone && (
            <a className={button} href={`tel:${sos.sentBy.phone}`}>
              Call {sos.sentBy.phone}
            </a>
          )}
          {!mine && location && (
            <a
              className={button}
              target="_blank"
              rel="noopener noreferrer"
              href={`https://www.google.com/maps/search/?api=1&query=${location.latitude},${location.longitude}`}
            >
              Show on map
            </a>
          )}
          <button
            type="button"
            className={button}
            disabled={busy}
            onClick={() =>
              window.confirm('Everyone will be told that help is no longer needed.') &&
              answer(() => sosApi.resolve(activeCircleId, sos.id))
            }
          >
            {mine ? 'I am safe now' : 'The SOS is over'}
          </button>
        </div>
      </section>
    );
  });
}
