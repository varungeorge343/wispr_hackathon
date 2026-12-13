import { Router } from 'express';
import { store } from '../store';

// Dev B: the doctor side. The brief is readable only from unlock until the consultation ends.
const router = Router();

router.get('/schedule', (_req, res) => {
  res.json(store.schedule());
});

router.get('/brief/:appointmentId', (req, res) => {
  const r = store.doctorBrief(req.params.appointmentId);
  res.set('Cache-Control', 'no-store');
  res.status(r.code).json(r.body);
});

router.get('/prescription/:appointmentId', (req, res) => {
  res.set('Cache-Control', 'no-store').json(store.saved(req.params.appointmentId));
});

router.post('/prescription', (req, res) => {
  const r = store.prescribe(req.body);
  res.status(r.code).json(r.body);
});

router.post('/start', (req, res) => {
  const r = store.start(req.body);
  res.status(r.code).json(r.body);
});

router.post('/end', (req, res) => {
  const r = store.end(req.body);
  res.status(r.code).json(r.body);
});

// One tap before ending: was the brief useful? A yes/no only.
router.post('/feedback', (req, res) => {
  const r = store.feedback(req.body);
  res.status(r.code).json(r.body);
});

export default router;
