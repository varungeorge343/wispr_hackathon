import { useEffect, useState } from 'react';
import { PATIENT_APPOINTMENT_ID, SEED_PRESCRIPTION } from '../../shared/seed';
import CareView from './care/CareView';
import DemoPanel from './demo/DemoPanel';
import DoctorView from './doctor/DoctorView';
import PatientView from './patient/PatientView';
import PharmacistView from './pharmacist/PharmacistView';

// The view is kept in the URL hash, so two windows can show two tabs side by side.
const VIEWS = [
  { hash: '#patient', label: 'Patient', View: PatientView },
  { hash: '#care', label: 'My care', View: Care },
  { hash: '#doctor', label: 'Doctor', View: DoctorView },
  { hash: '#pharmacist', label: 'Pharmacist', View: PharmacistView },
  { hash: '#demo', label: 'Demo panel', View: DemoPanel },
] as const;

// Whose record My care can show. The Patient tab's voice intake is always Sunita's.
const CARE_PATIENTS = [
  { id: PATIENT_APPOINTMENT_ID, name: 'Sunita' },
  { id: 'apt-lakshmi', name: 'Lakshmi' },
  { id: SEED_PRESCRIPTION.appointment_id, name: 'Selvi' },
];

function Care() {
  // Remembered in this window, so changing tabs does not switch back to Sunita.
  const [patient, setPatient] = useState(() => sessionStorage.getItem('care-patient') ?? PATIENT_APPOINTMENT_ID);
  return (
    <>
      <label style={{ display: 'flex', gap: 8, justifyContent: 'center', alignItems: 'center', marginBottom: 12 }}>
        Patient
        <select value={patient} onChange={(e) => {
          sessionStorage.setItem('care-patient', e.target.value);
          setPatient(e.target.value);
        }} style={{ font: 'inherit', padding: '6px 10px' }}>
          {CARE_PATIENTS.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      {/* Keyed, so what was typed for one patient does not carry over to the next. */}
      <CareView key={patient} patient={patient} />
    </>
  );
}

export default function App() {
  const [hash, setHash] = useState(window.location.hash);

  useEffect(() => {
    const onChange = () => setHash(window.location.hash);
    window.addEventListener('hashchange', onChange);
    return () => window.removeEventListener('hashchange', onChange);
  }, []);

  const active = VIEWS.find((view) => view.hash === hash) ?? VIEWS[0];

  return (
    <>
      <nav className="switch" style={{ flexWrap: 'wrap' }}>
        {VIEWS.map((view) => (
          <a key={view.hash} href={view.hash} aria-current={view === active ? 'page' : undefined}>
            {view.label}
          </a>
        ))}
      </nav>
      <main>
        <active.View />
      </main>
    </>
  );
}
