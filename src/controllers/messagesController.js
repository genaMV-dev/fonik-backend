import createHttpError, { isHttpError } from 'http-errors';
import { Conversation } from '../models/conversation.js';
import { Message } from '../models/message.js';
import { getUserRoom } from '../socket/index.js';
import { notifyConversationUpdated } from '../socket/conversationEvents.js';

export const markMessagesAsRead = async (req, res) => {
  const { _id: conversationId, buyerId, sellerId } = req.conversation;
  const senderId = req.user._id.equals(buyerId) ? sellerId : buyerId;
  const lastSeen = await Message.findOne({
    _id: req.body.lastReadMessageId,
    conversationId,
  }).select('_id createdAt');

  if (!lastSeen) {
    throw createHttpError(404, 'Message not found');
  }

  // Use the same timestamp and ID ordering as the message history.
  const readAt = new Date();
  const { modifiedCount } = await Message.updateMany(
    {
      conversationId,
      senderId,
      readAt: null,
      $or: [
        { createdAt: { $lt: lastSeen.createdAt } },
        { createdAt: lastSeen.createdAt, _id: { $lte: lastSeen._id } },
      ],
    },
    { $set: { readAt } },
    { runValidators: true }
  );

  if (modifiedCount) {
    const io = req.app.get('io');
    io?.to([getUserRoom(buyerId), getUserRoom(sellerId)]).emit('message:read', {
      conversationId,
      readerId: req.user._id,
      senderId,
      lastReadMessageId: lastSeen._id,
      lastReadMessageCreatedAt: lastSeen.createdAt,
      readAt,
      modifiedCount,
    });
    await notifyConversationUpdated(req, req.conversation);
  }
  return res.status(200).json({ modifiedCount });
};

export const getMessages = async (req, res) => {
  const { page, perPage } = req.query;
  const filter = { conversationId: req.conversation._id };

  const [totalMessages, messages] = await Promise.all([
    Message.countDocuments(filter),
    Message.find(filter)
      .select('_id conversationId senderId text readAt createdAt updatedAt')
      .sort({ createdAt: -1, _id: -1 })
      .skip((page - 1) * perPage)
      .limit(perPage)
      .lean(),
  ]);

  return res.status(200).json({
    page,
    perPage,
    totalMessages,
    totalPages: Math.ceil(totalMessages / perPage),
    messages,
  });
};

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

    const payload = message.toObject({ versionKey: false });
    const { buyerId, sellerId } = req.conversation;
    const io = req.app.get('io');
    io?.to([getUserRoom(buyerId), getUserRoom(sellerId)]).emit('message:new', payload);
    await notifyConversationUpdated(req, req.conversation);

    return res.status(201).json(payload);
  } catch (error) {
    if (isHttpError(error)) throw error;
    throw createHttpError(500, 'Failed to send message', { cause: error });
  }
};
