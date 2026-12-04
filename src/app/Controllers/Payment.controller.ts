import { Request, Response } from "express";
import mongoose from "mongoose";
import Order, { IOrder } from "../Model/Order.model";
import Payment, { IPayment } from "../Model/Payment.model";

import Cart from "../Model/Cart.model";
import createSellerOrders from "../../services/order/createSellerOrders";

import calculateOrderPrice from "../../utils/calculateOrderPrice";

import {
  createPaymentIntent,
  getPaymentIntent,
} from "../../services/payment/payment.service";

// =================================================
// TYPES
// =================================================

interface PopulatedProduct {
  _id: mongoose.Types.ObjectId;
  name: string;
  price: number;
  discountPrice?: number;
  tax?: number;
  images?: string[];
}

type PaymentMethod = "stripe" | "cod";

export const createPayment = async (req: Request, res: Response) => {
  try {
    const { paymentMethod, order } = req.body as {
      paymentMethod: PaymentMethod;
      order: IOrder;
    };

    const userId = req.user?.id;

    // GET ORDER AMOUNT
    const amount = order.totalAmount;

    // =================================================
    // CASH ON DELIVERY
    // =================================================

    if (paymentMethod === "cod") {
      // CREATE OR UPDATE COD PAYMENT USING UPSERT

      const payment = await Payment.findOneAndUpdate(
        {
          order: order._id,
          user: userId,
          paymentMethod: "cod",
        },
        {
          $set: {
            amount,
            paymentStatus: "pending",
          },
          $setOnInsert: {
            order: order._id,
            user: userId,
            paymentMethod: "cod",
          },
        },
        {
          new: true,
          upsert: true,
          runValidators: true,
        },
      );

      // UPDATE ORDER

      order.paymentMethod = "cod";
      order.paymentStatus = "pending";
      order.orderStatus = "confirmed";

      await order.save();

      return res.status(200).json({
        success: true,
        message: "Cash on Delivery selected",
        payment,
      });
    }

    // =================================================
    // STRIPE PAYMENT INTENT
    // =================================================

    // CHECK EXISTING PENDING STRIPE PAYMENT

    let existingPayment = await Payment.findOne({
      order: order._id,
      user: userId,
      paymentMethod: "stripe",
      paymentStatus: "pending",
    });

    // REUSE EXISTING PAYMENT INTENT IF IT IS STILL USABLE

    if (existingPayment?.stripePaymentIntentId) {
      const existingIntent = await getPaymentIntent(
        existingPayment.stripePaymentIntentId,
      );

      const reusableStatuses = [
        "requires_payment_method",
        "requires_confirmation",
        "requires_action",
        "processing",
        "succeeded",
      ];

      if (reusableStatuses.includes(existingIntent.status)) {
        if (!existingIntent.client_secret) {
          throw new Error("Stripe client secret is unavailable");
        }

        return res.status(200).json({
          success: true,
          message: "Existing PaymentIntent retrieved",
          payment: existingPayment,
          clientSecret: existingIntent.client_secret,
          paymentIntentId: existingIntent.id,
        });
      }
    }

    // CREATE NEW PAYMENT INTENT

    const stripePayment = await createPaymentIntent(
      amount,
      order._id.toString(),
    );

    if (!stripePayment.clientSecret) {
      throw new Error("Stripe client secret was not generated");
    }

    // UPDATE EXISTING PAYMENT OR CREATE A NEW ONE

    let payment;

    if (existingPayment) {
      existingPayment.amount = amount;
      existingPayment.stripePaymentIntentId = stripePayment.paymentIntentId;

      payment = await existingPayment.save();
    } else {
      payment = await Payment.create({
        order: order._id,
        user: userId,
        amount,
        paymentMethod: "stripe",
        paymentStatus: "pending",
        stripePaymentIntentId: stripePayment.paymentIntentId,
      });
    }

    // UPDATE ORDER

    order.paymentMethod = "credit_card";
    order.paymentStatus = "pending";

    await order.save();

    // SEND CLIENT SECRET TO FRONTEND

    return res.status(201).json({
      success: true,
      message: "PaymentIntent created successfully",
      payment,
      clientSecret: stripePayment.clientSecret,
      paymentIntentId: stripePayment.paymentIntentId,
    });
  } catch (error) {
    console.error("Create Payment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to create payment",
    });
  }
};

// =================================================
// VERIFY PAYMENT
// =================================================

export const verifyPayment = async (req: Request, res: Response) => {
  const session = await mongoose.startSession();

  try {
    const { paymentIntentId, payment } = req.body as {
      paymentIntentId: string;
      payment: IPayment;
    };

    const userId = req.user?.id;

    // // CHECK IF ALREADY PAID

    // if (alreadyPaid) {
    //   return res.status(200).json({
    //     success: true,
    //     message: "Payment already verified",
    //     payment,
    //   });
    // }

    // RETRIEVE PAYMENT INTENT FROM STRIPE

    const paymentIntent = await getPaymentIntent(paymentIntentId);

    // VERIFY ORDER REFERENCE

    if (paymentIntent.metadata.orderId !== payment.order.toString()) {
      return res.status(400).json({
        success: false,
        message: "PaymentIntent does not belong to this order",
      });
    }

    // VERIFY AMOUNT AND CURRENCY

    if (
      paymentIntent.amount !== Math.round(payment.amount * 100) ||
      paymentIntent.currency !== "inr"
    ) {
      return res.status(400).json({
        success: false,
        message: "Payment amount or currency does not match",
      });
    }

    // VERIFY PAYMENT STATUS

    if (paymentIntent.status !== "succeeded") {
      return res.status(400).json({
        success: false,
        message: "Payment has not been completed",
        paymentStatus: paymentIntent.status,
      });
    }

    await session.withTransaction(async () => {
      payment.paymentStatus = "paid";
      await payment.save({ session });

      const confirmedOrder = await Order.findByIdAndUpdate(
        payment.order,
        {
          $set: {
            paymentStatus: "paid",
            orderStatus: "confirmed",
          },
        },
        {
          new: true,
          runValidators: true,
          session,
        },
      );

      if (!confirmedOrder) {
        throw new Error("Order not found during payment verification");
      }

      await createSellerOrders(confirmedOrder._id, session);

      // CLEAR CART ONLY AFTER SUCCESSFUL PAYMENT VERIFICATION
      await Cart.deleteMany({ user: userId }).session(session);
    });

    // SUCCESS RESPONSE

    return res.status(200).json({
      success: true,
      message: "Payment verified successfully",
      payment,
    });
  } catch (error) {
    console.error("Verify Payment Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to verify payment",
    });
  } finally {
    await session.endSession();
  }
};

// =================================================
// GET PAYMENT SUMMARY
// =================================================
// =================================================
// GET PAYMENT SUMMARY
// =================================================

export const getPaymentSummary = async (req: Request, res: Response) => {
  try {
    const userId = req.user?.id;

    const { paymentMethod } = req.body as {
      paymentMethod: PaymentMethod;
    };

    // GET USER CART AND POPULATE PRODUCT

    const cartItems = await Cart.find({
      user: userId,
    }).populate<{
      product: PopulatedProduct | null;
    }>("product");

    // CHECK EMPTY CART

    if (!cartItems.length) {
      return res.status(400).json({
        success: false,
        message: "Cart is empty",
      });
    }

    // PREPARE CART ITEMS

    const formattedCartItems = cartItems.map((item) => {
      if (!item.product) {
        throw new Error("Product not found in cart");
      }

      return {
        product: item.product,
        quantity: item.quantity,
      };
    });

    // CALCULATE PRICE

    const priceDetails = calculateOrderPrice(formattedCartItems, paymentMethod);

    // SUCCESS RESPONSE

    return res.status(200).json({
      success: true,
      message: "Price calculated successfully",
      priceDetails,
    });
  } catch (error) {
    console.error("Payment Summary Error:", error);

    return res.status(500).json({
      success: false,
      message: "Unable to calculate price details",
    });
  }
};
