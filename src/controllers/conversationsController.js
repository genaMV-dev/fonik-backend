import createHttpError from 'http-errors';
import { Conversation } from '../models/conversation.js';
import { conversationSummaryStages } from '../services/conversations.js';
import { notifyConversationUpdated } from '../socket/conversationEvents.js';
import { watchNewConversation } from '../socket/onlineUsers.js';
import { Phone } from '../models/phone.js';
import { User } from '../models/user.js';

export const getConversations = async (req, res) => {
  const { page, perPage } = req.query;
  const userId = req.user._id;
  const filter = { $or: [{ buyerId: userId }, { sellerId: userId }] };

  const [totalConversations, conversations] = await Promise.all([
    Conversation.countDocuments(filter),
    Conversation.aggregate([
      { $match: filter },
      { $sort: { lastMessageAt: -1, _id: -1 } },
      { $skip: (page - 1) * perPage },
      { $limit: perPage },
      ...conversationSummaryStages(userId),
    ]),
  ]);

  return res.status(200).json({
    page,
    perPage,
    totalConversations,
    totalPages: Math.ceil(totalConversations / perPage),
    conversations,
  });
};

export const createConversation = async (req, res) => {
  const { phoneId } = req.body;
  const buyerId = req.user._id;
  const phone = await Phone.findById(phoneId).select('userId');

  if (!phone) {
    throw createHttpError(404, 'Phone not found');
  }

  const sellerId = phone.userId;
  if (buyerId.equals(sellerId)) {
    throw createHttpError(400, 'You cannot start a conversation with yourself');
  }

  if (!(await User.exists({ _id: sellerId }))) {
    throw createHttpError(404, 'Seller not found');
  }

  const filter = { phoneId, buyerId };
  const existing = await Conversation.findOne(filter).select('-__v');
  if (existing) {
    return res.status(200).json(existing);
  }

  try {
    const conversation = await Conversation.create({ ...filter, sellerId });
    watchNewConversation(req.app.get('io'), conversation);
    await notifyConversationUpdated(req, conversation);
    return res.status(201).json(conversation.toObject({ versionKey: false }));
  } catch (error) {
    // A concurrent request may have created the same conversation first.
    if (error.code === 11000 && error.keyPattern?.phoneId && error.keyPattern.buyerId) {
      const conversation = await Conversation.findOne(filter).select('-__v');
      if (conversation) {
        return res.status(200).json(conversation);
      }
    }
    throw error;
  }
};
