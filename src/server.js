import 'dotenv/config';
import { createServer } from 'node:http';
import dns from 'node:dns';
dns.setDefaultResultOrder('ipv4first');
import express from 'express';
import swaggerUi from 'swagger-ui-express';
import swaggerDocument from './swagger.json' with { type: 'json' };
import cors from 'cors';
import cookieParser from 'cookie-parser';
import { logger } from './middleware/logger.js';
import { connectMongoDB } from './db/connectMongoDB.js';
import { notFoundHandler } from './middleware/notFoundHandler.js';
import { errorHandler } from './middleware/errorHandler.js';
import { errors } from 'celebrate';
import authRoutes from './routes/authRoutes.js';
import phonesRoutes from './routes/phonesRoutes.js';
import userRoutes from './routes/userRoutes.js';
import conversationsRoutes from './routes/conversationsRoutes.js';
import { initSocket } from './socket/index.js';

const app = express();
const httpServer = createServer(app);
const corsOptions = {
  origin: ['http://localhost:3000', 'https://fonik-inky.vercel.app'],
  credentials: true,
};

app.set('io', initSocket(httpServer, corsOptions));
app.use(cors(corsOptions));
app.use(express.json());
app.use(logger);
app.use(cookieParser());

app.use('/docs', swaggerUi.serve, swaggerUi.setup(swaggerDocument));

app.use(authRoutes);
app.use(phonesRoutes);
app.use(userRoutes);
app.use(conversationsRoutes);

app.use(notFoundHandler);

app.use(errors());
app.use(errorHandler);
await connectMongoDB();

httpServer.listen(process.env.PORT || 3000, () => {
  console.log(`Server is running on: ${process.env.PORT || 3000}`);
});
