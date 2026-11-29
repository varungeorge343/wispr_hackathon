import { Router, type RequestHandler } from 'express';

// Dev B: replace each stub. Shapes are in shared/types.ts.
const todo: RequestHandler = (_req, res) => {
  res.status(501).json({ error: 'not implemented' });
};

const router = Router();
router.post('/approve', todo);
router.post('/withdraw', todo);
router.get('/:appointmentId', todo);

export default router;
