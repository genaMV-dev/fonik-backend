import { Schema, model } from 'mongoose';

const conversationSchema = new Schema(
  {
    phoneId: {
      type: Schema.Types.ObjectId,
      ref: 'Phone',
      required: true,
      immutable: true,
    },
    buyerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
      validate: {
        validator(buyerId) {
          return !buyerId.equals(this.sellerId);
        },
        message: 'Buyer and seller must be different users',
      },
    },
    sellerId: {
      type: Schema.Types.ObjectId,
      ref: 'User',
      required: true,
      immutable: true,
    },
    lastMessage: { type: Schema.Types.ObjectId, ref: 'Message', default: null },
    lastMessageAt: { type: Date, default: null },
  },
  { timestamps: true }
);

conversationSchema.index({ phoneId: 1, buyerId: 1 }, { unique: true });
conversationSchema.index({ buyerId: 1, lastMessageAt: -1 });
conversationSchema.index({ sellerId: 1, lastMessageAt: -1 });

export const Conversation = model('Conversation', conversationSchema);
