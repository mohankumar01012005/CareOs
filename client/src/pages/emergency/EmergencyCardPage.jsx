import React, { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';
import { Icon } from '../../components/ui/Icon';

const API = import.meta.env.VITE_API_URL || '';

const TEXT = {
  en: {
    title: 'Emergency details',
    help: 'Please help this person. Call the family and show this page to the doctor.',
    age: (n) => `${n} years`,
    gender: { male: 'Male', female: 'Female', other: 'Other' },
    blood: 'Blood group',
    allergies: 'Allergies',
    noAllergies: 'No allergies are written here. Please ask the family.',
    conditions: 'Illnesses',
    call: 'Call the family',
    callOne: 'Call',
    ambulance: 'Call 112 (emergency)',
    noNumbers: 'No family number is saved.',
    medicines: 'Medicines taken now',
    noMedicines: 'No medicines are saved.',
    papers: 'Papers for the hospital',
    noPapers: 'No papers are saved for emergencies.',
    slots: { morning: 'Morning', afternoon: 'Afternoon', evening: 'Evening', night: 'Night', as_needed: 'When needed' },
    frequency: { every_other_day: 'Every other day', weekly: 'Once a week' },
    roles: { MAIN_CARETAKER: 'Main caretaker', SUB_CARETAKER: 'Second caretaker', FAMILY_MEMBER: 'Family' },
    categories: { INSURANCE: 'Insurance', PRESCRIPTION: 'Prescription', LAB_REPORT: 'Lab report', DISCHARGE_SUMMARY: 'Discharge summary', GOVERNMENT_ID: 'ID card', LEGAL_FINANCIAL: 'Legal / money', OTHER: 'Other' },
    note: 'Written by the patient and the family in CareOS. A doctor should check it.',
    loading: 'Loading…',
    gone: 'This card does not work any more',
    goneHelp: 'The patient turned it off or made a new one. In an emergency call 112.',
    failed: 'Could not load the details',
    failedHelp: 'Check the internet and try again. In an emergency call 112.',
    again: 'Try again',
  },
  hi: {
    title: 'आपातकालीन जानकारी',
    help: 'कृपया इनकी मदद करें। परिवार को फ़ोन करें और यह पेज डॉक्टर को दिखाएँ।',
    age: (n) => `${n} साल`,
    gender: { male: 'पुरुष', female: 'महिला', other: 'अन्य' },
    blood: 'ब्लड ग्रुप',
    allergies: 'एलर्जी',
    noAllergies: 'यहाँ कोई एलर्जी नहीं लिखी है। कृपया परिवार से पूछें।',
    conditions: 'बीमारियाँ',
    call: 'परिवार को फ़ोन करें',
    callOne: 'फ़ोन करें',
    ambulance: '112 पर फ़ोन करें (आपातकाल)',
    noNumbers: 'परिवार का कोई नंबर सेव नहीं है।',
    medicines: 'अभी चल रही दवाइयाँ',
    noMedicines: 'कोई दवाई सेव नहीं है।',
    papers: 'अस्पताल के लिए कागज़',
    noPapers: 'आपातकाल के लिए कोई कागज़ सेव नहीं है।',
    slots: { morning: 'सुबह', afternoon: 'दोपहर', evening: 'शाम', night: 'रात', as_needed: 'ज़रूरत पड़ने पर' },
    frequency: { every_other_day: 'एक दिन छोड़कर', weekly: 'हफ़्ते में एक बार' },
    roles: { MAIN_CARETAKER: 'मुख्य देखभालकर्ता', SUB_CARETAKER: 'दूसरे देखभालकर्ता', FAMILY_MEMBER: 'परिवार' },
    categories: { INSURANCE: 'बीमा', PRESCRIPTION: 'पर्चा', LAB_REPORT: 'जाँच रिपोर्ट', DISCHARGE_SUMMARY: 'छुट्टी का कागज़', GOVERNMENT_ID: 'पहचान पत्र', LEGAL_FINANCIAL: 'कानूनी / पैसे', OTHER: 'अन्य' },
    note: 'यह जानकारी मरीज़ और परिवार ने CareOS में लिखी है। डॉक्टर इसे जाँच लें।',
    loading: 'लोड हो रहा है…',
    gone: 'यह कार्ड अब काम नहीं करता',
    goneHelp: 'मरीज़ ने इसे बंद किया है या नया कार्ड बनाया है। आपातकाल में 112 पर फ़ोन करें।',
    failed: 'जानकारी लोड नहीं हुई',
    failedHelp: 'इंटरनेट देखें और फिर कोशिश करें। आपातकाल में 112 पर फ़ोन करें।',
    again: 'फिर कोशिश करें',
  },
};

const telLink = (phone) => `tel:${phone.replace(/[^\d+]/g, '')}`;

/** Public page behind the patient's emergency QR code (/e/:token). Opened by strangers and doctors: no login, big and simple. */
export function EmergencyCardPage() {
  const { token } = useParams();
  const [lang, setLang] = useState('en');
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState({ status: 'loading' });
  const t = TEXT[lang];

  useEffect(() => {
    let left = false;
    // Not apiClient: it would send the login of whoever uses this browser.
    fetch(`${API}/api/emergency/${encodeURIComponent(token)}`, { signal: AbortSignal.timeout(30000), credentials: 'omit' })
      .then(async (res) => {
        if (res.status === 404) return { status: 'gone' };
        if (!res.ok) throw new Error(String(res.status));
        return { status: 'ready', info: (await res.json()).data.info };
      })
      .catch(() => ({ status: 'failed' }))
      .then((next) => {
        if (!left) setState(next);
      });
    return () => {
      left = true;
    };
  }, [token, attempt]);

  useEffect(() => {
    const before = document.title;
    document.title = `${t.title} | CareOS`;
    return () => {
      document.title = before;
    };
  }, [t.title]);

  const retry = () => {
    setState({ status: 'loading' });
    setAttempt((n) => n + 1);
  };

  return (
    <div className="min-h-screen bg-surface text-on-surface" lang={lang}>
      <header className="bg-error text-on-error">
        <div className="max-w-2xl mx-auto px-4 py-3 flex items-center justify-between gap-3">
          <h1 className="flex items-center gap-2 text-xl font-bold">
            <Icon name="emergency" size={28} />
            {t.title}
          </h1>
          <button
            type="button"
            onClick={() => setLang(lang === 'en' ? 'hi' : 'en')}
            className="min-h-12 px-4 rounded-xl border border-on-error text-base font-bold"
          >
            {lang === 'en' ? 'हिन्दी' : 'English'}
          </button>
        </div>
      </header>

      <main className="max-w-2xl mx-auto p-4 space-y-4">
        {state.status === 'loading' && (
          <p role="status" className="py-16 text-center text-lg text-on-surface-variant">
            {t.loading}
          </p>
        )}
        {(state.status === 'gone' || state.status === 'failed') && (
          <section role="alert" className="py-10 text-center space-y-4">
            <h2 className="text-2xl font-bold">{t[state.status]}</h2>
            <p className="text-lg text-on-surface-variant">{t[`${state.status}Help`]}</p>
            {state.status === 'failed' && (
              <button type="button" onClick={retry} className="min-h-14 w-full rounded-xl bg-primary text-on-primary text-lg font-bold">
                {t.again}
              </button>
            )}
          </section>
        )}
        {state.status === 'ready' && <Details info={state.info} t={t} token={token} />}
        {state.status !== 'loading' && (
          <a href="tel:112" className="min-h-14 flex items-center justify-center gap-2 rounded-xl border-2 border-error text-error text-lg font-bold">
            <Icon name="call" size={24} />
            {t.ambulance}
          </a>
        )}
        {state.status === 'ready' && <p className="text-sm text-on-surface-variant pb-6">{t.note}</p>}
      </main>
    </div>
  );
}

function Section({ title, children }) {
  return (
    <section className="rounded-2xl border border-outline-variant/50 bg-surface-container-lowest p-4 space-y-3">
      <h2 className="text-lg font-bold">{title}</h2>
      {children}
    </section>
  );
}

function Details({ info, t, token }) {
  const facts = [info.age !== null ? t.age(info.age) : null, t.gender[info.gender]].filter(Boolean);
  return (
    <>
      <p className="text-base">{t.help}</p>

      <section className="rounded-2xl border border-outline-variant/50 bg-surface-container-lowest p-4 flex items-center gap-4">
        {info.photo && <img src={info.photo.startsWith('/') ? `${API}${info.photo}` : info.photo} alt="" className="w-20 h-20 rounded-full object-cover" />}
        <div className="flex-1 min-w-0">
          <p className="text-2xl font-bold break-words">{info.name}</p>
          <p className="text-lg text-on-surface-variant">{facts.join(' • ')}</p>
        </div>
        <div className="text-center text-error">
          <p className="text-sm font-bold">{t.blood}</p>
          <p className="text-4xl font-extrabold">{info.bloodGroup || '?'}</p>
        </div>
      </section>

      <section className={`rounded-2xl p-4 ${info.allergies.length ? 'bg-error-container text-on-error-container' : 'bg-surface-container'}`}>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Icon name="warning" size={24} />
          {t.allergies}
        </h2>
        <p className={info.allergies.length ? 'text-2xl font-bold break-words' : 'text-base'}>{info.allergies.join(', ') || t.noAllergies}</p>
      </section>

      <Section title={t.call}>
        {info.contacts.length === 0 && <p className="text-base">{t.noNumbers}</p>}
        {info.contacts.map((person) => (
          <a
            key={person.phone}
            href={telLink(person.phone)}
            aria-label={`${t.callOne} ${person.name || person.phone}`}
            className="min-h-16 px-4 py-2 flex items-center gap-3 rounded-xl bg-primary text-on-primary"
          >
            <Icon name="call" size={28} />
            <span className="flex-1 min-w-0">
              <span className="block text-lg font-bold break-words">{person.name || person.phone}</span>
              <span className="block text-base">{[person.relationship || t.roles[person.role], person.phone].filter(Boolean).join(' • ')}</span>
            </span>
          </a>
        ))}
      </Section>

      {info.conditions.length > 0 && (
        <Section title={t.conditions}>
          <p className="text-lg break-words">{info.conditions.join(', ')}</p>
        </Section>
      )}

      <Section title={t.medicines}>
        {info.medicines.length === 0 && <p className="text-base">{t.noMedicines}</p>}
        <ul className="divide-y divide-outline-variant/40">
          {info.medicines.map((m, i) => (
            <li key={i} className="py-2">
              <p className="text-lg font-bold break-words">{[m.name, m.dosage].filter(Boolean).join(' ')}</p>
              <p className="text-base text-on-surface-variant">{[...m.slots.map((s) => t.slots[s]), t.frequency[m.frequency]].filter(Boolean).join(', ')}</p>
            </li>
          ))}
        </ul>
      </Section>

      <Section title={t.papers}>
        {info.documents.length === 0 && <p className="text-base">{t.noPapers}</p>}
        {info.documents.map((d) => (
          <a
            key={d.id}
            href={`${API}/api/emergency/${token}/documents/${d.id}`}
            target="_blank"
            rel="noopener noreferrer"
            className="min-h-16 px-4 py-2 flex items-center gap-3 rounded-xl border border-outline-variant text-primary"
          >
            <Icon name="description" size={28} />
            <span className="flex-1 min-w-0">
              <span className="block text-lg font-bold break-words">{d.title}</span>
              <span className="block text-base text-on-surface-variant">{t.categories[d.category] || t.categories.OTHER}</span>
            </span>
            <Icon name="open_in_new" size={24} />
          </a>
        ))}
      </Section>
    </>
  );
}
