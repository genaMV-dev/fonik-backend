import { Joi, Segments } from 'celebrate';

export const sendMessageSchema = {
  [Segments.BODY]: Joi.object({
    text: Joi.string().trim().required(),
  }).required(),
};
