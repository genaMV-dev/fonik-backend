import { getSessionUser } from '../services/auth.js';

export const socketAuth = async (socket, next) => {
  try {
    const user = await getSessionUser(socket.request.cookies, '_id');
    socket.data.userId = user.id;
  } catch (error) {
    const unauthorized = error.status === 401;
    const failure = new Error(unauthorized ? 'Unauthorized' : 'Authentication failed');
    failure.data = { code: unauthorized ? 'UNAUTHORIZED' : 'AUTH_ERROR' };
    return next(failure);
  }

  next();
};
