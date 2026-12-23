import { Request, Response } from "express";
import mongoose from "mongoose";

import Cart from "../Model/Cart.model";
import Order from "../Model/Order.model";
import Product from "../Model/Product.model";
import calculateOrderPrice from "../../utils/calculateOrderPrice";
import Address from "../Model/Address.model";
import createSellerOrders from "../../services/order/createSellerOrders";
import SellerOrder from "../Model/SellerOrder.model";

import { Types } from "mongoose";

interface PopulatedOrderItem {
  product: Types.ObjectId | { _id: Types.ObjectId };
  quantity: number;
  price: number;
  total: number;
}

interface PopulatedSellerOrder {
  _id: Types.ObjectId;
  items: PopulatedOrderItem[];
  user: {
    _id: Types.ObjectId;
    name: string;
    email: string;
    phone: string;
  } | null;
  paymentMethod: string;
  paymentStatus: string;
  orderStatus: string;
  createdAt: Date;
}

const createError = (message: string, statusCode: number) =>
  Object.assign(new Error(message), { statusCode });

// =========================
// CREATE ORDER
// =========================

export const createOrder = async (req: Request, res: Response) => {
  const session = await mongoose.startSession();

  try {
    const userId = req.user!.id;
    const { addressId, paymentMethod } = req.body;

    let createdOrder: any;

    await session.withTransaction(async () => {
      // =========================
      // VERIFY SHIPPING ADDRESS
      // =========================

      const shippingAddress = await Address.findOne({
        _id: addressId,
        user: userId,
      }).session(session);

      if (!shippingAddress) {
        throw createError("Shipping address not found", 404);
      }

      // =========================
      // GET CART
      // =========================

      const cartItems = await Cart.find({
        user: userId,
      })
        .populate("product")
        .session(session);

      if (!cartItems.length) {
        throw createError("Your cart is empty", 400);
      }

      // =========================
      // CALCULATE ORDER PRICE
      // =========================

      const calculationPaymentMethod =
        paymentMethod === "cod" ? "cod" : "stripe";

      const priceDetails = calculateOrderPrice(
        cartItems.map((item: any) => ({
          product: item.product,
          quantity: item.quantity,
        })),
        calculationPaymentMethod,
      );

      // =========================
      // PREPARE ORDER ITEMS AND STOCK QUANTITIES
      // =========================

      const orderItems: any[] = [];

      const productQuantities = new Map<
        string,
        {
          productId: mongoose.Types.ObjectId;
          quantity: number;
        }
      >();

      cartItems.forEach((cartItem: any) => {
        const product = cartItem.product;
        const quantity = cartItem.quantity;

        // CHECK DISCOUNT PRICE

        const hasValidDiscount =
          product.discountPrice != null &&
          Number.isFinite(product.discountPrice) &&
          product.discountPrice >= 0 &&
          product.discountPrice < product.price;

        const price = hasValidDiscount ? product.discountPrice : product.price;

        // PREPARE ORDER ITEM

        orderItems.push({
          product: product._id,
          name: product.name,
          image: product.images?.[0],
          quantity,
          price,
          total: price * quantity,
        });

        // PREPARE STOCK QUANTITIES

        const productId = product._id.toString();

        const existingProduct = productQuantities.get(productId);

        productQuantities.set(productId, {
          productId: product._id,
          quantity: (existingProduct?.quantity ?? 0) + quantity,
        });
      });

      // =========================
      // CREATE STOCK OPERATIONS
      // =========================

      const stockOperations = Array.from(productQuantities.values()).map(
        ({ productId, quantity }) => ({
          updateOne: {
            filter: {
              _id: productId,
              isActive: true,
              stock: { $gte: quantity },
            },
            update: {
              $inc: {
                stock: -quantity,
              },
            },
          },
        }),
      );

      // =========================
      // DECREASE STOCK USING BULKWRITE
      // =========================

      const stockResult = await Product.bulkWrite(stockOperations as any, {
        session,
      });

      if (stockResult.matchedCount !== stockOperations.length) {
        throw createError(
          "Insufficient stock or a product is unavailable",
          400,
        );
      }

      // =========================
      // CREATE ORDER
      // =========================

      const orders = await Order.create(
        [
          {
            user: userId,
            items: orderItems,
            addressId,
            subtotal: priceDetails.subtotal,
            tax: priceDetails.tax,
            shippingCharge: priceDetails.shippingCharge,
            discount: priceDetails.discount,
            totalAmount: priceDetails.totalAmount,
            paymentMethod,
            paymentStatus: "pending",
            orderStatus: paymentMethod === "cod" ? "confirmed" : "pending",
            stockRestored: false,
          },
        ],
        { session },
      );

      createdOrder = orders[0];

      // =========================
      // CREATE SELLER ORDERS
      // =========================

      if (createdOrder.orderStatus === "confirmed") {
        await createSellerOrders(createdOrder._id, session);
      }

      // =========================
      // CLEAR CART ONLY FOR COD
      // =========================

      if (paymentMethod === "cod") {
        await Cart.deleteMany({
          user: userId,
        }).session(session);
      }
    });

    return res.status(201).json({
      success: true,
      message: "Order created successfully",
      order: createdOrder,
    });
  } catch (error: any) {
    console.error("Create Order Error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : "Unable to create order",
    });
  } finally {
    await session.endSession();
  }
};

// =========================
// GET MY ORDERS
// =========================

export const getMyOrders = async (req: Request, res: Response) => {
  try {
    const userId = req.user!.id;

    const orders = await Order.find({ user: userId }).sort({
      createdAt: -1,
    });

    return res.status(200).json({
      success: true,
      orders,
    });
  } catch (error) {
    console.error("Get My Orders Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get orders",
    });
  }
};

// =========================
// GET ORDER BY ID
// =========================

export const getOrderById = async (req: Request, res: Response) => {
  try {
    const { orderId } = req.params;

    const userId = req.user!.id;

    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    const order = await Order.findOne({
      _id: orderId,
      user: userId,
    });

    if (!order) {
      return res.status(404).json({
        success: false,
        message: "Order not found",
      });
    }

    const sellerOrders = await SellerOrder.find({ order: order._id })
      .populate("product", "name images")
      .select("product status");

    return res.status(200).json({
      success: true,
      order,
      sellerOrders,
    });
  } catch (error) {
    console.error("Get Order Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get order",
    });
  }
};

// =========================
// CANCEL ORDER
// =========================

// =========================
// CANCEL ORDER
// =========================

export const cancelOrder = async (req: Request, res: Response) => {
  const session = await mongoose.startSession();

  try {
    const { orderId } = req.params;
    const userId = req.user!.id;

    // =========================
    // VALIDATE ORDER ID
    // =========================

    if (!mongoose.isValidObjectId(orderId)) {
      return res.status(400).json({
        success: false,
        message: "Invalid order ID",
      });
    }

    let cancelledOrder: any;

    await session.withTransaction(async () => {
      // =========================
      // CANCEL ELIGIBLE ORDER
      // =========================

      cancelledOrder = await Order.findOneAndUpdate(
        {
          _id: orderId,
          user: userId,
          orderStatus: {
            $in: ["pending", "confirmed", "processing"],
          },
          stockRestored: false,
        },
        {
          $set: {
            orderStatus: "cancelled",
            stockRestored: true,
          },
        },
        {
          new: true,
          session,
        },
      );

      if (!cancelledOrder) {
        const existingOrder = await Order.findOne({
          _id: orderId,
          user: userId,
        }).session(session);

        if (!existingOrder) {
          throw createError("Order not found", 404);
        }

        throw createError("This order cannot be cancelled", 400);
      }

      // =========================
      // AGGREGATE PRODUCT QUANTITIES
      // =========================

      const productQuantities: Map<string, number> =
        cancelledOrder.items.reduce((acc: Map<string, number>, item: any) => {
          const productId = item.product.toString();

          acc.set(productId, (acc.get(productId) ?? 0) + item.quantity);

          return acc;
        }, new Map<string, number>());

      // =========================
      // PREPARE STOCK OPERATIONS
      // =========================

      const stockOperations = Array.from(productQuantities.entries()).map(
        ([productId, quantity]) => ({
          updateOne: {
            filter: {
              _id: new mongoose.Types.ObjectId(productId),
            },
            update: {
              $inc: {
                stock: quantity,
              },
            },
          },
        }),
      );

      // =========================
      // RESTORE PRODUCT STOCK
      // =========================

      const stockResult = await Product.bulkWrite(stockOperations as any, {
        session,
      });

      if (stockResult.matchedCount !== stockOperations.length) {
        throw createError(
          "One or more products could not be found while restoring stock",
          400,
        );
      }

      // =========================
      // UPDATE SELLER ORDERS
      // =========================

      await SellerOrder.updateMany(
        {
          order: cancelledOrder._id,
        },
        {
          $set: {
            status: "CANCELLED",
          },
        },
        { session },
      );
    });

    // =========================
    // SUCCESS RESPONSE
    // =========================

    return res.status(200).json({
      success: true,
      message: "Order cancelled and stock restored successfully",
      order: cancelledOrder,
    });
  } catch (error: any) {
    console.error("Cancel Order Error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : "Unable to cancel order",
    });
  } finally {
    await session.endSession();
  }
};

export const showSeller = async (req: Request, res: Response) => {
  try {
    // 1. GET QUERY PARAMETERS
    const requestedLimit = Number(req.query.limit) || 10;
    const limit = Math.min(Math.max(requestedLimit, 1), 50);

    const page = Math.max(Number(req.query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const type =
      typeof req.query.type === "string" ? req.query.type.toLowerCase() : "all";

    // 2. IDENTIFY USER ROLE
    const isAdmin = req.user?.role === "admin";

    // 3. BUILD MONGODB QUERY
    const query: Record<string, any> = {};

    if (!isAdmin) {
      query.seller = req.user!.id;
    }

    // 4. APPLY STATUS FILTER DYNAMICALLY
    const status = type.toUpperCase();

    const availableStatuses = SellerOrder.schema.path("status")?.options.enum;

    if (type !== "all" && availableStatuses?.includes(status)) {
      query.status = status;
    }

    // 5. COUNT MATCHING ORDERS
    const totalOrders = await SellerOrder.countDocuments(query);

    // 6. FETCH SELLER ORDERS
    const sellerOrders = await SellerOrder.find(query)
      .populate("product", "name images sku price")
      .populate<{ order: PopulatedSellerOrder | null }>({
        path: "order",
        select:
          "user items addressId paymentMethod paymentStatus orderStatus createdAt",
        populate: {
          path: "user",
          select: "name email phone",
        },
      })
      .sort({ createdAt: -1 })
      .skip(skip)
      .limit(limit)
      .exec();

    // 7. TRANSFORM ORDERS
    const orders = [];

    for (const sellerOrder of sellerOrders) {
      const order = sellerOrder.order;

      const orderItem = order?.items?.find((item) => {
        const productId =
          item.product instanceof Types.ObjectId
            ? item.product
            : item.product._id;

        return String(productId) === String(sellerOrder.product?._id);
      });

      const isTrackingAvailable = sellerOrder.status === "SHIPPED";

      const trackingEvents = isTrackingAvailable
        ? (sellerOrder.trackingEvents ?? [])
        : [];

      const latestEvent =
        trackingEvents.length > 0
          ? trackingEvents[trackingEvents.length - 1]
          : null;

      orders.push({
        sellerOrderId: sellerOrder._id,
        orderId: order?._id,
        product: sellerOrder.product,
        quantity: orderItem?.quantity ?? 0,
        price: orderItem?.price ?? 0,
        total: orderItem?.total ?? 0,
        customer: order?.user ?? null,
        paymentMethod: order?.paymentMethod ?? null,
        paymentStatus: order?.paymentStatus ?? null,
        orderStatus: order?.orderStatus ?? null,
        status: sellerOrder.status,

        ...(isTrackingAvailable && {
          courierName: sellerOrder.courierName ?? null,
          trackingNumber: sellerOrder.trackingNumber ?? null,
          currentLocation: latestEvent?.location ?? null,
          trackingEvents,
        }),

        createdAt: sellerOrder.createdAt,
      });
    }

    // 8. SEND RESPONSE
    return res.status(200).json({
      success: true,
      message: "Seller orders fetched successfully",
      type,
      count: totalOrders,
      orders,
      pagination: {
        currentPage: page,
        totalOrders,
        totalPages: Math.ceil(totalOrders / limit),
        limit,
      },
    });
  } catch (error) {
    console.error("Show Seller Orders Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to get seller orders",
    });
  }
};

type ReturnOrderInput =
  | {
      action: "REQUEST";
      reason: string;
      description?: string;
      images?: string[];
      quantity: number;
    }
  | { action: "APPROVE" }
  | { action: "REJECT"; rejectionReason: string }
  | { action: "RESTOCK" };

export const handleReturnOrder = async (
  req: Request<{ sellerOrderId: string }, unknown, ReturnOrderInput>,
  res: Response,
) => {
  try {
    const user = req.user;
    const input = req.body;

    if (!user || !mongoose.isObjectIdOrHexString(user.id)) {
      throw createError("Unauthorized", 401);
    }

    const isRequest = input.action === "REQUEST";
    if (user.role !== (isRequest ? "customer" : "seller")) {
      throw createError(
        "You are not authorized to perform this return action",
        403,
      );
    }

    const updatedSellerOrder = await SellerOrder.db.transaction(async (session) => {
      const sellerOrder = await SellerOrder.findOne({
        _id: req.params.sellerOrderId,
        ...(!isRequest && { seller: user.id }),
      }).session(session);

      if (!sellerOrder) {
        throw createError("Seller order not found", 404);
      }

      const order = await Order.findOne({
        _id: sellerOrder.order,
        ...(isRequest && { user: user.id }),
      })
        .select("items orderStatus stockRestored")
        .session(session);

      if (!order) {
        throw createError("Order not found", 404);
      }

      const returnRequest = sellerOrder.returnRequest;
      const isDelivered =
        sellerOrder.status === "DELIVERED" &&
        order.orderStatus === "delivered" &&
        !order.stockRestored;
      const purchasedQuantity = order.items.reduce(
        (quantity, item) =>
          item.product.equals(sellerOrder.product)
            ? quantity + item.quantity
            : quantity,
        0,
      );
      const now = new Date();

      switch (input.action) {
        case "REQUEST": {
          if (
            (returnRequest?.status ?? "NOT_REQUESTED") !== "NOT_REQUESTED" ||
            returnRequest?.stockRestored
          ) {
            throw createError(
              "A return request already exists for this seller order",
              409,
            );
          }
          if (!isDelivered) {
            throw createError("Only delivered orders can be returned", 400);
          }
          if (
            !Number.isSafeInteger(purchasedQuantity) ||
            input.quantity > purchasedQuantity
          ) {
            throw createError(
              "Return quantity exceeds the purchased quantity",
              400,
            );
          }

          sellerOrder.returnRequest = {
            status: "REQUESTED",
            reason: input.reason,
            description: input.description,
            images: input.images ?? [],
            quantity: input.quantity,
            requestedAt: now,
            stockRestored: false,
          };
          break;
        }
        case "APPROVE":
        case "REJECT": {
          if (returnRequest?.status !== "REQUESTED") {
            throw createError(
              "Only pending return requests can be reviewed",
              409,
            );
          }
          if (!isDelivered) {
            throw createError("Only delivered orders can be returned", 400);
          }

          returnRequest.reviewedAt = now;
          returnRequest.reviewedBy = new Types.ObjectId(user.id);
          if (input.action === "REJECT") {
            returnRequest.status = "REJECTED";
            returnRequest.rejectionReason = input.rejectionReason;
          } else {
            returnRequest.status = "APPROVED";
          }
          break;
        }
        case "RESTOCK": {
          if (returnRequest?.status !== "APPROVED") {
            throw createError("Only approved returns can be restocked", 409);
          }
          if (returnRequest.stockRestored) {
            throw createError(
              "Stock has already been restored for this return",
              409,
            );
          }
          if (!isDelivered) {
            throw createError("Only delivered orders can be returned", 400);
          }

          const quantity = returnRequest.quantity;
          if (
            quantity == null ||
            !Number.isSafeInteger(quantity) ||
            quantity < 1 ||
            !Number.isSafeInteger(purchasedQuantity) ||
            quantity > purchasedQuantity
          ) {
            throw createError(
              "The return request has no valid quantity to restore",
              409,
            );
          }

          const stockResult = await Product.updateOne(
            { _id: sellerOrder.product },
            { $inc: { stock: quantity } },
            { session },
          );
          if (stockResult.matchedCount !== 1) {
            throw createError("Product not found while restoring stock", 404);
          }

          returnRequest.receivedAt ??= now;
          returnRequest.stockRestored = true;
          if (quantity === purchasedQuantity) {
            sellerOrder.status = "RETURNED";
          }
          break;
        }
      }

      return sellerOrder.save({ session });
    });

    return res.status(200).json({
      success: true,
      sellerOrderId: updatedSellerOrder._id,
      status: updatedSellerOrder.status,
      returnRequest: updatedSellerOrder.returnRequest,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      "statusCode" in error &&
      typeof error.statusCode === "number"
    ) {
      return res.status(error.statusCode).json({
        success: false,
        message: error.message,
      });
    }

    console.error("Handle Return Order Error:", error);
    return res.status(500).json({
      success: false,
      message: "Unable to process return",
    });
  }
};

//get seller return orders
export const getSellerReturnOrders = async (req: Request, res: Response) => {
  try {
    const sellerId = req.user!.id;

    // Fetch all return-related seller orders
    const sellerOrders = await SellerOrder.find({
      seller: sellerId,
      "returnRequest.status": {
        $in: ["REQUESTED", "APPROVED", "REJECTED"],
      },
    })
      .populate("product", "name images price sku")
      .populate({
        path: "order",
        select: "user orderStatus totalAmount createdAt",
        populate: {
          path: "user",
          select: "name email phone",
        },
      })
      .sort({ "returnRequest.requestedAt": -1 });

    // 1. Return requests waiting for seller approval
    const returnRequests = sellerOrders.filter(
      (sellerOrder) => sellerOrder.returnRequest.status === "REQUESTED",
    );

    // 2. Approved returns still in progress
    const acceptedReturns = sellerOrders.filter(
      (sellerOrder) =>
        sellerOrder.returnRequest.status === "APPROVED" &&
        !sellerOrder.returnRequest.refundedAt,
    );

    // 3. Returns for which refund has been completed
    const completedReturns = sellerOrders.filter(
      (sellerOrder) =>
        sellerOrder.returnRequest.status === "APPROVED" &&
        !!sellerOrder.returnRequest.refundedAt,
    );

    // 4. Rejected return requests
    const rejectedReturns = sellerOrders.filter(
      (sellerOrder) => sellerOrder.returnRequest.status === "REJECTED",
    );

    return res.status(200).json({
      success: true,
      message: "Seller return information fetched successfully",

      totalReturnRequests: returnRequests.length,
      totalAcceptedReturns: acceptedReturns.length,
      totalCompletedReturns: completedReturns.length,
      totalRejectedReturns: rejectedReturns.length,

      returnRequests,
      acceptedReturns,
      completedReturns,
      rejectedReturns,
    });
  } catch (error: any) {
    console.error("Get Seller Return Orders Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to fetch seller return information",
    });
  }
};
