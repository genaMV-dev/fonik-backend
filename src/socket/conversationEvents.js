import { Conversation } from '../models/conversation.js';
import { conversationSummaryStages } from '../services/conversations.js';
import { getUserRoom } from './index.js';

const pending = new Map();

export const notifyConversationUpdated = async (req, conversation) => {
  const io = req.app.get('io');
  if (!io) return;

  const { _id, buyerId, sellerId } = conversation;
  const recipients = [buyerId, sellerId].filter((id) =>
    io.sockets.adapter.rooms.has(getUserRoom(id))
  );
  if (!recipients.length) return;

  const send = async (userId) => {
    try {
      const [summary] = await Conversation.aggregate([
        { $match: { _id, buyerId, sellerId } },
        ...conversationSummaryStages(userId),
      ]);
      if (summary) io.to(getUserRoom(userId)).emit('conversation:updated', summary);
    } catch (error) {
      // A notification failure must not invalidate a committed write.
      req.log?.error({ errorType: error.name }, 'Conversation notification failed');
    }
  };

  // Serialize snapshots per chat so a slower query cannot overwrite newer counts.
  const key = _id.toString();
  const previous = pending.get(key) ?? Promise.resolve();
  const update = previous.then(() => Promise.all(recipients.map(send)));
  pending.set(key, update);
  try {
    await update;
  } finally {
    if (pending.get(key) === update) pending.delete(key);
  }
};
