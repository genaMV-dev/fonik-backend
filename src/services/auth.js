import createHttpError from 'http-errors';
import { isObjectIdOrHexString } from 'mongoose';
import { User } from '../models/user.js';
import { FIFTEEN_MINUTES, ONE_DAY } from '../constants/time.js';
import { Session } from '../models/session.js';
import crypto from 'node:crypto';

export const createSession = async (userId) => {
  const now = Date.now();

  const session = await Session.create({
    userId,
    accessToken: crypto.randomUUID(),
    refreshToken: crypto.randomUUID(),
    accessTokenValidUntil: new Date(now + FIFTEEN_MINUTES),
    refreshTokenValidUntil: new Date(now + ONE_DAY),
  });

  return session;
};

export const setSessionCookies = (res, session) => {
  res.cookie('accessToken', session.accessToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: FIFTEEN_MINUTES,
  });
  res.cookie('refreshToken', session.refreshToken, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: ONE_DAY,
  });
  res.cookie('sessionId', session._id, {
    httpOnly: true,
    secure: true,
    sameSite: 'none',
    maxAge: ONE_DAY,
  });
};

export const getValidSession = async (cookies) => {
  const { sessionId, accessToken } = cookies;

  if (!sessionId || !accessToken) {
    throw createHttpError(401, 'Missing session credentials');
  }

  if (!isObjectIdOrHexString(sessionId) || typeof accessToken !== 'string') {
    throw createHttpError(401, 'Invalid session credentials');
  }

  const session = await Session.findOne({
    _id: sessionId,
    accessToken,
  }).select('userId accessTokenValidUntil');

  if (!session) {
    throw createHttpError(401, 'Session not found');
  }

  const isAccessTokenExpired = session.accessTokenValidUntil <= new Date();

  if (isAccessTokenExpired) {
    throw createHttpError(401, 'Access token expired');
  }

  return session;
};

export const getSessionUser = async (cookies, fields = '-password') => {
  const session = await getValidSession(cookies);
  const user = await User.findById(session.userId).select(fields);

  if (!user) {
    throw createHttpError(401, 'User not found');
  }

  return user;
};
