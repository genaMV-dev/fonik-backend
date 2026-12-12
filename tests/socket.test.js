import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import bcrypt from 'bcrypt';
import express from 'express';
import cookieParser from 'cookie-parser';
import authRoutes from '../src/routes/authRoutes.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as connect } from 'socket.io-client';
import { Conversation } from '../src/models/conversation.js';
import { Session } from '../src/models/session.js';
import { User } from '../src/models/user.js';
import { createSession } from '../src/services/auth.js';
import { getUserRoom, initSocket } from '../src/socket/index.js';

const app = express();
const server = createServer(app);
const origin = 'http://localhost:3000';
const io = initSocket(server, { origin: [origin], credentials: true });
app.set('io', io);
app.use(express.json(), cookieParser(), authRoutes, errorHandler);
let database, user;

before(async () => {
  database = await MongoMemoryServer.create();
  await mongoose.connect(database.getUri('socket_test'));
  user = await User.create({
    email: randomUUID() + '@example.org',
    password: await bcrypt.hash(randomUUID(), 4),
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

after(async () => {
  await io.close();
  await mongoose.disconnect();
  await database?.stop();
});

async function connectClient(session, transport = 'websocket', claimedId = randomUUID()) {
  const extraHeaders = { Origin: origin };
  if (session) {
    extraHeaders.Cookie = `sessionId=${session.id}; accessToken=${session.accessToken}`;
  }
  const socket = connect(`http://127.0.0.1:${server.address().port}`, {
    transports: [transport],
    extraHeaders,
    auth: { userId: claimedId },
    autoConnect: false,
    reconnection: false,
    timeout: 3000,
  });
  return new Promise((resolve, reject) => {
    socket.once('connect', () => resolve(socket));
    socket.once('connect_error', (error) => {
      socket.disconnect();
      reject(error);
    });
    socket.connect();
  });
}

async function handshake(session, transport) {
  const socket = await connectClient(session, transport);
  try {
    return io.sockets.sockets.get(socket.id).data;
  } finally {
    socket.disconnect();
  }
}

test('personal rooms isolate users and track each connected device', async (t) => {
  const other = await User.create({
    email: randomUUID() + '@example.org',
    password: await bcrypt.hash(randomUUID(), 4),
  });
  const device = async (owner) => {
    const client = await connectClient(await createSession(owner._id), 'websocket', user.id);
    t.after(() => client.disconnect());
    client.on('probe', (ack) => ack(client.id));
    return client;
  };
  const first = await device(user);
  const second = await device(user);
  const outsider = await device(other);
  const room = getUserRoom(user.id);
  const recipients = () => io.to(room).timeout(3000).emitWithAck('probe');
  assert.deepEqual((await recipients()).sort(), [first.id, second.id].sort());
  assert.ok(io.sockets.adapter.rooms.get(getUserRoom(other.id)).has(outsider.id));

  for (const client of [first, second]) {
    const closed = once(io.sockets.sockets.get(client.id), 'disconnect');
    client.disconnect();
    await closed;
    if (client === first) assert.deepEqual(await recipients(), [second.id]);
  }
  assert.equal(io.sockets.adapter.rooms.has(room), false);
});

const unauthorized = { message: 'Unauthorized', data: { code: 'UNAUTHORIZED' } };

async function endReason(client, timeout = 5000) {
  const options = { signal: AbortSignal.timeout(timeout) };
  const [[event]] = await Promise.all([
    once(client, 'session:ended', options),
    once(client, 'disconnect', options),
  ]);
  return event.reason;
}

test('a new login revokes the previous socket and enables a fresh connection', async (t) => {
  const password = randomUUID();
  const account = await User.create({
    email: randomUUID() + '@example.org',
    password: await bcrypt.hash(password, 4),
  });
  const previous = await createSession(account._id);
  const client = await connectClient(previous);
  t.after(() => client.disconnect());
  const [reason, response] = await Promise.all([
    endReason(client),
    fetch(`http://127.0.0.1:${server.address().port}/auth/login`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: account.email, password }),
    }),
  ]);
  assert.equal(response.status, 200);
  assert.equal(reason, 'revoked');
  await assert.rejects(handshake(previous), unauthorized);
  await response.body.cancel();
  await reconnect(client, response);
  assert.ok(io.sockets.adapter.rooms.get(getUserRoom(account.id)).has(client.id));
});

async function reconnect(client, response) {
  const cookie = response.headers.getSetCookie().map((v) => v.split(';')[0]).join('; ');
  client.io.opts.extraHeaders.Cookie = cookie;
  const ready = once(client, 'connect', { signal: AbortSignal.timeout(5000) });
  client.connect();
  await ready;
  return cookie;
}

test('external session revocation disconnects an active socket', async (t) => {
  const session = await createSession(user._id);
  const client = await connectClient(session);
  t.after(() => client.disconnect());
  // Allow the immediate handshake recheck to finish before testing periodic checks.
  await delay(250);
  const ended = endReason(client, 35000);
  await Session.deleteOne({ _id: session._id });
  assert.equal(await ended, 'revoked');
});

test('access expiry closes an established connection', async () => {
  const session = await createSession(user._id);
  session.accessTokenValidUntil = new Date(Date.now() + 1200);
  await session.save();
  const client = await connectClient(session);
  assert.equal(await endReason(client), 'expired');
  await assert.rejects(handshake(session), unauthorized);
});

test('refresh and logout disconnect only the affected session', async (t) => {
  const session = await createSession(user._id);
  const first = await connectClient(session);
  const second = await connectClient(session, 'polling');
  const separate = await connectClient(await createSession(user._id));
  t.after(() => [first, second, separate].forEach((client) => client.disconnect()));
  const post = (path, cookie) =>
    fetch(`http://127.0.0.1:${server.address().port}/auth/${path}`, {
      method: 'POST',
      headers: { Cookie: cookie },
    });
  const old = `sessionId=${session.id}; refreshToken=${session.refreshToken}`;
  const ended = Promise.all([endReason(first), endReason(second)]);
  const response = await post('refresh', old);
  assert.equal(response.status, 200);
  assert.deepEqual(await ended, ['refreshed', 'refreshed']);
  assert.equal((await post('refresh', old)).status, 401);
  await assert.rejects(handshake(session), unauthorized);

  const cookie = await reconnect(first, response);
  assert.ok(io.sockets.adapter.rooms.get(getUserRoom(user.id)).has(first.id));
  const logout = endReason(first);
  assert.equal((await post('logout', cookie)).status, 204);
  assert.equal(await logout, 'logout');
  assert.ok(separate.connected);
});

test('typing is private, transient and shared across devices', async (t) => {
  const account = () => User.create({
    email: randomUUID() + '@example.org',
    password: user.password,
  });
  const seller = await account();
  const outsider = await account();
  const chat = await Conversation.create({
    phoneId: new mongoose.Types.ObjectId(),
    buyerId: user._id,
    sellerId: seller._id,
  });
  const payload = { conversationId: chat.id };
  const expected = { ...payload, userId: user.id };
  const device = async (owner) => {
    const client = await connectClient(await createSession(owner._id));
    t.after(() => client.disconnect());
    return client;
  };
  const first = await device(user);
  const second = await device(user);
  const recipient = await device(seller);
  const unrelated = await device(outsider);
  const events = [];
  const leaks = [];
  for (const event of ['typing:start', 'typing:stop']) {
    recipient.on(event, (data) => events.push([event, data]));
    for (const client of [first, second, unrelated]) {
      client.on(event, () => leaks.push(event));
    }
  }
  const emit = (client, event, data = payload) =>
    client.timeout(3000).emitWithAck(event, data);
  const waitForStop = () =>
    once(recipient, 'typing:stop', { signal: AbortSignal.timeout(8000) });
  assert.deepEqual(await emit(unrelated, 'typing:start'), { ok: false });
  assert.deepEqual(await emit(first, 'typing:start', expected), { ok: false });
  assert.deepEqual(await emit(first, 'typing:start', {}), { ok: false });
  const stopped = waitForStop();
  assert.deepEqual(await emit(first, 'typing:start'), { ok: true });
  await emit(first, 'typing:start');
  await emit(second, 'typing:start');
  await emit(first, 'typing:stop');
  second.disconnect();
  await stopped;
  const expired = waitForStop();
  await emit(first, 'typing:start');
  await expired;
  const cycle = [['typing:start', expected], ['typing:stop', expected]];
  assert.deepEqual(events, [...cycle, ...cycle]);
  assert.deepEqual(leaks, []);
});

test('both transports derive identity only from the session', async () => {
  const session = await createSession(user._id);
  for (const transport of ['polling', 'websocket']) {
    assert.deepEqual(await handshake(session, transport), { userId: user.id });
    await assert.rejects(handshake(null, transport), unauthorized);
  }
});

test('invalid, expired and revoked sessions cannot connect', async () => {
  const session = await createSession(user._id);
  for (const id of ['invalid', session.id]) {
    await assert.rejects(handshake({ id, accessToken: randomUUID() }), unauthorized);
  }
  session.accessTokenValidUntil = new Date(0);
  await session.save();
  await assert.rejects(handshake(session), unauthorized);
  const revoked = await createSession(user._id);
  await Session.deleteOne({ _id: revoked._id });
  await assert.rejects(handshake(revoked), unauthorized);
  const orphan = await createSession(new mongoose.Types.ObjectId());
  await assert.rejects(handshake(orphan), unauthorized);
});
