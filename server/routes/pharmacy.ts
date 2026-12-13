import { Router } from 'express';
import { storeFor } from '../store';

// Dev B: the pharmacy counter. Dispensing fields only: never why a medicine was written.
const router = Router();

router.get('/', (req, res) => {
  res.set('Cache-Control', 'no-store').json(storeFor(req).pharmacyList());
});

router.post('/dispense', (req, res) => {
  const r = storeFor(req).dispense(req.body);
  res.status(r.code).json(r.body);
});

router.post('/undo', (req, res) => {
  const r = storeFor(req).undoSale(req.body);
  res.status(r.code).json(r.body);
});

export default router;
