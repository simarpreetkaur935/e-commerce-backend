import mongoose from "mongoose";

import Order from "../../app/Model/Order.model";
import SellerOrder from "../../app/Model/SellerOrder.model";
import ProductSeller from "../../app/Model/ProductSeller.model";

const createSellerOrders = async (
  orderId: mongoose.Types.ObjectId,
  session: mongoose.ClientSession,
) => {
  // 1. Get product IDs directly from Order collection

  const orderProducts = await Order.aggregate<{
    _id: mongoose.Types.ObjectId;
  }>([
    {
      $match: {
        _id: orderId,
      },
    },
    {
      $unwind: "$items",
    },
    {
      $group: {
        _id: "$items.product",
      },
    },
  ]).session(session);

  // 2. Extract product IDs

  const productIds = orderProducts.map((item) => item._id);

  // 3. Find sellers from ProductSeller collection

  const productSellers = await ProductSeller.aggregate<{
    product: mongoose.Types.ObjectId;
    seller: mongoose.Types.ObjectId;
  }>([
    {
      $match: {
        product: { $in: productIds },
        seller: { $type: "objectId" },
      },
    },
    {
      $group: {
        _id: "$product",
        seller: { $first: "$seller" },
      },
    },
    {
      $project: {
        _id: 0,
        product: "$_id",
        seller: 1,
      },
    },
  ]).session(session);

  // 4. Create product-seller mapping

  const sellerMap = new Map(
    productSellers.map((item) => [item.product.toString(), item.seller]),
  );

  // 5. Prepare SellerOrder operations

  const operations = productIds.map((productId) => {
    const sellerId = sellerMap.get(productId.toString());

    if (!sellerId) {
      throw new Error(
        `Seller mapping not found for product ${productId.toString()}`,
      );
    }

    return {
      updateOne: {
        filter: {
          order: orderId,
          product: productId,
          seller: sellerId,
        },
        update: {
          $setOnInsert: {
            order: orderId,
            product: productId,
            seller: sellerId,
            status: "PENDING" as const,
          },
        },
        upsert: true,
      },
    };
  });

  // 6. Create SellerOrders

  const result = await SellerOrder.bulkWrite(operations, {
    session,
    ordered: true,
  });

  return {
    success: true,
    message: "Seller orders created successfully",
    insertedCount: result.upsertedCount,
  };
};

export default createSellerOrders;
