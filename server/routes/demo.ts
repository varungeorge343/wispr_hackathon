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

router.post('/booking', (req, res) => {
  store.setUnbooked((req.body as { unbooked?: unknown })?.unbooked === true);
  res.json({ ok: true });
});

router.post('/appointment', (req, res) => {
  const r = store.setAppointmentStatus(req.body);
  res.status(r.code).json(r.body);
});

router.post('/reset', (_req, res) => {
  store.reset();
  res.json({ ok: true });
});

// Operations view: events and counts, never content.
router.get('/ops', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(store.ops());
});

export default router;
