import { Router } from 'express';
import { store } from '../store';

// Dev A: her Care screen, the appointment and the medicines. No login in this prototype.
const router = Router();

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(store.carePatients());
});

router.get('/:patientId', (req, res) => {
  const r = store.careView(req.params.patientId);
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

export default router;
