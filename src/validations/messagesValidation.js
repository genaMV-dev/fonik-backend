import { Joi, Segments } from 'celebrate';

export const getMessagesSchema = {
  [Segments.QUERY]: Joi.object({
    page: Joi.number().integer().min(1).default(1),
    perPage: Joi.number().integer().min(1).max(50).default(30),
  }),
};

export const sendMessageSchema = {
  [Segments.BODY]: Joi.object({
    text: Joi.string().trim().required(),
  }).required(),
};
