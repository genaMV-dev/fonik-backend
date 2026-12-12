import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { after, before, test } from 'node:test';
import bcrypt from 'bcrypt';
import mongoose from 'mongoose';
import { MongoMemoryServer } from 'mongodb-memory-server';
import { io as connect } from 'socket.io-client';
import { Conversation } from '../src/models/conversation.js';
import { Session } from '../src/models/session.js';
import { User } from '../src/models/user.js';
import { createSession } from '../src/services/auth.js';
import { getUserRoom, initSocket } from '../src/socket/index.js';

const server = createServer();
const origin = 'http://localhost:3000';
const io = initSocket(server, { origin: [origin], credentials: true });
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
