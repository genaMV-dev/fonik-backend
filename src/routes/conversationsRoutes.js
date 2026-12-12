import { Router } from 'express';
import { celebrate } from 'celebrate';
import { authenticate } from '../middleware/authenticate.js';
import { checkConversationAccess } from '../middleware/checkConversationAccess.js';
import {
  conversationIdSchema,
  createConversationSchema,
} from '../validations/conversationsValidation.js';
import { sendMessageSchema } from '../validations/messagesValidation.js';
import { createConversation } from '../controllers/conversationsController.js';
import { sendMessage } from '../controllers/messagesController.js';

const router = Router();

router.post(
  '/conversations',
  authenticate,
  celebrate(createConversationSchema),
  createConversation
);

router.post(
  '/conversations/:conversationId/messages',
  authenticate,
  celebrate(conversationIdSchema),
  checkConversationAccess,
  celebrate(sendMessageSchema),
  sendMessage
);

export default router;
