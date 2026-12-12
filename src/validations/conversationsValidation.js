import { Joi, Segments } from 'celebrate';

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
