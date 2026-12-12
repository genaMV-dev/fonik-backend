import { Segments } from 'celebrate';
import { Conversation } from '../models/conversation.js';
import { conversationIdSchema } from '../validations/conversationsValidation.js';

const TYPING_TIMEOUT = 5000;
const payloadSchema = conversationIdSchema[Segments.PARAMS].required();

export const createTypingHandler = (io, getUserRoom) => {
  // Keep the indicator visible until the user's last typing device stops.
  const devices = new Map();

  return (socket) => {
    const { userId } = socket.data;
    let active;
    let pending;
    let timer;

    const stop = () => {
      clearTimeout(timer);
      if (!active) return;
      const { key, room, conversationId } = active;
      active = null;
      const sockets = devices.get(key);
      sockets.delete(socket.id);
      if (!sockets.size) {
        devices.delete(key);
        io.to(room).emit('typing:stop', { conversationId, userId });
      }
    };

    const refresh = () => {
      clearTimeout(timer);
      timer = setTimeout(stop, TYPING_TIMEOUT);
    };

    const handle = async (event, payload) => {
      const { error, value } = payloadSchema.validate(payload);
      if (error) return false;
      const conversationId = value.conversationId.toLowerCase();
      if (event === 'typing:stop') {
        if (pending?.conversationId === conversationId) pending = null;
        if (active?.conversationId === conversationId) stop();
        return true;
      }
      if (active?.conversationId === conversationId) {
        pending = null;
        refresh();
        return true;
      }

      const request = { conversationId };
      pending = request;
      const chat = await Conversation.findOne({
        _id: conversationId,
        $or: [{ buyerId: userId }, { sellerId: userId }],
      }).select('buyerId sellerId');
      // A stop, disconnect or newer start can arrive during the lookup.
      if (!chat || !socket.connected || pending !== request) return false;
      pending = null;
      stop();
      const peer = chat.buyerId.equals(userId) ? chat.sellerId : chat.buyerId;
      const key = `${conversationId}:${userId}`;
      const room = getUserRoom(peer);
      active = { conversationId, key, room };
      if (!devices.has(key)) {
        devices.set(key, new Set());
        io.to(room).emit('typing:start', { conversationId, userId });
      }
      devices.get(key).add(socket.id);
      refresh();
      return true;
    };

    for (const event of ['typing:start', 'typing:stop']) {
      socket.on(event, async (payload, ack) => {
        let ok = false;
        try {
          ok = await handle(event, payload);
        } catch (error) {
          console.error('Typing event failed', error.name);
        }
        if (typeof ack === 'function') ack({ ok });
      });
    }
    socket.on('disconnect', stop);
  };
};
