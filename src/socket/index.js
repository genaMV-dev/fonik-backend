import { Server } from 'socket.io';

export const initSocket = (httpServer, corsOptions) => {
  return new Server(httpServer, {
    cors: corsOptions,
    // WebSocket connections also need an explicit browser origin check.
    allowRequest: (req, callback) => {
      const { origin } = req.headers;
      callback(null, origin === undefined || corsOptions.origin.includes(origin));
    },
  });
};
