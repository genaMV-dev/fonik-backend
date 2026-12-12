import { Joi, Segments } from 'celebrate';

export const getConversationsSchema = {
  [Segments.QUERY]: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    perPage: Joi.number().integer().min(1).max(50).default(10),
  }),
};

export const conversationIdSchema = {
  [Segments.PARAMS]: Joi.object({
    conversationId: Joi.string().hex().length(24).required(),
  }),
};

export const createConversationSchema = {
  [Segments.BODY]: Joi.object({
    phoneId: Joi.string().hex().length(24).required(),
  }).required(),
};
