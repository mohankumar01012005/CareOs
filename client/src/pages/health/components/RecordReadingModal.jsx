import React, { useState } from 'react';
import { healthApi } from '../../../api/health.api';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { SUGAR_WHEN, VITALS, readMeasurements } from '../../../utils/vitals';

/** Type one reading and save it. The server decides if it is normal and alerts the family. */
export function RecordReadingModal({ circleId, startType, onClose, onSaved }) {
  const [type, setType] = useState(startType);
  const [typed, setTyped] = useState({});
  const [when, setWhen] = useState('FASTING');
  const [problem, setProblem] = useState(null);
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const { measurements, ...wrong } = readMeasurements(type, typed, when);
    if (!measurements) {
      setProblem(wrong);
      return;
    }
    setProblem(null);
    setSaving(true);
    try {
      onSaved(await healthApi.recordVital(circleId, { vitalType: type, measurements }));
    } catch (err) {
      setProblem({ error: err.message || 'Could not save. Please try again.' });
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Record a reading">
      <form onSubmit={save} className="space-y-4" noValidate>
        <Select
          label="What did you check?"
          value={type}
          onChange={(e) => {
            setType(e.target.value);
            setTyped({});
            setProblem(null);
          }}
          options={Object.entries(VITALS).map(([value, v]) => ({ value, label: v.label }))}
        />
        {type === 'BLOOD_SUGAR' && (
          <Select label="When was it checked?" value={when} onChange={(e) => setWhen(e.target.value)} options={SUGAR_WHEN} />
        )}
        {VITALS[type].fields.map((f) => (
          <Input
            key={f.key}
            name={f.key}
            label={f.label}
            inputMode={f.decimals ? 'decimal' : 'numeric'}
            autoComplete="off"
            value={typed[f.key] || ''}
            error={problem?.field === f.key ? problem.error : undefined}
            onChange={(e) => setTyped((prev) => ({ ...prev, [f.key]: e.target.value }))}
          />
        ))}
        {problem && !problem.field && (
          <p role="alert" className="text-sm text-error">
            {problem.error}
          </p>
        )}
        <Button type="submit" size="lg" icon="check" isLoading={saving} className="w-full">
          Save reading
        </Button>
      </form>
    </Modal>
  );
}
