import { Server } from 'socket.io';
import cookieParser from 'cookie-parser';
import { monitorSession, socketAuth } from './socketAuth.js';
import { createTypingHandler } from './typingEvents.js';
import { getUserRoom, registerPresence } from './onlineUsers.js';

export { getUserRoom };

export const initSocket = (httpServer, corsOptions) => {
  const io = new Server(httpServer, {
    cors: corsOptions,
    // WebSocket connections also need an explicit browser origin check.
    allowRequest: (req, callback) => {
      const { origin } = req.headers;
      callback(null, origin === undefined || corsOptions.origin.includes(origin));
    },
  });

  io.engine.use(cookieParser());
  io.use(socketAuth);

  const registerTyping = createTypingHandler(io, getUserRoom);
  io.on('connection', (socket) => {
    monitorSession(socket);
    socket.join(getUserRoom(socket.data.userId));
    registerPresence(io, socket);
    registerTyping(socket);
  });

  return io;
};
