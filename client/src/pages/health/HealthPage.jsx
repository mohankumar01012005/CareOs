import React, { useCallback, useEffect, useRef, useState } from 'react';
import { healthApi } from '../../api/health.api';
import { Badge } from '../../components/ui/Badge';
import { Button } from '../../components/ui/Button';
import { Card } from '../../components/ui/Card';
import { EmptyState } from '../../components/ui/EmptyState';
import { LoadingSpinner } from '../../components/ui/LoadingSpinner';
import { canManageMedications, ROLES, canSetClinicalBaselines } from '../../constants/roles';
import { useAuth } from '../../hooks/useAuth';
import { useCareCircle } from '../../hooks/useCareCircle';
import { useToast } from '../../hooks/useToast';
import { SEVERITIES, VITALS, formatReading, mainValue, normalBand, readingStatus } from '../../utils/vitals';
import { DoctorsBriefModal } from './components/DoctorsBriefModal';
import { NormalRangesModal } from './components/NormalRangesModal';
import { RecordReadingModal } from './components/RecordReadingModal';
import { RecordSymptomModal } from './components/RecordSymptomModal';
import { VitalChart } from './components/VitalChart';
import { useWhenChanged } from '../../hooks/useLiveUpdates';

const DAYS = [7, 30, 90];
const dayTime = (d) =>
  new Date(d).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
const idOf = (person) => person?.id || person?._id;
const round = (n) => Math.round(n * 10) / 10;

/** Readings, alerts, symptoms and the Doctor's Brief for the chosen patient. */
export function HealthPage() {
  const { user } = useAuth();
  const { activeCircleId: circleId, activeRecipient, activeRole } = useCareCircle();
  const toast = useToast();
  const [type, setType] = useState('BLOOD_PRESSURE');
  const [days, setDays] = useState(30);
  const [view, setView] = useState(null);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(true);
  const [dialog, setDialog] = useState(null);
  const request = useRef(0);

  const load = useCallback(async () => {
    const mine = ++request.current;
    setLoading(true);
    setError('');
    try {
      const [trends, recent, alerts, symptoms, baseline] = await Promise.all([
        healthApi.getTrends(circleId, type, days),
        healthApi.getRecent(circleId, type),
        healthApi.getAlerts(circleId),
        healthApi.getActiveSymptoms(circleId),
        healthApi.getBaseline(circleId),
      ]);
      // A slower answer for an earlier choice must not replace the newer one.
      if (mine !== request.current) return;
      const points = trends.dataPoints.filter((p) => mainValue(type, p.measurements) !== null);
      setView({ circleId, type, days, points, recent, alerts, symptoms, baseline });
    } catch (err) {
      if (mine === request.current) setError(err.message || 'Could not load the readings.');
    } finally {
      if (mine === request.current) setLoading(false);
    }
  }, [circleId, type, days]);

  useEffect(() => {
    load();
  }, [load]);
  useWhenChanged(['health'], load);

  const canRecord = activeRole !== ROLES.CARE_RECEIVER;
  const canChange = (item) => canRecord && (canManageMedications(activeRole) || idOf(item.recordedBy) === idOf(user));
  const act = async (work, message) => {
    try {
      await work();
      toast.success(message);
      load();
    } catch (err) {
      toast.error(err.message || 'Could not save. Please try again.');
    }
  };

  // Never show one patient's readings under another patient's name while the new ones load.
  const shown = view?.circleId === circleId ? view : null;
  const values = shown ? shown.points.map((p) => mainValue(shown.type, p.measurements)) : [];
  const band = shown && normalBand(shown.type, shown.baseline);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="font-serif text-3xl font-bold text-on-surface">Health</h1>
          <p className="text-sm text-on-surface-variant">{activeRecipient?.fullName}</p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" size="lg" icon="summarize" onClick={() => setDialog('brief')}>
            Doctor's Brief
          </Button>
          {canRecord && (
            <>
              <Button variant="outline" size="lg" icon="sick" onClick={() => setDialog('symptom')}>
                Add symptom
              </Button>
              <Button size="lg" icon="add" onClick={() => setDialog('reading')}>
                Record reading
              </Button>
            </>
          )}
        </div>
      </div>

      <div className="flex flex-wrap gap-2">
        <Choices label="Days" items={DAYS.map((d) => [d, `${d} days`])} value={days} onChange={setDays} />
        <Choices label="Reading" items={Object.entries(VITALS).map(([k, v]) => [k, v.short])} value={type} onChange={setType} />
      </div>

      {error && (
        <Card className="flex flex-wrap items-center justify-between gap-3">
          <p role="alert" className="text-sm text-error">
            {error}
          </p>
          <Button variant="outline" icon="refresh" onClick={load}>
            Try again
          </Button>
        </Card>
      )}
      {!shown && loading && <LoadingSpinner size="lg" />}

      {shown && (
        <div className={`grid gap-6 lg:grid-cols-3 transition-opacity ${loading ? 'opacity-60' : ''}`} aria-busy={loading}>
          <div className="lg:col-span-2 space-y-6 min-w-0">
            <Card className="space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h2 className="text-lg font-bold">
                  {VITALS[shown.type].label} ({VITALS[shown.type].unit})
                </h2>
                {band && (
                  <span className="text-sm text-on-surface-variant">
                    Green area = normal: {band[0]}–{band[1]}
                  </span>
                )}
                {canSetClinicalBaselines(activeRole) && (
                  <Button variant="outline" icon="tune" onClick={() => setDialog('ranges')}>
                    Normal ranges
                  </Button>
                )}
              </div>
              {values.length ? (
                <>
                  <VitalChart key={`${shown.type}-${shown.days}`} type={shown.type} points={shown.points} band={band} />
                  <dl className="grid grid-cols-3 gap-3 text-center">
                    <Stat label="Lowest" value={round(Math.min(...values))} />
                    <Stat label="Average" value={round(values.reduce((a, b) => a + b, 0) / values.length)} />
                    <Stat label="Highest" value={round(Math.max(...values))} />
                  </dl>
                  {shown.type === 'BLOOD_PRESSURE' && (
                    <p className="text-xs text-on-surface-variant">The green area and these numbers are for the top number.</p>
                  )}
                </>
              ) : (
                <EmptyState
                  icon="vital_signs"
                  title="No readings here yet"
                  description={`Nothing was recorded in the last ${shown.days} days.`}
                />
              )}
            </Card>

            <Card className="space-y-2">
              <h2 className="text-lg font-bold">Recent readings</h2>
              {shown.recent.length === 0 && <p className="text-sm text-on-surface-variant">No readings yet.</p>}
              <ul className="divide-y divide-outline-variant/30">
                {shown.recent.map((v) => (
                  <li key={v.id} className="py-3 flex items-center gap-3">
                    <div className="flex-1 min-w-0">
                      <p className="font-bold">{formatReading(v.vitalType, v.measurements)}</p>
                      <p className="text-xs text-on-surface-variant">
                        {dayTime(v.recordedAt)}
                        {v.recordedBy?.name ? ` • by ${v.recordedBy.name}` : ''}
                      </p>
                    </div>
                    <Status reading={v} />
                    {canChange(v) && (
                      <Button
                        variant="ghost"
                        icon="delete"
                        aria-label={`Delete ${formatReading(v.vitalType, v.measurements)}`}
                        onClick={() =>
                          window.confirm('Delete this reading?') &&
                          act(() => healthApi.deleteVital(circleId, v.id), 'Reading deleted')
                        }
                      />
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>

          <div className="space-y-6">
            <Card className="space-y-2">
              <h2 className="text-lg font-bold">Health alerts</h2>
              {shown.alerts.length === 0 && (
                <p className="text-sm text-on-surface-variant">No alerts. All readings were normal.</p>
              )}
              <ul className="divide-y divide-outline-variant/30">
                {shown.alerts.map((v) => (
                  <li key={v.id} className="py-3 space-y-1">
                    <p className="font-bold">
                      {VITALS[v.vitalType]?.short || 'Reading'}: {formatReading(v.vitalType, v.measurements)}
                    </p>
                    <div className="flex items-center gap-2">
                      <Status reading={v} />
                      <span className="text-xs text-on-surface-variant">{dayTime(v.recordedAt)}</span>
                    </div>
                  </li>
                ))}
              </ul>
            </Card>

            <Card className="space-y-2">
              <h2 className="text-lg font-bold">Symptoms now</h2>
              {shown.symptoms.length === 0 && <p className="text-sm text-on-surface-variant">No symptoms now.</p>}
              <ul className="divide-y divide-outline-variant/30">
                {shown.symptoms.map((s) => (
                  <li key={s.id} className="py-3 space-y-2">
                    <p className="font-bold">{s.symptomName}</p>
                    <p className="text-xs text-on-surface-variant">
                      {SEVERITIES.find((x) => x.value === s.severity)?.label} • since {dayTime(s.onsetTime)}
                    </p>
                    {canChange(s) && (
                      <Button
                        variant="outline"
                        icon="check"
                        onClick={() => act(() => healthApi.endSymptom(circleId, s.id), `${s.symptomName}: marked as over`)}
                      >
                        It is over now
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}

      {dialog === 'brief' && <DoctorsBriefModal circleId={circleId} onClose={() => setDialog(null)} />}
      {dialog === 'ranges' && shown && (
        <NormalRangesModal
          circleId={circleId}
          baseline={shown.baseline}
          onClose={() => setDialog(null)}
          onSaved={() => {
            setDialog(null);
            toast.success('Normal ranges saved');
            load();
          }}
        />
      )}
      {dialog === 'symptom' && (
        <RecordSymptomModal
          circleId={circleId}
          onClose={() => setDialog(null)}
          onSaved={(name) => {
            setDialog(null);
            toast.success(`${name} saved`);
            load();
          }}
        />
      )}
      {dialog === 'reading' && (
        <RecordReadingModal
          circleId={circleId}
          startType={type}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            setDialog(null);
            const text = `Saved ${formatReading(saved.vitalType, saved.measurements)}: ${readingStatus(saved).label}`;
            if (saved.isAbnormal) toast.warning(text, 8000);
            else toast.success(text);
            if (saved.vitalType === type) load();
            else setType(saved.vitalType);
          }}
        />
      )}
    </div>
  );
}

function Choices({ label, items, value, onChange }) {
  return (
    <div role="group" aria-label={label} className="flex flex-wrap gap-1 p-1 rounded-2xl bg-surface-container-low">
      {items.map(([key, text]) => (
        <button
          key={key}
          type="button"
          aria-pressed={key === value}
          onClick={() => onChange(key)}
          className={`min-h-11 px-4 rounded-xl text-sm font-bold ${
            key === value ? 'bg-primary text-on-primary' : 'text-on-surface-variant hover:bg-surface-container'
          }`}
        >
          {text}
        </button>
      ))}
    </div>
  );
}

function Stat({ label, value }) {
  return (
    <div className="rounded-xl bg-surface-container-low p-3">
      <dt className="text-xs text-on-surface-variant">{label}</dt>
      <dd className="text-xl font-bold">{value}</dd>
    </div>
  );
}

function Status({ reading }) {
  const { label, tone, icon } = readingStatus(reading);
  return (
    <Badge variant={tone} size="md" icon={icon}>
      {label}
    </Badge>
  );
}
