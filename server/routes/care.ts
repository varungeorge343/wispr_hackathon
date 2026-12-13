import { Router } from 'express';
import { storeFor } from '../store';

// Dev A: her Care screen, the appointment and the medicines. No login in this prototype.
const router = Router();

router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store').json(storeFor(req).carePatients());
});

router.get('/:patientId', (req, res) => {
  const r = storeFor(req).careView(req.params.patientId);
  res.set('Cache-Control', 'no-store').status(r.code).json(r.body);
});

export default router;
