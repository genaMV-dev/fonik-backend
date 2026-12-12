# Fonik Backend

## Working agreements

- Follow the existing project architecture and conventions.
- Before implementing complex functionality, propose a plan and wait for the
  user's confirmation.
- Change only files directly related to the task. Preserve unrelated user edits.
- Obtain the user's permission before installing dependencies.
- Never modify `.env` or disclose confidential data. Keep secrets, credentials,
  cookies and tokens out of logs, documentation, examples and reports.
- Obtain the user's permission before committing, pushing or deploying.
- After each task, report the files changed, checks performed, results and any
  relevant checks that could not be run.

## Purpose and stack

Fonik is a mobile phone marketplace backend with REST and Socket.IO APIs.
Users can register, sign in, manage profiles and avatars, browse listings,
manage their own listings and add phones to a basket. Buyers and sellers can
chat privately about a listing.

- Runtime and HTTP layer — Node.js, JavaScript ES modules and Express 5.
- Persistence — MongoDB through Mongoose.
- Authentication — bcrypt, UUID tokens from Node.js crypto, cookie-parser and
  database-backed sessions.
- Request processing — CORS, Celebrate with Joi, Multer, pino-http and http-errors.
- Media storage — Cloudinary.
- Configuration and development — dotenv, Nodemon, ESLint and Prettier settings.
- API documentation — swagger-autogen and swagger-ui-express.
- Real-time communication — Socket.IO 4 and the client contract in `SOCKET.md`.
- Integration tests — Node.js test runner, mongodb-memory-server and socket.io-client.

## Architecture

`src/server.js` creates one HTTP server for Express and Socket.IO. It shares
CORS settings, stores the Socket.IO instance with `app.set('io', ...)` and
connects to MongoDB before calling `httpServer.listen()`.
Routers define full paths. Requests pass through route-specific middleware to
controllers, which use Mongoose models, services and utilities.

| Location under `src/` | Responsibility |
| --- | --- |
| `constants/` | Phone attribute values and token lifetimes |
| `controllers/` | HTTP handlers for authentication, phones, users, conversations and messages |
| `db/` | MongoDB connection |
| `middleware/` | Authentication, conversation access, logging, uploads, missing routes and errors |
| `models/` | User, Phone, Session, Conversation and Message schemas and models |
| `routes/` | Express routers and middleware ordering |
| `services/` | Session creation and validation, cookie setup and conversation summaries |
| `socket/` | Socket.IO initialization, session monitoring, rooms, presence, typing and conversation updates |
| `utils/` | Cloudinary upload helpers |
| `validations/` | Celebrate and Joi request schemas |
| `swagger.js`, `swagger.json` | OpenAPI generator configuration and generated document |

## Code style and naming

- Use ES module imports with explicit `.js` extensions for local files. Follow
  existing named exports for handlers and models and default exports for routers.
- Follow `.editorconfig`, `.prettierrc` and `eslint.config.js`. Use UTF-8, LF,
  two spaces, single quotes, semicolons, ES5 trailing commas, parentheses around
  arrow parameters and a final newline. Prettier's print width is 90.
- Use lower camel case for files, variables and functions. Follow nearby file
  names such as `phone.js`, `phonesController.js`, `phonesRoutes.js` and
  `phonesValidation.js`. Preserve existing singular and plural forms.
- Use PascalCase for models (`Phone`), UPPER_SNAKE_CASE for shared constants
  (`FIFTEEN_MINUTES`) and descriptive verb phrases for handlers (`getMyPhones`).
  Name validation schemas with the `Schema` suffix.
- Use async/await for asynchronous operations. Keep comments focused on why
  a decision was made. Avoid unrelated formatting and refactoring.

## Database and models

- Reuse the Mongoose connection in `db/connectMongoDB.js` and read configuration
  from the environment. Keep database connection setup out of request handlers.
- Define schemas in `models/` with explicit types, required fields, relevant
  constraints and timestamps. Reuse shared enum values from `constants/`.
- Preserve existing relationships. `Phone.userId` and `Session.userId` identify
  users. `User.phonesInBasket` stores references to phones.
- Build filters from validated inputs. Scope owner-only writes by the authenticated
  user's ID. Enable `runValidators` for updates that rely on schema validation.
- Select only the fields needed for a response. Keep public profiles free of
  passwords, email addresses and basket contents.
- For paginated lists, use the same filter for counting and fetching documents.
  Preserve the endpoint's pagination limits, defaults and response shape.

## Routes, controllers, middleware and validation

- Define routes with Express Router in `routes/`. Mount new routers in
  `server.js`. Place literal paths such as `/phones/my` before parameterized
  paths such as `/phones/:phoneId`.
- Compose authentication, parsing, validation and controllers in the router.
  Authenticate protected requests before processing uploads. Parse multipart
  fields with Multer before validating the parsed body.
- Keep controllers responsible for request handling, model calls and HTTP
  responses. Reuse services for shared business logic and utilities for external
  integrations. Preserve existing status codes and response formats unless the
  task explicitly changes the API contract.
- Put reusable middleware in `middleware/`. Return a response, call `next()`
  or propagate an error. Avoid continuing after sending a response.
- Define Joi schemas in `validations/` and apply them with `celebrate()`.
  Validate body, query and route parameters as applicable, including ObjectIds
  and pagination bounds. Keep creation requirements aligned with Mongoose.
  Allow only supported fields in partial updates.

## Error handling

- Use `createHttpError` from `http-errors` for expected HTTP failures. Use 400
  for invalid input, 401 for missing or invalid authentication, 403 for denied
  access and 404 for missing resources, respecting existing endpoint contracts.
- Let Express 5 propagate rejected async handlers. Forward callback errors with
  `next(error)`. Avoid swallowing unexpected database or integration failures.
- Preserve the order after the routers — `notFoundHandler`, Celebrate's
  `errors()`, then `errorHandler`. Keep internal error details and stack traces
  out of client responses.

## Authentication and security

- Reuse `services/auth.js` for session creation and cookies. The current flow
  uses UUID tokens stored in MongoDB. Access tokens last 15 minutes and refresh
  tokens last one day. Preserve HttpOnly, Secure and SameSite=None cookie settings.
- Use `authenticate` for protected routes and `optionalAuthenticate` for public
  routes with personalized results. Derive ownership from `req.user._id`.
- Hash passwords with bcrypt and verify them with `bcrypt.compare`. Explicitly
  select safe response fields. `User.toObject()` bypasses the password removal
  in `User.toJSON()`. Never expose password hashes or add tokens to JSON responses.
- Keep credentialed CORS restricted to approved origins. Reuse the existing
  Multer image upload limit of 2 MiB and Cloudinary helpers. Validate uploads
  and check permissions before storing files whenever possible.

## Conversations and messages

- Keep all five messaging routes in `src/routes/conversationsRoutes.js`.
  Use REST for persistent changes. Socket.IO delivers notifications and handles
  transient typing and presence state.
- For `POST /conversations`, accept only `phoneId`. Derive the buyer from
  `req.user._id` and the seller from `Phone.userId`. Reject self-conversations.
  Preserve the unique index on `{ phoneId, buyerId }`. Return 201 for creation
  and 200 for an existing conversation, including concurrent requests.
- For routes under `/conversations/:conversationId`, authenticate, validate
  the ID and run `checkConversationAccess` before using `req.conversation`.
  Return 404 for both missing and inaccessible conversations.
- For `POST /conversations/:conversationId/messages`, derive the sender from
  the session. Save the message and update `lastMessage` and `lastMessageAt`
  in the same transaction. MongoDB must support transactions. Emit
  `message:new` only after commit and keep its payload aligned with HTTP 201.
- Reuse `conversationSummaryStages` from `src/services/conversations.js` for
  `GET /conversations` and `conversation:updated`. Compute the other participant
  and incoming `unreadCount` separately for each viewer. Hide email-like usernames.
  Preserve conversations with missing listings or participants and empty chats.
- Both lists start at page 1 and allow 1–50 items per page. Conversations default
  to 10, ordered by `lastMessageAt`. Message history defaults to 30, ordered by
  `createdAt`. Sort both descending with descending `_id` as the tie-breaker.
- Fetching history leaves read state unchanged. For
  `PATCH /conversations/:conversationId/read`,
  verify that `lastReadMessageId` belongs to the chat. Update only unread incoming
  messages through that inclusive `(createdAt, _id)` boundary. Preserve prior
  timestamps. Emit `message:read` and update summaries only when `modifiedCount`
  is positive.

## Socket.IO

- Follow `SOCKET.md` for event names, payloads, acknowledgements and reconnection.
  Keep it in English and update it alongside event contract changes.
- Reuse `getValidSession` in `services/auth.js` and `socketAuth` in
  `socket/socketAuth.js`. Trust only `socket.data.userId` for socket identity.
  Keep the WebSocket origin check aligned with credentialed HTTP CORS.
- Use `monitorSession` to enforce access expiry and recheck revocation every
  30 seconds. Use `disconnectSession` when replacing or removing a session.
  Send `session:ended` to affected connections only. After refresh, the client
  reconnects and reloads current state through REST.
- Access Socket.IO from controllers via `req.app.get('io')`. Use `getUserRoom`
  for delivery to all devices of each participant. Keep room membership
  server-controlled. Reuse `notifyConversationUpdated` for personalized updates.
  Preserve per-chat ordering and avoid emitting events for rolled-back writes.
- Limit `user:online` and `user:offline` to conversation partners. Preserve
  initial status delivery, first-connect and last-disconnect behavior, and
  subscriptions for new conversations via `watchNewConversation`.
- Validate `typing:start` and `typing:stop` payloads. Check membership before
  starting and notify only the other participant. Clear typing state after
  five seconds of inactivity or disconnect. Account for multiple devices.
- Rooms, typing, presence and update ordering currently assume one server process.
  Review shared state and adapter behavior before scaling across processes.

## Swagger documentation

- Keep OpenAPI 3.0 documentation aligned with route methods, paths, parameters,
  authentication, request formats, responses and errors. Include multipart field
  names for file uploads. Use fictional example data.
- Include new router files in the route list in `src/swagger.js`. Make lasting
  changes to curated operations and schemas in that same file. The generator
  merges them with discovered routes. Regenerate `src/swagger.json` with
  `npm run swagger` when documentation changes are in scope.
- Review the generated diff and compare the affected operations with the actual
  routes. Swagger UI is served at `/docs`.

## Commands and verification

Run commands from the repository root using existing dependencies.

| Command | Purpose |
| --- | --- |
| `npm run dev` | Start the API with Nodemon |
| `npm start` | Start the API with Node.js |
| `npm run swagger` | Regenerate the Swagger JSON file |
| `npm test` | Run all integration tests with `node --test` |
| `node --test tests/conversations.test.js` | Check messaging REST routes, transactions, Socket.IO delivery and Swagger |
| `node --test tests/socket.test.js` | Check sessions, reconnects, private rooms and typing |
| `node --check src/server.js` | Check syntax without starting the server. Repeat for changed JavaScript files. |
| `git diff --check` | Check unstaged tracked changes for whitespace errors |
| `git status --short` | Review changed and untracked files |

The server uses `PORT` or defaults to 3000 and requires `MONGO_URL` to connect.
Uploads require Cloudinary configuration. Use an appropriate development
environment for runtime checks. Verify success, invalid input and authorization
cases relevant to the change.

Use isolated MongoDB instances and ephemeral loopback ports in tests. The
conversation suite uses `MongoMemoryReplSet` for transactions. The socket suite
uses `MongoMemoryServer`. Never point these tests at the application's database.
Close clients, servers and database instances during teardown. The first run
may download a MongoDB binary. Allow time for the 30-second revocation check.

For messaging or session changes, cover both authorized and unauthorized users,
multiple devices, event isolation and relevant failure paths. Run both suites
when changing shared behavior. There is no lint script in `package.json`.
Report syntax checks and manual checks separately from automated tests.
