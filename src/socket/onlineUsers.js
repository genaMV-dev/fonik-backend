import { Conversation } from '../models/conversation.js';

export const getUserRoom = (userId) => `user:${userId}`;

// Only sockets belonging to a conversation partner can observe this user.
const observers = (id) => `presence:${id}`;

const sendStatus = (target, userId, online) => {
  target.emit(online ? 'user:online' : 'user:offline', { userId });
};

export const registerPresence = async (io, socket) => {
  const { userId } = socket.data;
  const rooms = io.sockets.adapter.rooms;
  const room = getUserRoom(userId);
  if (rooms.get(room)?.size === 1) {
    sendStatus(io.to(observers(userId)), userId, true);
  }

  socket.on('disconnect', () => {
    if (!rooms.has(room)) sendStatus(io.to(observers(userId)), userId, false);
  });

  try {
    const chats = await Conversation.find({
      $or: [{ buyerId: userId }, { sellerId: userId }],
    })
      .select('buyerId sellerId -_id')
      .lean();
    if (!socket.connected) return;

    const peers = new Set();
    for (const { buyerId, sellerId } of chats) {
      peers.add(String(buyerId.equals(userId) ? sellerId : buyerId));
    }
    for (const peer of peers) {
      if (socket.rooms.has(observers(peer))) continue;
      socket.join(observers(peer));
      sendStatus(socket, peer, rooms.has(getUserRoom(peer)));
    }
  } catch (error) {
    console.error('Presence lookup failed', error.name);
  }
};

export const watchNewConversation = (io, { buyerId, sellerId }) => {
  if (!io) return;
  for (const [owner, peer] of [[buyerId, sellerId], [sellerId, buyerId]]) {
    const rooms = io.sockets.adapter.rooms;
    const room = getUserRoom(owner);
    if (!rooms.has(room)) continue;
    const target = io.in(room).except(observers(peer));
    sendStatus(target, String(peer), rooms.has(getUserRoom(peer)));
    target.socketsJoin(observers(peer));
  }
};
