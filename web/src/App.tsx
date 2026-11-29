import { useEffect, useState } from 'react';
import DemoPanel from './demo/DemoPanel';
import DoctorView from './doctor/DoctorView';
import PatientView from './patient/PatientView';

// The view is kept in the URL hash, so patient and doctor can be open in two windows.
const VIEWS = [
  { hash: '#patient', label: 'Patient', View: PatientView },
  { hash: '#doctor', label: 'Doctor', View: DoctorView },
  { hash: '#demo', label: 'Demo panel', View: DemoPanel },
] as const;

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
      <nav className="switch">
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
