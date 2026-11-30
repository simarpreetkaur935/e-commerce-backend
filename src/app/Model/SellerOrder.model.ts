
import mongoose, { Document, Schema } from "mongoose";

export interface ISellerOrder extends Document {
  seller: mongoose.Types.ObjectId;
  order: mongoose.Types.ObjectId;
}

const sellerOrderSchema = new Schema<ISellerOrder>(
  {
    seller: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

// Prevent duplicate seller-order mappings
sellerOrderSchema.index(
  { seller: 1, order: 1 },
  { unique: true },
);

const SellerOrder = mongoose.model<ISellerOrder>(
  "SellerOrder",
  sellerOrderSchema,
);

export default SellerOrder;
