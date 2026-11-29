import { Router, type RequestHandler } from 'express';

// Dev B: replace each stub. Shapes are in shared/types.ts.
const todo: RequestHandler = (_req, res) => {
  res.status(501).json({ error: 'not implemented' });
};

const router = Router();
router.get('/schedule', todo);
router.get('/brief/:appointmentId', todo);
router.post('/start', todo);
router.post('/end', todo);

export default router;
