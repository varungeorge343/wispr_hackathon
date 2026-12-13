import { Router } from 'express';
import { storeFor } from '../store';

// Dev B: demo controls. The clock drives every unlock and deletion rule. Each browser has its own demo.
const router = Router();

router.get('/state', (req, res) => {
  res.json(storeFor(req).demoState());
});

router.post('/state', (req, res) => {
  const r = storeFor(req).setDemoState(req.body);
  res.status(r.code).json(r.body);
});

router.post('/booking', (req, res) => {
  storeFor(req).setUnbooked((req.body as { unbooked?: unknown })?.unbooked === true);
  res.json({ ok: true });
});

router.post('/appointment', (req, res) => {
  const r = storeFor(req).setAppointmentStatus(req.body);
  res.status(r.code).json(r.body);
});

router.post('/reset', (req, res) => {
  storeFor(req).reset();
  res.json({ ok: true });
});

// Operations view: events and counts, never content.
router.get('/ops', (req, res) => {
  res.set('Cache-Control', 'no-store').json(storeFor(req).ops());
});

export default router;
