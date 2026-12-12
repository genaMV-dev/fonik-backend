import createHttpError from 'http-errors';
import { Conversation } from '../models/conversation.js';
import { Phone } from '../models/phone.js';
import { User } from '../models/user.js';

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
