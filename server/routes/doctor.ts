import { Router } from 'express';
import { storeFor } from '../store';

// Dev B: the doctor side. The brief is readable only from unlock until the consultation ends.
const router = Router();

router.get('/schedule', (req, res) => {
  res.json(storeFor(req).schedule());
});

router.get('/brief/:appointmentId', (req, res) => {
  const r = storeFor(req).doctorBrief(req.params.appointmentId);
  res.set('Cache-Control', 'no-store');
  res.status(r.code).json(r.body);
});

router.get('/prescription/:appointmentId', (req, res) => {
  res.set('Cache-Control', 'no-store').json(storeFor(req).saved(req.params.appointmentId));
});

router.post('/prescription', (req, res) => {
  const r = storeFor(req).prescribe(req.body);
  res.status(r.code).json(r.body);
});

router.post('/start', (req, res) => {
  const r = storeFor(req).start(req.body);
  res.status(r.code).json(r.body);
});

router.post('/end', (req, res) => {
  const r = storeFor(req).end(req.body);
  res.status(r.code).json(r.body);
});

// One tap before ending: was the brief useful? A yes/no only.
router.post('/feedback', (req, res) => {
  const r = storeFor(req).feedback(req.body);
  res.status(r.code).json(r.body);
});

export default router;
