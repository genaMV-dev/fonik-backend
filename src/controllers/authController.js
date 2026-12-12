import { User } from '../models/user.js';
import createHttpError from 'http-errors';
import bcrypt from 'bcrypt';
import { createSession, setSessionCookies } from '../services/auth.js';
import { Session } from '../models/session.js';
import { disconnectSession } from '../socket/socketAuth.js';
import { isObjectIdOrHexString } from 'mongoose';

export const registerUser = async (req, res) => {
  const exitUser = await User.findOne({
    email: req.body.email,
  });

  if (exitUser) {
    throw createHttpError(400, 'Email is already in use');
  }

  const hashedPassword = await bcrypt.hash(req.body.password, 10);

  const user = await User.create({
    username: req.body.username,
    email: req.body.email,
    password: hashedPassword,
  });

  const newSession = await createSession(user._id);
  setSessionCookies(res, newSession);

  res.status(201).json(user);
};

export const loginUser = async (req, res) => {
  const user = await User.findOne({
    email: req.body.email,
  });

  if (!user) {
    throw createHttpError(401, 'Invalid credentials');
  }

  const isValidPassword = await bcrypt.compare(req.body.password, user.password);

  if (!isValidPassword) {
    throw createHttpError(401, 'Invalid credentials');
  }

  const previous = await Session.findOneAndDelete({ userId: user._id }).select('_id');
  if (previous) disconnectSession(req.app.get('io'), previous.id, 'revoked');

  const newSession = await createSession(user._id);
  setSessionCookies(res, newSession);

  const userData = user.toObject();

  res.status(200).json({
    ...userData,
    accessToken: newSession.accessToken,
    refreshToken: newSession.refreshToken,
    sessionId: newSession._id,
  });
};

export const logoutUser = async (req, res) => {
  if (isObjectIdOrHexString(req.cookies.sessionId)) {
    const session = await Session.findByIdAndDelete(req.cookies.sessionId).select('_id');
    if (session) disconnectSession(req.app.get('io'), session.id, 'logout');
  }

  res.clearCookie('accessToken');
  res.clearCookie('refreshToken');
  res.clearCookie('sessionId');

  res.status(204).send();
};

export const refreshUserSession = async (req, res) => {
  const { sessionId, refreshToken } = req.cookies;

  if (!isObjectIdOrHexString(sessionId) || typeof refreshToken !== 'string' || !refreshToken) {
    throw createHttpError(401, 'Missing tokens');
  }

  const session = await Session.findOneAndDelete({
    _id: sessionId,
    refreshToken,
  });

  if (!session) {
    throw createHttpError(401, 'No session');
  }

  const isRefreshTokenExpired = session.refreshTokenValidUntil < new Date();

  if (isRefreshTokenExpired) {
    disconnectSession(req.app.get('io'), session.id, 'expired');

    res.clearCookie('accessToken');
    res.clearCookie('refreshToken');
    res.clearCookie('sessionId');

    throw createHttpError(401, 'Session expired');
  }

  disconnectSession(req.app.get('io'), session.id, 'refreshed');
  const newSession = await createSession(session.userId);
  setSessionCookies(res, newSession);

  res.status(200).json({
    message: 'Refresh success!',
  });
};
