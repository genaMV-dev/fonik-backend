import { Server } from 'socket.io';
import cookieParser from 'cookie-parser';
import { socketAuth } from './socketAuth.js';

export const getUserRoom = (userId) => `user:${userId}`;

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

  io.on('connection', (socket) => {
    socket.join(getUserRoom(socket.data.userId));
  });

  return io;
};
