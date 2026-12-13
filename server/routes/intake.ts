import { Router } from 'express';
import { store } from '../store';

// Dev B: the patient side. Request bodies hold health information and are never logged.
const router = Router();

router.post('/approve', (req, res) => {
  const r = store.approve(req.body);
  res.status(r.code).json(r.body);
});

router.post('/add', (req, res) => {
  const r = store.add(req.body);
  res.status(r.code).json(r.body);
});

router.post('/book', (req, res) => {
  const r = store.book(req.body);
  res.status(r.code).json(r.body);
});

router.post('/withdraw', (req, res) => {
  const r = store.withdraw(req.body);
  res.status(r.code).json(r.body);
});

router.get('/:appointmentId', (req, res) => {
  const r = store.status(req.params.appointmentId);
  res.status(r.code).json(r.body);
});

export default router;
