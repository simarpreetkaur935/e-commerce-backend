import { faker } from "@faker-js/faker";
import bcrypt from "bcryptjs";
import mongoose from "mongoose";

import Product from "../app/Model/Product.model";
import ProductSeller from "../app/Model/ProductSeller.model";
import Role from "../app/Model/Role.model";
import User from "../app/Model/User.model";
import UserRole from "../app/Model/UserRole.model";

const SELLER_COUNT = 20;
const DEFAULT_PASSWORD = "Seller123!";

export const seedSellers = async () => {
  const sellerRole = await Role.findOneAndUpdate(
    { name: "seller" },
    {
      $setOnInsert: {
        name: "seller",
        slug: "seller",
        description: "Lists and manages products for sale.",
        isActive: true,
      },
    },
    { upsert: true, new: true, setDefaultsOnInsert: true },
  );

  const password = await bcrypt.hash(
    process.env.SEED_DEFAULT_PASSWORD || DEFAULT_PASSWORD,
    10,
  );

  const sellers = await Promise.all(
    Array.from({ length: SELLER_COUNT }, async (_, index) => {
      const number = String(index + 1).padStart(3, "0");
      return User.findOneAndUpdate(
        { email: `seed-seller-${number}@example.com` },
        {
          $setOnInsert: {
            name: faker.person.fullName(),
            email: `seed-seller-${number}@example.com`,
            phone: `+919999100${String(index + 1).padStart(3, "0")}`,
            password,
            isVerified: true,
          },
        },
        { upsert: true, new: true, setDefaultsOnInsert: true },
      );
    }),
  );

  await UserRole.bulkWrite(
    sellers.map((seller) => ({
      updateOne: {
        filter: { user_id: seller._id, role_id: sellerRole._id },
        update: {
          $setOnInsert: { user_id: seller._id, role_id: sellerRole._id },
        },
        upsert: true,
      },
    })),
  );

  const products = await Product.find().select("_id").lean();
  if (products.length === 0) {
    console.log("No products found; seller accounts created without product mappings");
    return { sellers: sellers.length, mappings: 0 };
  }

  const mappings = products.map((product, index) => ({
    updateOne: {
      filter: { product: product._id },
      update: {
        $set: {
          product: product._id,
          seller: sellers[index % sellers.length]._id as mongoose.Types.ObjectId,
        },
      },
      upsert: true,
    },
  }));

  await ProductSeller.bulkWrite(mappings);
  await ProductSeller.deleteMany({ product: { $nin: products.map(({ _id }) => _id) } });

  return { sellers: sellers.length, mappings: products.length };
};
