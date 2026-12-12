import { getValidSession } from '../services/auth.js';
import { User } from '../models/user.js';
import createHttpError from 'http-errors';

const sessionRoom = (id) => `session:${id}`;

const endSession = (socket, reason) => {
  socket.emit('session:ended', { reason });
  socket.disconnect(true);
};

export const disconnectSession = (io, id, reason) => {
  if (!io) return;
  const room = io.in(sessionRoom(id));
  room.emit('session:ended', { reason });
  room.disconnectSockets(true);
};

export const socketAuth = async (socket, next) => {
  try {
    const session = await getValidSession(socket.request.cookies);
    if (!(await User.exists({ _id: session.userId }))) {
      throw createHttpError(401, 'Unauthorized');
    }
    socket.data.userId = String(session.userId);
    socket.expiresAt = session.accessTokenValidUntil.getTime();
  } catch (error) {
    const unauthorized = error.status === 401;
    const failure = new Error(unauthorized ? 'Unauthorized' : 'Authentication failed');
    failure.data = { code: unauthorized ? 'UNAUTHORIZED' : 'AUTH_ERROR' };
    return next(failure);
  }

  next();
};

export const monitorSession = (socket) => {
  const cookies = socket.request.cookies;
  socket.join(sessionRoom(cookies.sessionId.toLowerCase()));
  let expiry;
  const scheduleExpiry = (expiresAt) => {
    clearTimeout(expiry);
    expiry = setTimeout(() => endSession(socket, 'expired'), expiresAt - Date.now());
  };
  scheduleExpiry(socket.expiresAt);

  // Recheck after joining to cover revocation during the handshake.
  let timer;
  const verify = async () => {
    try {
      const session = await getValidSession(cookies);
      if (!socket.connected) return;
      if (!session.userId.equals(socket.data.userId)) return endSession(socket, 'revoked');
      scheduleExpiry(Math.min(socket.expiresAt, session.accessTokenValidUntil.getTime()));
      timer = setTimeout(verify, 30000);
    } catch (error) {
      if (socket.connected) {
        endSession(socket, error.status === 401 ? 'revoked' : 'unavailable');
      }
    }
  };
  socket.on('disconnect', () => {
    clearTimeout(expiry);
    clearTimeout(timer);
  });
  void verify();
};
