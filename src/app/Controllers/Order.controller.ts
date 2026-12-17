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

// export const returnOrder = async (req: Request, res: Response) => {
//   const session = await mongoose.startSession();

//   try {
//     const { orderId } = req.params;
//     const userId = req.user!.id;

//     // =========================
//     // VALIDATE ORDER ID
//     // =========================

//     if (!mongoose.isValidObjectId(orderId)) {
//       return res.status(400).json({
//         success: false,
//         message: "Invalid order ID",
//       });
//     }

//     let returnedOrder: any;

//     await session.withTransaction(async () => {
//       // =========================
//       // VERIFY AND UPDATE ORDER
//       // =========================

//       returnedOrder = await Order.findOneAndUpdate(
//         {
//           _id: orderId,
//           user: userId,
//           orderStatus: "delivered",
//           stockRestored: false,
//         },
//         {
//           $set: {
//             orderStatus: "returned",
//             stockRestored: true,
//           },
//         },
//         {
//           new: true,
//           session,
//         },
//       );

//       if (!returnedOrder) {
//         const existingOrder = await Order.findOne({
//           _id: orderId,
//           user: userId,
//         }).session(session);

//         if (!existingOrder) {
//           throw createError("Order not found", 404);
//         }

//         throw createError(
//           "Only delivered orders that have not already been returned can be returned",
//           400,
//         );
//       }

//       // =========================
//       // AGGREGATE PRODUCT QUANTITIES
//       // =========================

//       const productQuantities: Map<string, number> = returnedOrder.items.reduce(
//         (
//           acc: Map<string, number>,
//           item: {
//             product: mongoose.Types.ObjectId;
//             quantity: number;
//           },
//         ) => {
//           const productId = item.product.toString();

//           acc.set(productId, (acc.get(productId) ?? 0) + item.quantity);

//           return acc;
//         },
//         new Map<string, number>(),
//       );

//       // =========================
//       // PREPARE STOCK OPERATIONS
//       // =========================

//       const stockOperations = Array.from(productQuantities.entries()).map(
//         ([productId, quantity]) => ({
//           updateOne: {
//             filter: {
//               _id: new mongoose.Types.ObjectId(productId),
//             },
//             update: {
//               $inc: {
//                 stock: quantity,
//               },
//             },
//           },
//         }),
//       );

//       // =========================
//       // RESTORE STOCK USING BULKWRITE
//       // =========================

//       const stockResult = await Product.bulkWrite(stockOperations as any, {
//         session,
//       });

//       if (stockResult.matchedCount !== stockOperations.length) {
//         throw createError(
//           "One or more products could not be found while restoring stock",
//           400,
//         );
//       }

//       // =========================
//       // UPDATE SELLER ORDERS
//       // =========================

//       await SellerOrder.updateMany(
//         {
//           order: returnedOrder._id,
//         },
//         {
//           $set: {
//             status: "RETURNED",
//           },
//         },
//         { session },
//       );
//     });

//     // =========================
//     // SUCCESS RESPONSE
//     // =========================

//     return res.status(200).json({
//       success: true,
//       message: "Order returned and stock restored successfully",
//       order: returnedOrder,
//     });
//   } catch (error: any) {
//     console.error("Return Order Error:", error);

//     return res.status(error.statusCode || 500).json({
//       success: false,
//       message: error.statusCode ? error.message : "Unable to return order",
//     });
//   } finally {
//     await session.endSession();
//   }
// };
//seller all the orders

// // =========================
// // GET ALL SELLER ORDERS
// // =========================

// export const getSellerOrders = async (req: Request, res: Response) => {
//   try {
//     const sellerId = req.user!.id;

//     // PAGINATION
//     const page = Math.max(1, Number(req.query.page) || 1);
//     const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
//     const skip = (page - 1) * limit;

//     // GET SELLER ORDERS
//     const [sellerOrders, totalOrders] = await Promise.all([
//       SellerOrder.find({
//         seller: sellerId,
//       })
//         .populate("product", "name images sku price")
//         .populate({
//           path: "order",
//           select:
//             "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//           populate: {
//             path: "user",
//             select: "name email phone",
//           },
//         })
//         .sort({ createdAt: -1 })
//         .skip(skip)
//         .limit(limit),

//       SellerOrder.countDocuments({
//         seller: sellerId,
//       }),
//     ]);

//     // PREPARE RESPONSE
//     const orders = sellerOrders.map((sellerOrder: any) => {
//       const order = sellerOrder.order;

//       // FIND THE PRODUCT ITEM IN MAIN ORDER
//       const orderItem = order?.items.find(
//         (item: any) =>
//           item.product.toString() === sellerOrder.product?._id.toString(),
//       );

//       return {
//         sellerOrderId: sellerOrder._id,
//         orderId: order?._id,

//         product: sellerOrder.product,

//         quantity: orderItem?.quantity ?? 0,
//         price: orderItem?.price ?? 0,
//         total: orderItem?.total ?? 0,

//         customer: order?.user,

//         paymentMethod: order?.paymentMethod,
//         paymentStatus: order?.paymentStatus,

//         status: sellerOrder.status,

//         createdAt: sellerOrder.createdAt,
//       };
//     });

//     return res.status(200).json({
//       success: true,
//       message: "Seller orders fetched successfully",

//       orders,

//       pagination: {
//         totalOrders,
//         currentPage: page,
//         totalPages: Math.ceil(totalOrders / limit),
//         limit,
//       },
//     });
//   } catch (error) {
//     console.error("Get Seller Orders Error:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Unable to get seller orders",
//     });
//   }
// };
//listing pending orders of seller

// =========================
// GET ALL SELLER ORDERS
// // =========================

// export const getAllSellerOrders = async (
//   sellerId: string,
//   skip: number,
//   limit: number,
// ) => {
//   // BUILD QUERY
//   const query = { seller: sellerId };

//   // FETCH SELLER ORDERS
//   const [sellerOrders, totalOrders] = await Promise.all([
//     SellerOrder.find(query)
//       .populate("product", "name images sku price")
//       .populate({
//         path: "order",
//         select:
//           "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//         populate: {
//           path: "user",
//           select: "name email phone",
//         },
//       })
//       .sort({ createdAt: -1 })
//       .skip(skip)
//       .limit(limit),

//     SellerOrder.countDocuments(query),
//   ]);

//   return {
//     sellerOrders,
//     totalOrders,
//   };
// };

// // =========================
// // GET ALL PENDING SELLER ORDERS
// // =========================

// export const getPendingSellerOrders = async (req: Request, res: Response) => {
//   try {
//     const sellerId = req.user!.id;

//     // PAGINATION
//     const page = Math.max(1, Number(req.query.page) || 1);
//     const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
//     const skip = (page - 1) * limit;

//     // GET PENDING SELLER ORDERS
//     const [sellerOrders, totalOrders] = await Promise.all([
//       SellerOrder.find({
//         seller: sellerId,
//         status: "PENDING",
//       })
//         .populate("product", "name images sku price")
//         .populate({
//           path: "order",
//           select:
//             "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//           populate: {
//             path: "user",
//             select: "name email phone",
//           },
//         })
//         .sort({ createdAt: -1 })
//         .skip(skip)
//         .limit(limit),

//       SellerOrder.countDocuments({
//         seller: sellerId,
//         status: "PENDING",
//       }),
//     ]);

//     // PREPARE RESPONSE
//     const orders = sellerOrders.map((sellerOrder: any) => {
//       const order = sellerOrder.order;

//       const orderItem = order?.items.find(
//         (item: any) =>
//           item.product.toString() === sellerOrder.product?._id.toString(),
//       );

//       return {
//         sellerOrderId: sellerOrder._id,
//         orderId: order?._id,
//         product: sellerOrder.product,
//         quantity: orderItem?.quantity ?? 0,
//         price: orderItem?.price ?? 0,
//         total: orderItem?.total ?? 0,
//         customer: order?.user,
//         paymentMethod: order?.paymentMethod,
//         paymentStatus: order?.paymentStatus,
//         status: sellerOrder.status,
//         createdAt: sellerOrder.createdAt,
//       };
//     });

//     return res.status(200).json({
//       success: true,
//       message: "Pending seller orders fetched successfully",
//       orders,
//       pagination: {
//         totalOrders,
//         currentPage: page,
//         totalPages: Math.ceil(totalOrders / limit),
//         limit,
//       },
//     });
//   } catch (error) {
//     console.error("Get Pending Seller Orders Error:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Unable to get pending seller orders",
//     });
//   }
// };

// // =========================
// // GET PENDING SELLER ORDERS
// // =========================

// export const getPendingSellerOrders = async (
//   sellerId: string,
//   skip: number,
//   limit: number,
// ) => {
//   // BUILD QUERY
//   const query = {
//     seller: sellerId,
//     status: "PENDING",
//   };

//   // FETCH PENDING SELLER ORDERS
//   const [sellerOrders, totalOrders] = await Promise.all([
//     SellerOrder.find(query)
//       .populate("product", "name images sku price")
//       .populate({
//         path: "order",
//         select:
//           "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//         populate: {
//           path: "user",
//           select: "name email phone",
//         },
//       })
//       .sort({ createdAt: -1 })
//       .skip(skip)
//       .limit(limit),

//     SellerOrder.countDocuments(query),
//   ]);

//   return {
//     sellerOrders,
//     totalOrders,
//   };
// };

// // =========================
// // GET SHIPPED SELLER ORDERS
// // =========================

// export const getShippedSellerOrders = async (
//   sellerId: string,
//   skip: number,
//   limit: number,
// ) => {
//   // BUILD QUERY
//   const query = {
//     seller: new mongoose.Types.ObjectId(sellerId),
//     status: "SHIPPED",
//   };

//   // FETCH SHIPPED SELLER ORDERS
//   const [sellerOrders, totalOrders] = await Promise.all([
//     SellerOrder.find(query)
//       .populate("product", "name images sku price")
//       .populate({
//         path: "order",
//         select:
//           "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//         populate: {
//           path: "user",
//           select: "name email phone",
//         },
//       })
//       .sort({ createdAt: -1 })
//       .skip(skip)
//       .limit(limit),

//     SellerOrder.countDocuments(query),
//   ]);

//   return {
//     sellerOrders,
//     totalOrders,
//   };
// };

// // =========================
// // GET ALL SHIPPED SELLER ORDERS
// // =========================

// export const getShippedSellerOrders = async (req: Request, res: Response) => {
//   try {
//     const sellerId = req.user!.id;

//     // PAGINATION
//     const page = Math.max(1, Number(req.query.page) || 1);
//     const limit = Math.min(50, Math.max(1, Number(req.query.limit) || 10));
//     const skip = (page - 1) * limit;

//     // GET SHIPPED SELLER ORDERS
//     const [sellerOrders, totalOrders] = await Promise.all([
//       SellerOrder.find({
//         seller: sellerId,
//         status: "SHIPPED",
//       })
//         .populate("product", "name images sku price")
//         .populate({
//           path: "order",
//           select:
//             "user items addressId paymentMethod paymentStatus orderStatus createdAt",
//           populate: {
//             path: "user",
//             select: "name email phone",
//           },
//         })
//         .sort({ createdAt: -1 })
//         .skip(skip)
//         .limit(limit),

//       SellerOrder.countDocuments({
//         seller: sellerId,
//         status: "SHIPPED",
//       }),
//     ]);

//     // PREPARE RESPONSE
//     const orders = sellerOrders.map((sellerOrder: any) => {
//       const order = sellerOrder.order;

//       // FIND PRODUCT IN PARENT ORDER
//       const orderItem = order?.items.find(
//         (item: any) =>
//           item.product.toString() === sellerOrder.product?._id.toString(),
//       );

//       // GET LATEST TRACKING EVENT
//       const trackingEvents = sellerOrder.trackingEvents || [];

//       const latestEvent =
//         trackingEvents.length > 0
//           ? trackingEvents[trackingEvents.length - 1]
//           : null;

//       return {
//         sellerOrderId: sellerOrder._id,
//         orderId: order?._id,

//         // PRODUCT DETAILS
//         product: sellerOrder.product,
//         quantity: orderItem?.quantity ?? 0,
//         price: orderItem?.price ?? 0,
//         total: orderItem?.total ?? 0,

//         // CUSTOMER DETAILS
//         customer: order?.user,

//         // PAYMENT DETAILS
//         paymentMethod: order?.paymentMethod,
//         paymentStatus: order?.paymentStatus,

//         // ORDER STATUS
//         status: sellerOrder.status,

//         // SHIPMENT DETAILS
//         courierName: sellerOrder.courierName,
//         trackingNumber: sellerOrder.trackingNumber,

//         // CURRENT LOCATION
//         currentLocation: latestEvent?.location ?? null,

//         // TRACKING TIMELINE
//         trackingEvents,

//         createdAt: sellerOrder.createdAt,
//       };
//     });

//     return res.status(200).json({
//       success: true,
//       message: "Shipped seller orders fetched successfully",

//       orders,

//       pagination: {
//         totalOrders,
//         currentPage: page,
//         totalPages: Math.ceil(totalOrders / limit),
//         limit,
//       },
//     });
//   } catch (error) {
//     console.error("Get Shipped Seller Orders Error:", error);

//     return res.status(500).json({
//       success: false,
//       message: "Unable to get shipped seller orders",
//     });
//   }
// };

export const getSellerOrders = (
  sellerId: string,
  status?: string,
) => {
  // Get available order statuses dynamically
  const statusPath = Order.schema.path("orderStatus");

  const statuses: string[] = Array.isArray(statusPath?.options.enum)
    ? (statusPath.options.enum as string[])
    : [];

  // Build base query
  const query: Record<string, any> = {
    seller: sellerId,
  };

  // Apply status filter
  if (status && statuses.includes(status)) {
    query.status = status;
  }

  return query;
};

export const showSellerOrders = async (req: Request, res: Response) => {
  try {
    // 1. GET QUERY PARAMETERS
    const requestedLimit = Number(req.query.limit) || 10;
    const limit = Math.min(Math.max(requestedLimit, 1), 50);

    const page = Math.max(Number(req.query.page) || 1, 1);
    const skip = (page - 1) * limit;

    const type =
      typeof req.query.type === "string"
        ? req.query.type.toLowerCase()
        : "all";

    const sellerId = req.user!.id;

    // 2. RESULT MAP: SECTION QUERY CONDITIONS
    const result: Record<string, Record<string, any>> = {
      all: getSellerOrders(sellerId),
    };

    // 3. GET AVAILABLE STATUSES FROM ORDER MODEL
    const statuses = Order.schema.path("orderStatus")?.options.enum;

    const availableStatuses: string[] = Array.isArray(statuses)
      ? statuses
      : [];

    // 4. INVOKE HELPER FOR EACH STATUS
    availableStatuses.forEach((status) => {
      result[status] = getSellerOrders(sellerId, status);
    });

    // 5. VALIDATE TYPE
    if (!result[type]) {
      return res.status(400).json({
        success: false,
        message: "Invalid seller order type",
        allowedTypes: Object.keys(result),
      });
    }

    // 6. APPLY SECTION QUERY
    const finalQuery = result[type];

    // 7. COUNT MATCHING SELLER ORDERS
    const totalOrders = await SellerOrder.countDocuments(finalQuery);

    // 8. FETCH SELLER ORDERS ONCE
    const sellerOrders = await SellerOrder.find(finalQuery)
      .populate("product", "name images sku price")
      .populate({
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

    // 9. CONVERT SELLER ORDERS
    const orders = sellerOrders.map((sellerOrder: any) => {
      const order = sellerOrder.order;

      const orderItem = order?.items?.find(
        (item: any) =>
          String(item.product?._id ?? item.product) ===
          String(sellerOrder.product?._id),
      );

      // Check individual seller order status
      const isTrackingAvailable =
        sellerOrder.status === "shipped";

      const trackingEvents = isTrackingAvailable
        ? sellerOrder.trackingEvents ?? []
        : [];

      const latestEvent =
        trackingEvents.length > 0
          ? trackingEvents[trackingEvents.length - 1]
          : null;

      return {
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
      };
    });

    // 10. SEND RESPONSE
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

// =========================
// RETURN ORDER
// =========================

export const returnOrder = async (req: Request, res: Response) => {
  const session = await mongoose.startSession();

  try {
    const { orderId } = req.params;
    const { reason, description, images = [] } = req.body;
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

    // =========================
    // VALIDATE RETURN REASON
    // =========================

    if (!reason || !reason.trim()) {
      return res.status(400).json({
        success: false,
        message: "Return reason is required",
      });
    }

    if (!Array.isArray(images)) {
      return res.status(400).json({
        success: false,
        message: "Images must be an array",
      });
    }

    let returnRequests: any[] = [];

    await session.withTransaction(async () => {
      // =========================
      // FIND CUSTOMER ORDER
      // =========================

      const order = await Order.findOne({
        _id: orderId,
        user: userId,
      }).session(session);

      if (!order) {
        throw createError("Order not found", 404);
      }

      // =========================
      // CHECK ORDER STATUS
      // =========================

      if (order.orderStatus !== "delivered") {
        throw createError("Only delivered orders can be returned", 400);
      }

      if (order.stockRestored) {
        throw createError(
          "Stock has already been restored for this order",
          400,
        );
      }

      // =========================
      // FIND SELLER ORDERS
      // =========================

      const sellerOrders = await SellerOrder.find({
        order: order._id,
      }).session(session);

      if (!sellerOrders.length) {
        throw createError("No seller orders found for this order", 404);
      }

      // =========================
      // VALIDATE SELLER ORDER STATUS
      // =========================

      const invalidSellerOrder = sellerOrders.some(
        (sellerOrder) => sellerOrder.status !== "DELIVERED",
      );

      if (invalidSellerOrder) {
        throw createError(
          "All products must be delivered before requesting a return",
          400,
        );
      }

      // =========================
      // CHECK EXISTING RETURN REQUEST
      // =========================

      const existingRequest = sellerOrders.some(
        (sellerOrder) => sellerOrder.returnRequest?.status !== "NOT_REQUESTED",
      );

      if (existingRequest) {
        throw createError(
          "A return request already exists for this order",
          400,
        );
      }

      // =========================
      // CREATE RETURN REQUEST
      // =========================

      const updateResult = await SellerOrder.updateMany(
        {
          order: order._id,
          status: "DELIVERED",
          "returnRequest.status": "NOT_REQUESTED",
        },
        {
          $set: {
            "returnRequest.status": "REQUESTED",
            "returnRequest.reason": reason.trim(),
            "returnRequest.description": description?.trim() || "",
            "returnRequest.images": images,
            "returnRequest.requestedAt": new Date(),
          },
        },
        { session },
      );

      if (updateResult.modifiedCount !== sellerOrders.length) {
        throw createError(
          "Unable to create return requests for all products",
          400,
        );
      }

      // =========================
      // GET UPDATED RETURN REQUESTS
      // =========================

      returnRequests = await SellerOrder.find({
        order: order._id,
      })
        .populate("product", "name images price")
        .populate("seller", "name email")
        .session(session);
    });

    // =========================
    // SUCCESS RESPONSE
    // =========================

    return res.status(200).json({
      success: true,
      message:
        "Return request submitted successfully. Waiting for seller approval.",
      returnRequests,
    });
  } catch (error: any) {
    console.error("Return Order Error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : "Unable to submit return request",
    });
  } finally {
    await session.endSession();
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
//manage return request
export const manageReturnRequest = async (req: Request, res: Response) => {
  const session = await mongoose.startSession();

  try {
    const id = Array.isArray(req.params.id) ? req.params.id[0] : req.params.id;
    const { status, rejectionReason } = req.body;
    const sellerId = req.user!.id;

    if (!mongoose.isValidObjectId(id)) {
      return res.status(400).json({
        success: false,
        message: "Invalid return request ID",
      });
    }

    if (!["APPROVED", "REJECTED"].includes(status)) {
      return res.status(400).json({
        success: false,
        message: "Status must be APPROVED or REJECTED",
      });
    }

    if (status === "REJECTED" && !rejectionReason?.trim()) {
      return res.status(400).json({
        success: false,
        message: "Rejection reason is required",
      });
    }

    let updatedReturnRequest: any = null;
    let restockResult: any = null;

    await session.withTransaction(async () => {
      // Find and update the return request
      updatedReturnRequest = await SellerOrder.findOneAndUpdate(
        {
          _id: id,
          seller: sellerId,
          "returnRequest.status": "REQUESTED",
        },
        {
          $set: {
            "returnRequest.status": status,
            "returnRequest.reviewedAt": new Date(),
            "returnRequest.reviewedBy": sellerId,
            "returnRequest.rejectionReason":
              status === "REJECTED" ? rejectionReason.trim() : "",
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!updatedReturnRequest) {
        const existingRequest = await SellerOrder.findOne({
          _id: id,
          seller: sellerId,
        }).session(session);

        if (!existingRequest) {
          throw Object.assign(new Error("Return request not found"), {
            statusCode: 404,
          });
        }

        throw Object.assign(new Error("Return request is already processed"), {
          statusCode: 400,
        });
      }

      // Invoke helper when return is approved
      if (status === "APPROVED") {
        restockResult = await restockReturnedProduct(id, session);
      }

      updatedReturnRequest = await SellerOrder.findById(id)
        .populate("product", "name images price sku")
        .populate({
          path: "order",
          select: "user orderStatus totalAmount createdAt",
          populate: {
            path: "user",
            select: "name email phone",
          },
        })
        .session(session);
    });

    return res.status(200).json({
      success: true,
      message: `Return request ${status.toLowerCase()} successfully`,
      returnRequest: updatedReturnRequest,
      restock: restockResult,
    });
  } catch (error: any) {
    console.error("Manage return request error:", error);

    return res.status(error.statusCode || 500).json({
      success: false,
      message: error.statusCode
        ? error.message
        : "Failed to manage return request",
    });
  } finally {
    await session.endSession();
  }
};
//
const restockReturnedProduct = async (
  sellerOrderId: string,
  session: mongoose.ClientSession,
) => {
  const sellerOrder =
    await SellerOrder.findById(sellerOrderId).session(session);

  if (!sellerOrder) {
    throw new Error("Seller order not found");
  }

  if (sellerOrder.returnRequest.status !== "APPROVED") {
    throw new Error("Return request is not approved");
  }

  if (!sellerOrder.returnRequest.receivedAt) {
    return {
      restocked: false,
      message: "Returned product has not been received yet",
    };
  }

  if (sellerOrder.returnRequest.stockRestored) {
    throw new Error("Stock has already been restored");
  }

  const order = await Order.findById(sellerOrder.order).session(session);

  if (!order) {
    throw new Error("Order not found");
  }

  const orderItem = order.items.find(
    (item: any) => item.product.toString() === sellerOrder.product.toString(),
  );

  if (!orderItem) {
    throw new Error("Product not found in order");
  }

  const updateResult = await SellerOrder.updateOne(
    {
      _id: sellerOrder._id,
      "returnRequest.status": "APPROVED",
      "returnRequest.receivedAt": { $ne: null },
      "returnRequest.stockRestored": { $ne: true },
    },
    {
      $set: {
        "returnRequest.stockRestored": true,
      },
    },
    { session },
  );

  if (updateResult.modifiedCount !== 1) {
    throw new Error("Stock has already been restored");
  }

  const product = await Product.findByIdAndUpdate(
    sellerOrder.product,
    {
      $inc: {
        stock: orderItem.quantity,
      },
    },
    {
      new: true,
      session,
      runValidators: true,
    },
  );

  if (!product) {
    throw new Error("Product not found");
  }

  return {
    restocked: true,
    message: "Product stock restored successfully",
    quantity: orderItem.quantity,
  };
};
