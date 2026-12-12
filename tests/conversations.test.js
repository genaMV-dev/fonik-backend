import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { after, before, test } from 'node:test';
import bcrypt from 'bcrypt';
import { errors } from 'celebrate';
import cookieParser from 'cookie-parser';
import express from 'express';
import mongoose from 'mongoose';
import { MongoMemoryReplSet } from 'mongodb-memory-server';
import swaggerUi from 'swagger-ui-express';
import spec from '../src/swagger.json' with { type: 'json' };
import { BATTERY, CONDITIONS, INUSE, STORAGE } from '../src/constants/phoneConst.js';
import { errorHandler } from '../src/middleware/errorHandler.js';
import { Conversation } from '../src/models/conversation.js';
import { Message } from '../src/models/message.js';
import { Phone } from '../src/models/phone.js';
import { User } from '../src/models/user.js';
import router from '../src/routes/conversationsRoutes.js';
import { createSession } from '../src/services/auth.js';

let replica, server, seller, buyer, outsider;
const headers = new Map();

before(async () => {
  replica = await MongoMemoryReplSet.create({ replSet: { count: 1 } });
  await mongoose.connect(replica.getUri('fonik_test'));
  await Promise.all(Object.values(mongoose.models).map((model) => model.init()));
  seller = await account('Seller');
  buyer = await account();
  outsider = await account('Visitor');
  const app = express();
  app.use('/docs', swaggerUi.serve, swaggerUi.setup(spec));
  app.use(express.json(), cookieParser(), router, errors(), errorHandler);
  server = app.listen(0, '127.0.0.1');
  await once(server, 'listening');
});

after(async () => {
  server?.close();
  try {
    await mongoose.disconnect();
  } finally {
    await replica?.stop();
  }
});

async function account(name) {
  const user = await User.create({
    username: name,
    email: randomUUID() + '@example.org',
    password: await bcrypt.hash(randomUUID(), 4),
  });
  const session = await createSession(user._id);
  headers.set(user, `sessionId=${session.id}; accessToken=${session.accessToken}`);
  return user;
}

async function listing() {
  return Phone.create({
    userId: seller._id,
    author: seller.username,
    name: 'Demo phone',
    description: 'Test listing',
    price: 100,
    storage: STORAGE[0],
    battery: BATTERY[0],
    inUse: INUSE[0],
    conditions: CONDITIONS[0],
    photo: 'https://example.org/phone.jpg',
  });
}

async function request(user, method, path, status, body) {
  const url = `http://127.0.0.1:${server.address().port}/conversations${path}`;
  const response = await fetch(url, {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...(user && { Cookie: headers.get(user) }),
    },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  const expected = Array.isArray(status) ? status : [status];
  assert.ok(expected.includes(response.status), `${method} ${path}: ${response.status}`);
  return { status: response.status, data };
}

async function openChat() {
  const phone = await listing();
  const { data } = await request(buyer, 'POST', '', 201, { phoneId: phone.id });
  return data._id;
}

async function send(user, chat, text) {
  return (await request(user, 'POST', '/' + chat + '/messages', 201, { text })).data;
}

async function summary(user, chat) {
  const { data } = await request(user, 'GET', '?perPage=50', 200);
  return data.conversations.find((item) => item._id === chat);
}

test('concurrent creation returns one conversation per buyer and listing', async () => {
  const { id: phoneId } = await listing();
  const create = () => request(buyer, 'POST', '', [200, 201], { phoneId });
  const results = await Promise.all([create(), create()]);
  assert.deepEqual(results.map((r) => r.status).sort(), [200, 201]);
  assert.equal(results[0].data._id, results[1].data._id);
  assert.equal(await Conversation.countDocuments({ phoneId }), 1);
  await request(seller, 'POST', '', 400, { phoneId });
  await request(buyer, 'POST', '', 404, { phoneId: new mongoose.Types.ObjectId() });
  await request(buyer, 'POST', '', 400, { phoneId: 'bad' });
  await request(buyer, 'POST', '', 400, { phoneId, sellerId: outsider.id });
});

test('authentication, membership and input checks precede writes', async () => {
  const chat = await openChat();
  const path = '/' + chat + '/messages';
  for (const [method, suffix] of [
    ['GET', ''],
    ['POST', ''],
    ['GET', path],
    ['POST', path],
    ['PATCH', '/' + chat + '/read'],
  ]) {
    await request(null, method, suffix, 401);
    if (suffix) await request(outsider, method, suffix, 404);
  }
  assert.equal((await request(outsider, 'GET', '', 200)).data.totalConversations, 0);
  for (const body of [{}, { text: '  ' }, { text: 'Hi', senderId: seller.id }]) {
    await request(buyer, 'POST', path, 400, body);
  }
  for (const suffix of ['', path]) {
    await request(buyer, 'GET', suffix + '?page=0', 400);
    await request(buyer, 'GET', suffix + '?perPage=51', 400);
  }
  await request(buyer, 'PATCH', '/' + chat + '/read', 400, { lastReadMessageId: 'bad' });
  assert.equal((await request(buyer, 'GET', path, 200)).data.messages.length, 0);
});

test('both participants see the correct unread count and public profile', async () => {
  const chat = await openChat();
  const read = (user, lastReadMessageId, status = 200) =>
    request(user, 'PATCH', '/' + chat + '/read', status, { lastReadMessageId });
  const empty = await summary(buyer, chat);
  assert.equal(empty.lastMessage, null);
  assert.equal(empty.unreadCount, 0);
  assert.equal(empty.participant.username, 'Seller');
  assert.equal(empty.phone.price, 100);
  const first = await send(buyer, chat, '  First  ');
  const second = await send(buyer, chat, 'Second');
  const third = await send(buyer, chat, 'Third');
  assert.equal(first.text, 'First');
  const inbox = await summary(seller, chat);
  assert.deepEqual(Object.keys(inbox.participant).sort(), ['_id', 'avatar', 'username']);
  assert.equal(inbox.participant.username, null);
  assert.equal(inbox.unreadCount, 3);
  assert.equal(inbox.lastMessage._id, third._id);
  assert.equal(inbox.lastMessageAt, third.createdAt);
  const page = await request(seller, 'GET', '/' + chat + '/messages?perPage=2&page=2', 200);
  assert.equal(page.data.totalPages, 2);
  assert.deepEqual(page.data.messages.map((m) => m._id), [first._id]);
  assert.equal((await read(buyer, third._id)).data.modifiedCount, 0);
  assert.equal((await read(seller, second._id)).data.modifiedCount, 2);
  assert.equal((await summary(seller, chat)).unreadCount, 1);
  const previous = (await Message.findById(first._id)).readAt;
  assert.equal((await read(seller, third._id)).data.modifiedCount, 1);
  assert.equal((await read(seller, third._id)).data.modifiedCount, 0);
  assert.deepEqual((await Message.findById(first._id)).readAt, previous);
  assert.equal((await summary(seller, chat)).unreadCount, 0);
  const reply = await send(seller, chat, 'Reply');
  assert.equal((await summary(buyer, chat)).unreadCount, 1);
  await read(buyer, reply._id);
  assert.equal((await summary(buyer, chat)).unreadCount, 0);
  const other = await openChat();
  const newer = await send(seller, other, 'Different listing');
  await read(buyer, newer._id, 404);
  const list = await request(buyer, 'GET', '?perPage=1', 200);
  assert.equal(list.data.conversations[0]._id, other);
  assert.equal((await summary(buyer, other)).unreadCount, 1);
  await Phone.deleteOne({ _id: empty.phone._id });
  assert.equal((await summary(buyer, chat)).phone, null);
  const history = await request(buyer, 'GET', '/' + chat + '/messages', 200);
  assert.deepEqual(history.data.messages.map((m) => m.text), [
    'Reply',
    'Third',
    'Second',
    'First',
  ]);
});

test('equal timestamps use message IDs for pagination and read boundaries', async () => {
  const chat = await openChat();
  const createdAt = new Date();
  const messages = await Message.insertMany(
    ['One', 'Two', 'Three'].map((text) => ({
      conversationId: chat,
      senderId: seller._id,
      createdAt,
      text,
    }))
  );
  const path = '/' + chat;
  const { data } = await request(buyer, 'GET', path + '/messages?perPage=2', 200);
  assert.deepEqual(data.messages.map((m) => m.text), ['Three', 'Two']);
  const read = await request(buyer, 'PATCH', path + '/read', 200, {
    lastReadMessageId: messages[1].id,
  });
  assert.equal(read.data.modifiedCount, 2);
  assert.equal((await Message.findById(messages[2].id)).readAt, null);
  assert.equal((await summary(buyer, chat)).unreadCount, 1);
});

test('a failed conversation update rolls back the inserted message', async () => {
  const chat = await openChat();
  // Force a database rejection on the second write inside the transaction.
  const collMod = Conversation.collection.name;
  await mongoose.connection.db.command({ collMod, validator: { lastMessage: null } });
  try {
    await request(buyer, 'POST', '/' + chat + '/messages', 500, { text: 'Rollback' });
    assert.equal(await Message.countDocuments({ conversationId: chat }), 0);
    assert.equal((await Conversation.findById(chat)).lastMessage, null);
  } finally {
    await mongoose.connection.db.command({ collMod, validator: {} });
  }
});

test('Swagger UI serves the five authenticated operations', async () => {
  const url = `http://127.0.0.1:${server.address().port}/docs/`;
  assert.match(await (await fetch(url)).text(), /swagger-ui/);
  const script = await (await fetch(url + 'swagger-ui-init.js')).text();
  assert.equal(router.stack.length, 5);
  for (const { route } of router.stack) {
    const path = route.path.replace(':conversationId', '{conversationId}');
    const [method] = Object.keys(route.methods);
    assert.ok(script.includes(path));
    assert.deepEqual(spec.paths[path][method].security, [
      { accessTokenCookie: [], sessionIdCookie: [] },
    ]);
  }
});
