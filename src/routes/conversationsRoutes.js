import { Router } from 'express';
import { celebrate } from 'celebrate';
import { authenticate } from '../middleware/authenticate.js';
import { createConversationSchema } from '../validations/conversationsValidation.js';
import { createConversation } from '../controllers/conversationsController.js';

const router = Router();

router.post(
  '/conversations',
  authenticate,
  celebrate(createConversationSchema),
  createConversation
);

export default router;
