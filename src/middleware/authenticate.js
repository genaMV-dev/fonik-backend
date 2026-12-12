import { getSessionUser } from '../services/auth.js';

export const authenticate = async (req, res, next) => {
  req.user = await getSessionUser(req.cookies);
  next();
};

export const optionalAuthenticate = async (req, res, next) => {
  const { sessionId, accessToken } = req.cookies;

  if (!sessionId || !accessToken) {
    return next();
  }

  try {
    await authenticate(req, res, next);
  } catch {
    next();
  }
};
