import './patient.css';

// Dev A: waveform + one mic button, no text on the patient screen.
export default function PatientView() {
  return (
    <section className="patient">
      <button className="patient__mic" type="button" aria-label="Start speaking">
        🎤
      </button>
    </section>
  );
}
