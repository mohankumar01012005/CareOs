import React, { useState } from 'react';
import { healthApi } from '../../../api/health.api';
import { Button } from '../../../components/ui/Button';
import { Input } from '../../../components/ui/Input';
import { Modal } from '../../../components/ui/Modal';
import { RANGE_GROUPS, STANDARD, readRanges } from '../../../utils/ranges';

/** The patient's own normal ranges. A reading outside them alerts the family. */
export function NormalRangesModal({ circleId, baseline, onClose, onSaved }) {
  const [typed, setTyped] = useState(() =>
    Object.fromEntries(Object.keys(STANDARD).map((key) => [key, String(baseline[key] ?? STANDARD[key])]))
  );
  const [editVersion] = useState(baseline.editVersion);
  const [errors, setErrors] = useState({});
  const [failed, setFailed] = useState('');
  const [saving, setSaving] = useState(false);

  const save = async (e) => {
    e.preventDefault();
    const result = readRanges(typed);
    setErrors(result.errors ?? {});
    setFailed('');
    if (result.errors) return;
    setSaving(true);
    try {
      await healthApi.saveBaseline(circleId, { ...result.ranges, editVersion });
      onSaved();
    } catch (err) {
      setFailed(err.message || 'Could not save. Please try again.');
      setSaving(false);
    }
  };

  const box = (group, side, [key]) => (
    <Input
      id={key}
      name={key}
      label={side}
      aria-label={`${group.label}: ${side.toLowerCase()}`}
      inputMode={group.decimals ? 'decimal' : 'numeric'}
      autoComplete="off"
      value={typed[key]}
      error={errors[key]}
      onChange={(e) => setTyped((prev) => ({ ...prev, [key]: e.target.value }))}
    />
  );

  return (
    <Modal isOpen onClose={onClose} title="Normal ranges for this patient">
      <form onSubmit={save} className="space-y-5" noValidate>
        <p className="text-sm text-on-surface-variant">
          Please ask the doctor before you change these. A reading outside the range alerts the family. Readings already
          saved do not change.
        </p>
        {RANGE_GROUPS.map((group) => (
          <fieldset key={group.label} className="space-y-2">
            <legend className="font-bold">
              {group.label} ({group.unit})
            </legend>
            <div className="grid grid-cols-2 gap-3">
              {box(group, 'Lowest', group.min)}
              {group.max && box(group, 'Highest', group.max)}
            </div>
          </fieldset>
        ))}
        {(failed || Object.keys(errors).length > 0) && (
          <p role="alert" className="text-sm text-error">
            {failed || 'Please check the numbers marked in red.'}
          </p>
        )}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" size="lg" icon="check" isLoading={saving} className="flex-1">
            Save ranges
          </Button>
          <Button
            type="button"
            variant="outline"
            size="lg"
            icon="restart_alt"
            onClick={() => {
              setErrors({});
              setTyped(Object.fromEntries(Object.entries(STANDARD).map(([k, v]) => [k, String(v)])));
            }}
          >
            Use standard numbers
          </Button>
        </div>
      </form>
    </Modal>
  );
}
