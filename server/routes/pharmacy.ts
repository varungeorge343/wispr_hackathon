import { Router } from 'express';
import { store } from '../store';

// Dev B: the pharmacy counter. Dispensing fields only: never why a medicine was written.
const router = Router();

router.get('/', (_req, res) => {
  res.set('Cache-Control', 'no-store').json(store.pharmacyList());
});

router.post('/dispense', (req, res) => {
  const r = store.dispense(req.body);
  res.status(r.code).json(r.body);
});

router.post('/undo', (req, res) => {
  const r = store.undoSale(req.body);
  res.status(r.code).json(r.body);
});

export default router;
