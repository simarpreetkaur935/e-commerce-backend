import mongoose, { Document, Schema } from "mongoose";

// =========================
// TYPES
// =========================

export type SellerOrderStatus =
  | "PENDING"
  | "CONFIRMED"
  | "PROCESSING"
  | "SHIPPED"
  | "DELIVERED"
  | "CANCELLED"
  | "RETURNED";

export type ShipmentStatus =
  | "PICKED_UP"
  | "IN_TRANSIT"
  | "OUT_FOR_DELIVERY"
  | "DELIVERED"
  | "RETURNED";

export type ReturnStatus =
  | "NOT_REQUESTED"
  | "REQUESTED"
  | "APPROVED"
  | "REJECTED";

// =========================
// INTERFACES
// =========================

export interface ITrackingEvent {
  status: ShipmentStatus;
  location: string;
  description: string;
  timestamp: Date;
  isReturn: boolean;
}

export interface IReturnRequest {
  status: ReturnStatus;
  reason?: string;
  description?: string;
  images: string[];
  quantity?: number;

  requestedAt?: Date;

  reviewedAt?: Date;
  reviewedBy?: mongoose.Types.ObjectId;
  rejectionReason?: string;

  pickupScheduledAt?: Date;
  receivedAt?: Date;
  refundedAt?: Date;
  refundReference?: string;

  stockRestored: boolean;
}

export interface ISellerOrder extends Document {
  seller: mongoose.Types.ObjectId;
  product: mongoose.Types.ObjectId;
  order: mongoose.Types.ObjectId;

  status: SellerOrderStatus;

  courierName?: string;
  trackingNumber?: string;

  trackingEvents: ITrackingEvent[];

  returnRequest: IReturnRequest;

  createdAt: Date;
  updatedAt: Date;
}

// =========================
// TRACKING EVENT SCHEMA
// =========================

const trackingEventSchema = new Schema<ITrackingEvent>(
  {
    status: {
      type: String,
      enum: [
        "PICKED_UP",
        "IN_TRANSIT",
        "OUT_FOR_DELIVERY",
        "DELIVERED",
        "RETURNED",
      ],
      required: true,
    },

    isReturn: {
      type: Boolean,
      default: false,
    },

    location: {
      type: String,
      required: true,
      trim: true,
    },

    description: {
      type: String,
      required: true,
      trim: true,
    },

    timestamp: {
      type: Date,
      default: Date.now,
    },
  },
  {
    _id: true,
  },
);

// =========================
// RETURN REQUEST SCHEMA
// =========================

const returnRequestSchema = new Schema<IReturnRequest>(
  {
    status: {
      type: String,
      enum: ["NOT_REQUESTED", "REQUESTED", "APPROVED", "REJECTED"],
      default: "NOT_REQUESTED",
    },

    reason: {
      type: String,
      trim: true,
    },

    description: {
      type: String,
      trim: true,
    },

    images: {
      type: [String],
      default: [],
    },

    quantity: {
      type: Number,
      min: 1,
      validate: {
        validator: Number.isSafeInteger,
        message: "Return quantity must be a whole number",
      },
    },

    requestedAt: {
      type: Date,
    },

    reviewedAt: {
      type: Date,
    },

    reviewedBy: {
      type: Schema.Types.ObjectId,
      ref: "User",
    },

    rejectionReason: {
      type: String,
      trim: true,
    },

    pickupScheduledAt: {
      type: Date,
    },

    receivedAt: {
      type: Date,
    },

    refundedAt: {
      type: Date,
    },

    refundReference: {
      type: String,
      trim: true,
    },

    // Prevent duplicate stock restoration
    stockRestored: {
      type: Boolean,
      default: false,
    },
  },
  {
    _id: false,
  },
);

// =========================
// SELLER ORDER SCHEMA
// =========================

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

    courierName: {
      type: String,
      trim: true,
    },

    trackingNumber: {
      type: String,
      trim: true,
    },

    trackingEvents: {
      type: [trackingEventSchema],
      default: [],
    },

    returnRequest: {
      type: returnRequestSchema,
      default: () => ({}),
    },
  },
  {
    timestamps: true,
  },
);

// =========================
// INDEXES
// =========================

sellerOrderSchema.index({ seller: 1, product: 1, order: 1 }, { unique: true });

sellerOrderSchema.index({
  seller: 1,
  "returnRequest.status": 1,
});

// =========================
// MODEL
// =========================

const SellerOrder = mongoose.model<ISellerOrder>(
  "SellerOrder",
  sellerOrderSchema,
);

export default SellerOrder;
