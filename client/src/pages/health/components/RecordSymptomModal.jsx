import React, { useState } from 'react';
import { healthApi } from '../../../api/health.api';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { Select } from '../../../components/ui/Select';
import { SEVERITIES, SYMPTOMS } from '../../../utils/vitals';

/** Value = hours ago. */
const SINCE = [
  { value: '0', label: 'Just now' },
  { value: '2', label: '1–2 hours' },
  { value: '8', label: 'Since morning' },
  { value: '48', label: '2 days or more' },
];

export function RecordSymptomModal({ circleId, onClose, onSaved }) {
  const [category, setCategory] = useState('DIZZINESS');
  const [other, setOther] = useState('');
  const [severity, setSeverity] = useState('MILD');
  const [since, setSince] = useState('0');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const name = category === 'OTHER' ? other.trim() : SYMPTOMS.find((s) => s.value === category).label;
    if (name.length < 2) {
      setError('Please write what the problem is.');
      return;
    }
    setError('');
    setSaving(true);
    try {
      await healthApi.recordSymptom(circleId, {
        symptomCategory: category,
        symptomName: name,
        severity,
        onsetTime: new Date(Date.now() - Number(since) * 3600000).toISOString(),
        isOngoing: true,
      });
      onSaved(name);
    } catch (err) {
      setError(err.message || 'Could not save. Please try again.');
      setSaving(false);
    }
  };

  return (
    <Modal isOpen onClose={onClose} title="Add a symptom">
      <form onSubmit={save} className="space-y-4" noValidate>
        <Select label="What is the problem?" value={category} onChange={(e) => setCategory(e.target.value)} options={SYMPTOMS} />
        {category === 'OTHER' && (
          <Input label="Write the problem" name="symptomName" maxLength={200} value={other} onChange={(e) => setOther(e.target.value)} />
        )}
        <Select label="How bad?" value={severity} onChange={(e) => setSeverity(e.target.value)} options={SEVERITIES} />
        <Select label="Since when?" value={since} onChange={(e) => setSince(e.target.value)} options={SINCE} />
        {error && (
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
        )}
        <Button type="submit" size="lg" icon="check" isLoading={saving} className="w-full">
          Save symptom
        </Button>
      </form>
    </Modal>
  );
}
