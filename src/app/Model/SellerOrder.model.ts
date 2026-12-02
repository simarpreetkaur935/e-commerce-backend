import mongoose, { Document, Schema } from "mongoose";

export type SellerOrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "RETURNED";

export interface ISellerOrder extends Document {
  seller: mongoose.Types.ObjectId;
  product: mongoose.Types.ObjectId;
  order: mongoose.Types.ObjectId;
  status: SellerOrderStatus;
}

const sellerOrderSchema = new Schema<ISellerOrder>(
  {
    seller: {
      type: Schema.Types.ObjectId,
      ref: "User",
      required: true,
    },

    product: {
      type: Schema.Types.ObjectId,
      ref: "Product",
      required: true,
    },

    order: {
      type: Schema.Types.ObjectId,
      ref: "Order",
      required: true,
    },

    status: {
      type: String,
      enum: [
        "PENDING",
        "CONFIRMED",
        "PROCESSING",
        "SHIPPED",
        "DELIVERED",
        "CANCELLED",
        "RETURNED",
      ],
      default: "PENDING",
      required: true,
    },
  },
  {
    timestamps: true,
  },
);

// Prevent duplicate seller-product-order mappings
sellerOrderSchema.index({ seller: 1, product: 1, order: 1 }, { unique: true });

const SellerOrder = mongoose.model<ISellerOrder>(
  "SellerOrder",
  sellerOrderSchema,
);

export default SellerOrder;
