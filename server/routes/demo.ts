import { Router, type RequestHandler } from 'express';

// Dev B: replace each stub. Shapes are in shared/types.ts.
const todo: RequestHandler = (_req, res) => {
  res.status(501).json({ error: 'not implemented' });
};

const router = Router();
router.get('/state', todo);
router.post('/state', todo);
router.post('/appointment', todo);
router.post('/reset', todo);

export default router;
