import { Message } from '../models/message.js';
import { Phone } from '../models/phone.js';
import { User } from '../models/user.js';

export const conversationSummaryStages = (userId) => [
  {
    $set: {
      participantId: {
        $cond: [{ $eq: ['$buyerId', userId] }, '$sellerId', '$buyerId'],
      },
    },
  },
  {
    $lookup: {
      from: User.collection.name,
      localField: 'participantId',
      foreignField: '_id',
      pipeline: [
        {
          $project: {
            avatar: 1,
            // The user model defaults username to the email address.
            username: {
              $cond: [
                {
                  $regexMatch: {
                    input: { $ifNull: ['$username', ''] },
                    regex: /^[^@\s]+@[^@\s]+$/,
                  },
                },
                null,
                '$username',
              ],
            },
          },
        },
      ],
      as: 'participant',
    },
  },
  {
    $lookup: {
      from: Phone.collection.name,
      localField: 'phoneId',
      foreignField: '_id',
      pipeline: [{ $project: { name: 1, photo: 1, price: 1 } }],
      as: 'phone',
    },
  },
  {
    $lookup: {
      from: Message.collection.name,
      localField: 'lastMessage',
      foreignField: '_id',
      let: { chatId: '$_id' },
      pipeline: [
        { $match: { $expr: { $eq: ['$conversationId', '$$chatId'] } } },
        { $project: { senderId: 1, text: 1, createdAt: 1, readAt: 1 } },
      ],
      as: 'lastMessage',
    },
  },
  {
    $lookup: {
      from: Message.collection.name,
      localField: '_id',
      foreignField: 'conversationId',
      pipeline: [
        { $match: { readAt: null, senderId: { $ne: userId } } },
        { $count: 'count' },
      ],
      as: 'unread',
    },
  },
  {
    $project: {
      participant: { $ifNull: [{ $first: '$participant' }, null] },
      phone: { $ifNull: [{ $first: '$phone' }, null] },
      lastMessage: { $ifNull: [{ $first: '$lastMessage' }, null] },
      lastMessageAt: 1,
      unreadCount: { $ifNull: [{ $first: '$unread.count' }, 0] },
    },
  },
];
