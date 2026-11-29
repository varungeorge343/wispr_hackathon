import { Router } from 'express';
import { store } from '../store';

// Dev B: demo controls. The clock drives every unlock and deletion rule.
const router = Router();

router.get('/state', (_req, res) => {
  res.json(store.demoState());
});

router.post('/state', (req, res) => {
  const r = store.setDemoState(req.body);
  res.status(r.code).json(r.body);
});

router.post('/appointment', (req, res) => {
  const r = store.setAppointmentStatus(req.body);
  res.status(r.code).json(r.body);
});

router.post('/reset', (_req, res) => {
  store.reset();
  res.json({ ok: true });
});

export default router;
