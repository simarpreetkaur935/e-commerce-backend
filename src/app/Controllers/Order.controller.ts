import { Request, Response } from "express";
import mongoose from "mongoose";

import Cart from "../Model/Cart.model";
import Order from "../Model/Order.model";
import Product from "../Model/Product.model";
import calculateOrderPrice from "../../utils/calculateOrderPrice";
import Address from "../Model/Address.model";
import createSellerOrders from "../../services/order/createSellerOrders";
import SellerOrder from "../Model/SellerOrder.model";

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

      // // =========================
      // // VALIDATE PRODUCTS
      // // =========================

      // const invalidProduct = cartItems.find((cartItem: any) => {
      //   const product = cartItem.product;

      //   return (
      //     !product ||
      //     !product.isActive ||
      //     !Number.isInteger(cartItem.quantity) ||
      //     cartItem.quantity < 1
      //   );
      // });

      // if (invalidProduct) {
      //   throw createError(
      //     "A product in your cart is unavailable or has an invalid quantity",
      //     400,
      //   );
      // }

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

// =========================
// RETURN ORDER
// =========================

export const returnOrder = async (req: Request, res: Response) => {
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

    let returnedOrder: any;

    await session.withTransaction(async () => {
      // =========================
      // VERIFY AND UPDATE ORDER
      // =========================

      returnedOrder = await Order.findOneAndUpdate(
        {
          _id: orderId,
          user: userId,
          orderStatus: "delivered",
          stockRestored: false,
        },
        {
          $set: {
            orderStatus: "returned",
            stockRestored: true,
          },
        },
        {
          new: true,
          session,
        },
      );

      if (!returnedOrder) {
        const existingOrder = await Order.findOne({
          _id: orderId,
          user: userId,
        }).session(session);

        if (!existingOrder) {
          throw createError("Order not found", 404);
        }

        throw createError(
          "Only delivered orders that have not already been returned can be returned",
          400,
        );
      }

      // =========================
      // AGGREGATE PRODUCT QUANTITIES
      // =========================

      const productQuantities: Map<string, number> = returnedOrder.items.reduce(
        (
          acc: Map<string, number>,
          item: {
            product: mongoose.Types.ObjectId;
            quantity: number;
          },
        ) => {
          const productId = item.product.toString();

          acc.set(productId, (acc.get(productId) ?? 0) + item.quantity);

          return acc;
        },
        new Map<string, number>(),
      );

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
      // RESTORE STOCK USING BULKWRITE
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
          order: returnedOrder._id,
        },
        {
          $set: {
            status: "RETURNED",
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
      message: "Order returned and stock restored successfully",
      order: returnedOrder,
    });
  } catch (error: any) {
    console.error("Return Order Error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode ? error.message : "Unable to return order",
    });
  } finally {
    await session.endSession();
  }
};
