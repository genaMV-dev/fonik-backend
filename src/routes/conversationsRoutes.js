import { Router } from 'express';
import { celebrate } from 'celebrate';
import { authenticate } from '../middleware/authenticate.js';
import { checkConversationAccess } from '../middleware/checkConversationAccess.js';
import {
  conversationIdSchema,
  createConversationSchema,
  getConversationsSchema,
} from '../validations/conversationsValidation.js';
import {
  getMessagesSchema,
  markMessagesAsReadSchema,
  sendMessageSchema,
} from '../validations/messagesValidation.js';
import {
  createConversation,
  getConversations,
} from '../controllers/conversationsController.js';
import {
  getMessages,
  markMessagesAsRead,
  sendMessage,
} from '../controllers/messagesController.js';

const router = Router();

router.get(
  '/conversations',
  authenticate,
  celebrate(getConversationsSchema),
  getConversations
);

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

router.get(
  '/conversations/:conversationId/messages',
  authenticate,
  celebrate(conversationIdSchema),
  checkConversationAccess,
  celebrate(getMessagesSchema),
  getMessages
);

router.patch(
  '/conversations/:conversationId/read',
  authenticate,
  celebrate(conversationIdSchema),
  checkConversationAccess,
  celebrate(markMessagesAsReadSchema),
  markMessagesAsRead
);

export default router;
