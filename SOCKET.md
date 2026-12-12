# Fonik ? Socket.IO client guide

Use one `socket.io-client` 4.x instance per browser tab after sign-in. Connect to
the REST API origin using the default namespace `/` and path `/socket.io/`.
Allowed browser origins are `http://localhost:3000` and
`https://fonik-inky.vercel.app`. The browser must be able to send the active
session to the API origin. Deploy over HTTPS and use `credentials: 'include'`
for cross-origin HTTP requests.

## Connecting

Register listeners before connecting to receive initial presence events.
The server identifies the user and manages room membership. In this example,
`apiOrigin` is the server URL without a path and `handlers` contains your UI callbacks.

```js
import { io } from 'socket.io-client';

export function connectChat(apiOrigin, handlers) {
  const socket = io(apiOrigin, { autoConnect: false, withCredentials: true });
  socket.on('connect', handlers.resync);
  socket.on('connect_error', handlers.connectionError);
  socket.on('disconnect', handlers.clearPresenceAndTyping);
  socket.on('message:new', handlers.upsertMessage);
  socket.on('conversation:updated', handlers.upsertConversation);
  socket.on('message:read', handlers.markRead);
  socket.on('typing:start', handlers.showTyping);
  socket.on('typing:stop', handlers.hideTyping);
  socket.on('user:online', handlers.markOnline);
  socket.on('user:offline', handlers.markOffline);
  socket.on('session:ended', handlers.sessionEnded);
  socket.connect();
  return socket;
}
```

When the component that owns the connection unmounts, call `socket.disconnect()`
and remove its listeners. Registering listeners inside `connect` would duplicate
them on every reconnection.

## Messages and conversations

Use REST to create conversations, send messages, and mark messages as read.
See the Conversations section of Swagger UI at `/docs` on the API server for
request and response schemas. Both participants receive events on all connected
devices. IDs are strings. Timestamps are ISO 8601 strings in UTC.

| REST request | Events after a successful change |
| --- | --- |
| `POST /conversations` with `phoneId` | `conversation:updated` only for a new conversation |
| `POST /conversations/:conversationId/messages` with `text` | `message:new`, then `conversation:updated` |
| `PATCH /conversations/:conversationId/read` with `lastReadMessageId` | `message:read`, then `conversation:updated` if at least one message changed |

### `message:new`

The payload matches the HTTP 201 response. It contains `_id`, `conversationId`,
`senderId`, `text`, `readAt`, `createdAt`, and `updatedAt`. For new messages,
`readAt` is `null`. The sender may receive the event before the HTTP response.
Merge both by `_id` to avoid displaying the message twice.

### `conversation:updated`

Each participant receives one personalized item in the same format as
`GET /conversations`. It contains `_id`, `participant`, `phone`, `lastMessage`,
`lastMessageAt`, and `unreadCount`.

If the user or listing was deleted, the corresponding field is `null`.
Empty conversations have `null` values for `lastMessage` and `lastMessageAt`.
Replace the item with the matching `_id` or insert it if missing. Sort by
`lastMessageAt` and then `_id`, both descending. Use the supplied `unreadCount`
directly to avoid double counting.

### `message:read`

This example shows a read receipt for two messages.

```json
{
  "conversationId": "665ab1234567890123456781",
  "readerId": "665ab1234567890123456783",
  "senderId": "665ab1234567890123456782",
  "lastReadMessageId": "665ab1234567890123456790",
  "lastReadMessageCreatedAt": "2026-12-12T12:30:00.000Z",
  "readAt": "2026-12-12T12:35:00.000Z",
  "modifiedCount": 2
}
```

Update only messages that match both `conversationId` and `senderId` and still
have `readAt === null`. Include messages created before
`lastReadMessageCreatedAt`. For messages with that exact timestamp, include only
those with `_id <= lastReadMessageId`. Set their `readAt` to the received value.

The `readerId` identifies the reader. The `modifiedCount` covers all messages
changed by this request, including those outside the loaded page. Fetching
message history does not mark messages as read.

## Typing indicators

The client emits only `typing:start` and `typing:stop`. Both accept a single
field, `conversationId`, containing a 24-character hexadecimal string.

```js
export function setTyping(socket, conversationId, active) {
  if (!socket.connected) return;
  const event = active ? 'typing:start' : 'typing:stop';
  socket.volatile.emit(event, { conversationId });
}
```

Repeat `typing:start` every 2–3 seconds while the user types. Send `typing:stop`
when the user sends the message, clears the input, or leaves the conversation.
An optional callback passed as the last argument receives `{ ok: boolean }`.
The acknowledgement confirms server processing. It does not guarantee delivery
to the other participant.

The other participant receives the same event names with `{ conversationId, userId }`.
Each socket can indicate typing in one conversation at a time. The server clears
the device's typing state after 5 seconds without updates or on disconnect.
The indicator disappears when the last active device stops typing.

## Presence

Only conversation partners receive `user:online` and `user:offline`, each carrying
`{ userId }`. The server sends the initial status for each partner when the client
connects and when two users start their first conversation together.

A user comes online when their first device connects and goes offline when
their last device disconnects. Treat presence as unknown until you receive a
status event. The server does not store a last-seen timestamp.

## Sessions and reconnection

If the server rejects a connection, check `error.data?.code` in `connect_error`.
`UNAUTHORIZED` means the session is invalid. `AUTH_ERROR` means the server could
not verify it. Transport errors may have no code.

Before forcing a disconnect, the server emits `session:ended` with a `reason` field.

| Reason | Client action |
| --- | --- |
| `expired` | Share one `POST /auth/refresh` request across pending requests. Return to sign-in if it returns 401. |
| `refreshed` | Wait for the refresh already in progress. Do not start another one. |
| `logout`, `revoked` | Clear private state. Restore chat only after confirming a new session. |
| `unavailable` | Check API availability and retry after a delay. |

After a server-initiated disconnect, explicitly call `socket.connect()` once
the session refresh has completed and the old socket has disconnected.
Coordinate refresh completion across browser tabs. Socket.IO automatically
tries to reconnect after temporary network interruptions by default.

Events may be missed during a disconnect. On every `connect`, reload
`GET /conversations` and the open conversation's history from
`GET /conversations/:conversationId/messages`. Reconcile the responses with
events received while the requests were in progress. Clear presence and typing
indicators on disconnect.

## Testing and limitations

Run `npm test` from the project root. Tests use temporary MongoDB instances
and local HTTP servers. The first run may need to download MongoDB. The
external session revocation test waits for a 30-second verification cycle.

Rooms, presence, and typing state assume a single server process. The server
detects sessions deleted directly from MongoDB during the next verification
cycle. Sending messages through REST requires MongoDB transaction support.
