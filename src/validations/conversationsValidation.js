import { Joi, Segments } from 'celebrate';

export const createConversationSchema = {
  [Segments.BODY]: Joi.object({
    phoneId: Joi.string().hex().length(24).required(),
  }).required(),
};
