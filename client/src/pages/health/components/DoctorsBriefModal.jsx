import React, { useEffect, useState } from 'react';
import { healthApi } from '../../../api/health.api';
import { Button } from '../../../components/ui/Button';
import { LoadingSpinner } from '../../../components/ui/LoadingSpinner';
import { Modal } from '../../../components/ui/Modal';
import { SEVERITIES, VITALS, formatReading, medicinesTaken } from '../../../utils/vitals';

const day = (d) => new Date(d).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Summary of the last 30 days to show a doctor or print (print styles are in index.css). */
export function DoctorsBriefModal({ circleId, onClose }) {
  const [brief, setBrief] = useState(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let open = true;
    healthApi
      .getDoctorsBrief(circleId)
      .then((b) => open && setBrief(b))
      .catch((err) => open && setError(err.message || 'Could not load the summary.'));
    return () => {
      open = false;
    };
  }, [circleId]);

  const r = brief?.careRecipient;
  return (
    <Modal isOpen onClose={onClose} title="Doctor's Brief" maxWidth="max-w-2xl">
      {error && (
        <p role="alert" className="text-sm text-error">
          {error}
        </p>
      )}
      {!brief && !error && <LoadingSpinner size="md" />}
      {brief && (
        <div className="print-area space-y-5 text-sm text-on-surface">
          <div>
            <p className="text-xl font-bold">{r.fullName}</p>
            <p className="text-on-surface-variant">
              Last {brief.timeframeDays} days • made on {day(brief.generatedAt)}
            </p>
            {r.bloodGroup && <p>Blood group: {r.bloodGroup}</p>}
            {r.knownConditions.length > 0 && <p>Illnesses: {r.knownConditions.join(', ')}</p>}
            {r.allergies.length > 0 && <p className="font-bold text-error">Allergies: {r.allergies.join(', ')}</p>}
          </div>
          <Part title="Readings">
            {Object.entries(brief.vitalSummary).map(([type, s]) => (
              <li key={type}>
                {VITALS[type]?.label || (type === 'HEART_RATE' ? 'Pulse' : 'Breathing')}:{' '}
                <strong>{formatReading(type, s.latest)}</strong> on {day(s.latestRecordedAt)}. Checked {s.count}×
                {s.abnormalCount > 0 ? `, not normal ${s.abnormalCount}×` : ', all normal'}
              </li>
            ))}
          </Part>
          <Part title={`Medicines (taken: ${medicinesTaken(brief)})`}>
            {brief.medications.list.map((m) => (
              <li key={m.id}>{[m.name, m.dosage].filter(Boolean).join(' ')}</li>
            ))}
          </Part>
          <Part title="Symptoms now">
            {brief.symptoms.active.map((s) => (
              <li key={s.id}>
                {s.symptomName} ({SEVERITIES.find((x) => x.value === s.severity)?.label}), since {day(s.onsetTime)}
              </li>
            ))}
          </Part>
          <Part title="Recent notes">
            {brief.recentHandoverObservations.map((n) => (
              <li key={n.id}>
                {day(n.noteDate)}, {n.authorName}: {n.content}
              </li>
            ))}
          </Part>
          <Button icon="print" size="lg" className="w-full no-print" onClick={() => window.print()}>
            Print or save as PDF
          </Button>
        </div>
      )}
    </Modal>
  );
}

function Part({ title, children }) {
  return (
    <section>
      <h4 className="text-base font-bold mb-1">{title}</h4>
      {React.Children.count(children) ? (
        <ul className="list-disc pl-5 space-y-1">{children}</ul>
      ) : (
        <p className="text-on-surface-variant">Nothing recorded.</p>
      )}
    </section>
  );
}
