import { Router } from 'express';
import { storeFor } from '../store';

// Dev B: the patient side. Request bodies hold health information and are never logged.
const router = Router();

router.post('/approve', (req, res) => {
  const r = storeFor(req).approve(req.body);
  res.status(r.code).json(r.body);
});

router.post('/add', (req, res) => {
  const r = storeFor(req).add(req.body);
  res.status(r.code).json(r.body);
});

router.post('/book', (req, res) => {
  const r = storeFor(req).book(req.body);
  res.status(r.code).json(r.body);
});

router.post('/withdraw', (req, res) => {
  const r = storeFor(req).withdraw(req.body);
  res.status(r.code).json(r.body);
});

router.get('/:appointmentId', (req, res) => {
  const r = storeFor(req).status(req.params.appointmentId);
  res.status(r.code).json(r.body);
});

export default router;
