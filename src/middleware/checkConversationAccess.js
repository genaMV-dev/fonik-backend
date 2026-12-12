import createHttpError from 'http-errors';
import { Conversation } from '../models/conversation.js';

export const checkConversationAccess = async (req, res, next) => {
  const { conversationId } = req.params;
  const userId = req.user._id;

  const conversation = await Conversation.findOne({
    _id: conversationId,
    $or: [{ buyerId: userId }, { sellerId: userId }],
  }).select('_id buyerId sellerId phoneId');

  if (!conversation) {
    throw createHttpError(404, 'Conversation not found');
  }

  req.conversation = conversation;
  next();
};
