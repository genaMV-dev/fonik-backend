import createHttpError, { isHttpError } from 'http-errors';
import { Conversation } from '../models/conversation.js';
import { Message } from '../models/message.js';

export const sendMessage = async (req, res) => {
  const conversationId = req.conversation._id;
  const senderId = req.user._id;
  const { text } = req.body;

  try {
    const message = await Message.db.transaction(async (session) => {
      const created = new Message({ conversationId, senderId, text });
      await created.save({ session });

      const result = await Conversation.updateOne(
        {
          _id: conversationId,
          $or: [{ buyerId: senderId }, { sellerId: senderId }],
        },
        { $set: { lastMessage: created._id, lastMessageAt: created.createdAt } },
        { session, runValidators: true }
      );

      if (!result.matchedCount) {
        throw createHttpError(404, 'Conversation not found');
      }

      return created;
    });

    return res.status(201).json(message.toObject({ versionKey: false }));
  } catch (error) {
    if (isHttpError(error)) throw error;
    throw createHttpError(500, 'Failed to send message', { cause: error });
  }
};
