import { body, param, query } from "express-validator";
import type { Request } from "express";
import User from "../Model/User.model";
import Category from "../Model/Category.model";
import Product from "../Model/Product.model";
import Wishlist from "../Model/wishlist.model";
import Cart from "../Model/Cart.model";
import Subscription from "../Model/Subscription.model";
import Review from "../Model/Review.model";
import Order from "../Model/Order.model";
import Payment from "../Model/Payment.model";
import { RETURN_ORDER_ACTIONS } from "../../types/returnOrder.type";

import Role from "../Model/Role.model";

// ? ********************************************* Registers *********************************************

//register validation
export const registerValidations = [
  body("name").notEmpty().withMessage("Name is required!"),

  body("email")
    .notEmpty()
    .withMessage("Email is required!")
    .custom(async (value) => {
      const isExist = await User.findOne({
        email: value,
      });

      if (!isExist) {
        return true;
      }

      return Promise.reject("Email already exist. Try again!");
    }),

  body("phone")
    .notEmpty()
    .withMessage("Phone is required!")
    .custom(async (value) => {
      const isExist = await User.findOne({
        phone: value,
      });

      if (!isExist) {
        return true;
      }

      return Promise.reject("Phone number already exists!");
    }),

  body("password")
    .notEmpty()
    .withMessage("Password is required!")
    .isLength({ min: 8 })
    .withMessage("Password must be at least 8 characters!"),

  body("confirmPassword")
    .notEmpty()
    .withMessage("Confirm password is required!")
    .custom((value, { req }) => {
      const { password } = req.body;

      if (password !== value) {
        return Promise.reject("Passwords must be same!");
      }

      return true;
    }),

  body("role")
    .default("customer")
    .isIn(["customer", "seller"])
    .withMessage("Registration role must be customer or seller"),
];

export const createUserValidations = [
  // Name validation
  body("name")
    .trim()
    .notEmpty()
    .withMessage("Name is required")
    .bail()
    .isLength({ max: 100 })
    .withMessage("Name cannot exceed 100 characters"),

  // Email validation
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .bail()
    .isEmail()
    .withMessage("Enter a valid email")
    .bail()
    .normalizeEmail()
    .custom(async (value) => {
      const existingUser = await User.findOne({ email: value });

      if (existingUser) {
        throw new Error("Email already registered");
      }

      return true;
    }),

  // Phone validation
  body("phone")
    .trim()
    .notEmpty()
    .withMessage("Phone number is required")
    .bail()
    .isMobilePhone("any")
    .withMessage("Enter a valid phone number")
    .bail()
    .custom(async (value) => {
      const existingUser = await User.findOne({ phone: value });

      if (existingUser) {
        throw new Error("Phone number already registered");
      }

      return true;
    }),

  // Role validation
  body("role")
    .trim()
    .notEmpty()
    .withMessage("Role is required")
    .bail()
    .matches(/^[a-z][a-z0-9_]*$/)
    .withMessage("Invalid role format")
    .bail()
    .custom(async (value) => {
      const selectedRole = await Role.findOne({
        slug: value,
        isActive: true,
      });

      if (!selectedRole) {
        throw new Error("Role not found or inactive");
      }

      return true;
    }),
];

// body("role")
//   .trim()
//   .isIn(["analyst", "auditor", "order_manager", "product_manager"])
//   .withMessage("Role must be analyst, auditor, order_manager, or product_manager"),

// =========================
// UPDATE TEAM USER VALIDATION
// =========================

//login
// Login validations

export const loginValidations = [
  body("email")
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Enter a valid email")
    .custom(async (value, { req }) => {
      const users = await User.aggregate([
        { $match: { email: value } },
        {
          $lookup: {
            from: "userroles",
            let: { userId: "$_id" },
            pipeline: [
              { $match: { $expr: { $eq: ["$user_id", "$$userId"] } } },
              {
                $lookup: {
                  from: "roles",
                  localField: "role_id",
                  foreignField: "_id",
                  pipeline: [
                    {
                      $lookup: {
                        from: "permissionroles",
                        let: { roleId: "$_id" },
                        pipeline: [
                          {
                            $match: {
                              $expr: { $eq: ["$role_id", "$$roleId"] },
                            },
                          },
                          {
                            $lookup: {
                              from: "permissions",
                              localField: "permission_id",
                              foreignField: "_id",
                              as: "permission",
                            },
                          },
                          { $unwind: "$permission" },
                          { $replaceRoot: { newRoot: "$permission" } },
                        ],
                        as: "permissions",
                      },
                    },
                  ],
                  as: "role",
                },
              },
              { $unwind: "$role" },
              { $replaceRoot: { newRoot: "$role" } },
            ],
            as: "roles",
          },
        },
        { $limit: 1 },
      ]);
      const user = users[0];

      if (!user) {
        return Promise.reject("No account found with this email");
      }
      req.body.user = user;
      return true;
    }),

  body("password").notEmpty().withMessage("Password is required"),
];
//forgot password
export const forgotPasswordValidations = [
  body("email")
    .notEmpty()
    .withMessage("Email is required")

    .isEmail()
    .withMessage("Enter a valid email")

    .custom(async (value, { req }) => {
      const user = await User.findOne({ email: value });

      if (!user) {
        return Promise.reject("No account found with this email");
      }

      req.body.user = user;

      return true;
    }),
];
//reset
export const resetPasswordValidations = [
  body("email")
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Enter a valid email")
    .custom(async (value, { req }) => {
      const user = await User.findOne({
        email: value,
      });

      if (!user) {
        return Promise.reject("User not found");
      }

      req.body.user = user;

      return true;
    }),

  body("otp")
    .notEmpty()
    .withMessage("OTP is required")
    .isLength({
      min: 6,
      max: 6,
    })
    .withMessage("OTP must be 6 digits")
    .isNumeric()
    .withMessage("OTP must contain only numbers")
    .custom(async (value, { req }) => {
      const user = req.body.user;

      if (!user) {
        return Promise.reject("User not found");
      }

      if (
        user.resetPasswordOtp !== value ||
        !user.resetPasswordOtpExpires ||
        user.resetPasswordOtpExpires < new Date()
      ) {
        return Promise.reject("Invalid or expired OTP");
      }

      return true;
    }),

  body("password")
    .notEmpty()
    .withMessage("Password is required")
    .isLength({
      min: 8,
    })
    .withMessage("Password must be at least 8 characters"),

  body("confirmPassword")
    .notEmpty()
    .withMessage("Confirm password is required")
    .custom((value, { req }) => {
      if (value !== req.body.password) {
        return Promise.reject("Passwords do not match");
      }

      return true;
    }),
];
//
//user controller
////update validations

export const updateUserValidations = [
  // 1. Validate user ID (for team member updates)
  param("id").optional().isMongoId().withMessage("Invalid user ID"),

  // 2. Name validation
  body("name")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Name cannot be empty")
    .bail()
    .isLength({ max: 100 })
    .withMessage("Name cannot exceed 100 characters"),

  // 3. Phone validation
  body("phone")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Phone number cannot be empty")
    .bail()
    .isMobilePhone("any")
    .withMessage("Enter a valid phone number")
    .bail()
    .custom(async (value, { req }) => {
      const userId = req.params!.id || req.user!.id;

      const existingPhone = await User.findOne({
        phone: value,
        _id: { $ne: userId },
      });

      if (existingPhone) {
        throw new Error("Phone number already registered");
      }

      return true;
    }),

  // 4. Avatar validation
  body("avatar")
    .optional()
    .trim()
    .isURL()
    .withMessage("Avatar must be a valid URL"),

  // 5. Address validation
  body("address")
    .optional()
    .isObject()
    .withMessage("Address must be an object"),

  // 6. Role validation
  body("role")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Role cannot be empty")
    .bail()
    .matches(/^[a-z][a-z0-9_]*$/)
    .withMessage("Invalid role format")
    .bail()
    .custom(async (value, { req }) => {
      const selectedRole = await Role.findOne({
        slug: value,
        isActive: true,
      });

      if (!selectedRole) {
        throw new Error("Role not found or inactive");
      }

      req.body.role = selectedRole;

      return true;
    }),
];

// =========================
// CHANGE PASSWORD
// =========================

export const changePasswordValidations = [
  body("currentPassword")
    .notEmpty()
    .withMessage("Current password is required"),

  body("newPassword")
    .notEmpty()
    .withMessage("New password is required")
    .isLength({ min: 8 })
    .withMessage("New password must be at least 8 characters"),

  body("confirmPassword")
    .notEmpty()
    .withMessage("Confirm password is required")
    .custom((value, { req }) => {
      if (value !== req.body.newPassword) {
        return Promise.reject("New passwords do not match");
      }

      return true;
    }),
];
//del user
// =========================
// DELETE USER VALIDATIONS
// =========================

export const deleteUserValidations = [
  param("id")
    .trim()
    .notEmpty()
    .withMessage("User ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid user ID"),
];
//for category controller

// =========================
// CREATE CATEGORY
// =========================

export const createCategoryValidations = [
  body("name")
    .notEmpty()
    .withMessage("Category name is required")
    .trim()
    .custom(async (value) => {
      const category = await Category.findOne({
        name: value,
      });

      if (category) {
        return Promise.reject("Category already exists");
      }

      return true;
    }),

  body("description")
    .optional()
    .isString()
    .withMessage("Description must be a string"),

  body("image").optional().isString().withMessage("Image must be a string"),

  body("parentCategory")
    .optional()
    .isMongoId()
    .withMessage("Invalid parent category ID")
    .custom(async (value) => {
      const parent = await Category.findById(value);

      if (!parent) {
        return Promise.reject("Parent category not found");
      }

      return true;
    }),
];

//update category

export const updateCategoryValidations = [
  // Check category ID
  param("id").isMongoId().withMessage("Invalid category ID"),

  // Check name
  body("name")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Category name cannot be empty")
    .custom(async (value, { req }) => {
      const existingCategory = await Category.findOne({
        name: value,
        _id: { $ne: req.params?.id },
      });

      if (existingCategory) {
        return Promise.reject("Category name already exists");
      }

      return true;
    }),

  // Description
  body("description").optional().trim(),

  // Image
  body("image").optional().trim(),

  // Parent category
  body("parentCategory")
    .optional({ nullable: true })
    .custom(async (value, { req }) => {
      // Allow empty parent category
      if (value === "" || value === null) {
        return true;
      }

      // Category cannot be its own parent
      if (value === req.params?.id) {
        return Promise.reject("A category cannot be its own parent");
      }

      // Parent category must exist
      const parent = await Category.findById(value);

      if (!parent) {
        return Promise.reject("Parent category not found");
      }

      return true;
    }),

  // isActive
  body("isActive")
    .optional()
    .isBoolean()
    .withMessage("isActive must be a boolean"),
];
// =========================
// CATEGORY ID VALIDATION
// =========================

export const categoryIdValidation = [
  param("id").isMongoId().withMessage("Invalid category ID"),
];
//product controller

// =========================
// CREATE PRODUCT VALIDATION
// =========================

export const createProductValidations = [
  // Name
  body("name").trim().notEmpty().withMessage("Product name is required"),

  // Description
  body("description")
    .trim()
    .notEmpty()
    .withMessage("Product description is required"),

  // Brand
  body("brand").optional().trim(),

  // Category
  body("category")
    .notEmpty()
    .withMessage("Category is required")
    .isMongoId()
    .withMessage("Invalid category ID")
    .custom(async (value) => {
      const category = await Category.findById(value);

      if (!category) {
        return Promise.reject("Category not found");
      }

      return true;
    }),

  // Images
  body("images").optional().isArray().withMessage("Images must be an array"),

  // Price
  body("price")
    .notEmpty()
    .withMessage("Price is required")
    .isFloat({ min: 0 })
    .withMessage("Price must be a positive number"),

  // Discount Price
  body("discountPrice")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Discount price must be a positive number"),

  // Tax
  body("tax")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Tax must be a positive number"),

  // Stock
  body("stock")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Stock cannot be negative"),

  // SKU
  body("sku")
    .trim()
    .notEmpty()
    .withMessage("SKU is required")
    .custom(async (value) => {
      const existingProduct = await Product.findOne({
        sku: value,
      });

      if (existingProduct) {
        return Promise.reject("Product with this SKU already exists");
      }

      return true;
    }),

  // Low Stock Threshold
  body("lowStockThreshold")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Low stock threshold cannot be negative"),

  // Specifications
  body("specifications")
    .optional()
    .isObject()
    .withMessage("Specifications must be an object"),

  // Tags
  body("tags").optional().isArray().withMessage("Tags must be an array"),

  // Weight
  body("weight")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Weight cannot be negative"),

  // Active status
  body("isActive")
    .optional()
    .isBoolean()
    .withMessage("isActive must be a boolean"),

  // Featured status
  body("isFeatured")
    .optional()
    .isBoolean()
    .withMessage("isFeatured must be a boolean"),
];
//get by id,//del by id

// =========================
// PRODUCT ID VALIDATION
// =========================

export const productIdValidation = [
  param("id").isMongoId().withMessage("Invalid product ID"),
];
// related product validation
export const getRelatedProductsValidations = [
  param("id")
    .isMongoId()
    .withMessage("Invalid product ID")
    .custom(async (value) => {
      const product = await Product.findById(value);

      if (!product) {
        return Promise.reject("Product not found");
      }

      return true;
    }),
];
// get all products

export const getAllProductsValidation = [
  // LIMIT
  query("limit")
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage("Limit must be between 1 and 50"),

  // PRODUCT TYPE
  query("type")
    .optional()
    .isString()
    .bail()
    .isIn(["best-sellers", "new-arrivals", "todays-deals", "offers"])
    .withMessage("Invalid product type"),

  // SORT TYPE
  query("sortType")
    .optional()
    .isString()
    .bail()
    .isIn(["price", "createdAt", "name"])
    .withMessage("Invalid sort option"),

  // SORT ORDER
  query("sortOrder")
    .optional()
    .isIn(["1", "-1"])
    .withMessage("Sort order must be 1 or -1"),

  // CURSOR ID
  query("cursorId")
    .optional()
    .isMongoId()
    .withMessage("Invalid cursor ID")
    .bail()
    .custom((_, { req }) => {
      const request = req as Request;

      const sortType =
        typeof request.query.sortType === "string"
          ? request.query.sortType
          : "price";

      const cursorPrice = request.query.cursorPrice;

      if (sortType !== "price") {
        throw new Error(
          "Cursor pagination is only supported for price sorting",
        );
      }

      if (
        typeof cursorPrice !== "string" ||
        cursorPrice.trim() === "" ||
        !Number.isFinite(Number(cursorPrice))
      ) {
        throw new Error("A valid price cursor is required");
      }

      return true;
    }),

  // CURSOR PRICE
  query("cursorPrice")
    .optional()
    .isFloat()
    .withMessage("Cursor price must be a valid number"),

  // CATEGORY ID
  query("category").optional().isMongoId().withMessage("Invalid category ID"),

  // SEARCH
  query("search").optional().isString().withMessage("Search must be a string"),
];

//update product

// =========================
// UPDATE PRODUCT VALIDATION
// =========================

export const updateProductValidations = [
  // Product ID
  param("id").isMongoId().withMessage("Invalid product ID"),

  // Name
  body("name")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Product name cannot be empty"),

  // Description
  body("description")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("Product description cannot be empty"),

  // Brand
  body("brand").optional().trim(),

  // Category
  body("category")
    .optional()
    .isMongoId()
    .withMessage("Invalid category ID")
    .custom(async (value) => {
      const category = await Category.findById(value);

      if (!category) {
        return Promise.reject("Category not found");
      }

      return true;
    }),

  // Images
  body("images").optional().isArray().withMessage("Images must be an array"),

  // Price
  body("price")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Price must be a positive number"),

  // Discount Price
  body("discountPrice")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Discount price must be a positive number"),

  // Tax
  body("tax")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Tax must be a positive number"),

  // Stock
  body("stock")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Stock cannot be negative"),

  // SKU
  body("sku")
    .optional()
    .trim()
    .notEmpty()
    .withMessage("SKU cannot be empty")
    .custom(async (value, { req }) => {
      const existingProduct = await Product.findOne({
        sku: value,
        _id: { $ne: req.params?.id },
      });

      if (existingProduct) {
        return Promise.reject("SKU already exists");
      }

      return true;
    }),

  // Low Stock Threshold
  body("lowStockThreshold")
    .optional()
    .isInt({ min: 0 })
    .withMessage("Low stock threshold cannot be negative"),

  // Specifications
  body("specifications")
    .optional()
    .isObject()
    .withMessage("Specifications must be an object"),

  // Tags
  body("tags").optional().isArray().withMessage("Tags must be an array"),

  // Weight
  body("weight")
    .optional()
    .isFloat({ min: 0 })
    .withMessage("Weight cannot be negative"),

  // Active status
  body("isActive")
    .optional()
    .isBoolean()
    .withMessage("isActive must be a boolean"),

  // Featured status
  body("isFeatured")
    .optional()
    .isBoolean()
    .withMessage("isFeatured must be a boolean"),
];
//wishlist
///add to wishlist
export const addWishlistValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")

    .isMongoId()
    .withMessage("Invalid Product ID")

    .custom(async (productId, { req }) => {
      // Check product exists
      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      // Get logged-in user
      const userId = (req as any).user?.id;

      if (!userId) {
        throw new Error("Unauthorized");
      }

      // Check wishlist
      const existingWishlist = await Wishlist.findOne({
        user: userId,
        product: productId,
      });

      if (existingWishlist) {
        throw new Error("Product already exists in wishlist");
      }

      return true;
    }),
];
// =========================
// GET MY WISHLIST
// =========================

export const getMyWishlistValidations = [
  body("user").custom(async (_value, { req }) => {
    const userId = (req as any).user?.id;

    // Check logged-in user
    if (!userId) {
      return Promise.reject("Unauthorized");
    }

    // Check user exists in database
    const user = await User.findById(userId);

    if (!user) {
      return Promise.reject("User not found");
    }

    return true;
  }),
];
//remove wishlist
// =========================
// REMOVE FROM WISHLIST
// =========================

export const removeWishlistValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")

    .isMongoId()
    .withMessage("Invalid Product ID")

    .custom(async (productId, { req }) => {
      // Check logged-in user
      const userId = (req as any).user?.id;

      if (!userId) {
        return Promise.reject("Unauthorized");
      }

      // Check product exists
      const product = await Product.findById(productId);

      if (!product) {
        return Promise.reject("Product not found");
      }

      // Check product exists in user's wishlist
      const wishlist = await Wishlist.findOne({
        user: userId,
        product: productId,
      });

      if (!wishlist) {
        return Promise.reject("Product not found in wishlist");
      }

      return true;
    }),
];
//cart
//add to cart validation
// =========================
// ADD TO CART VALIDATION
// =========================

export const addToCartValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")

    .isMongoId()
    .withMessage("Invalid Product ID")

    .custom(async (productId, { req }) => {
      const userId = (req as any).user?.id;

      if (!userId) {
        throw new Error("Unauthorized");
      }

      // Check product
      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      // Check product is active
      if (!product.isActive) {
        throw new Error("Product is not available");
      }

      // Check product stock
      if (product.stock <= 0) {
        throw new Error("Product is out of stock");
      }

      // Check requested quantity
      const quantity = req.body.quantity ?? 1;

      if (!Number.isInteger(quantity) || quantity < 1) {
        throw new Error("Quantity must be at least 1");
      }

      // Check requested quantity against stock
      if (quantity > product.stock) {
        throw new Error("Requested quantity is greater than available stock");
      }

      // Check existing cart item
      const existingCartItem = await Cart.findOne({
        user: userId,
        product: productId,
      });

      // If product already exists,
      // check final quantity
      if (existingCartItem) {
        const newQuantity = existingCartItem.quantity + quantity;

        if (newQuantity > product.stock) {
          throw new Error("Not enough stock available");
        }
      }

      return true;
    }),
];
//get my cart
// =========================
// GET MY CART VALIDATION
// =========================

export const getMyCartValidation = [
  body().custom(async (_value, { req }) => {
    const userId = (req as any).user?.id;

    if (!userId) {
      throw new Error("Unauthorized");
    }

    const user = await User.findById(userId);

    if (!user) {
      throw new Error("User not found");
    }

    return true;
  }),
];
// =========================
// UPDATE CART QUANTITY VALIDATION
// =========================

export const updateCartValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")

    .isMongoId()
    .withMessage("Invalid Product ID")

    .custom(async (productId, { req }) => {
      const userId = (req as any).user?.id;

      if (!userId) {
        throw new Error("Unauthorized");
      }

      // Check product
      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      // Check product availability
      if (!product.isActive) {
        throw new Error("Product is not available");
      }

      // Check product stock
      if (product.stock <= 0) {
        throw new Error("Product is out of stock");
      }

      // Check product exists in user's cart
      const cartItem = await Cart.findOne({
        user: userId,
        product: productId,
      });

      if (!cartItem) {
        throw new Error("Product not found in cart");
      }

      return true;
    }),

  body("quantity")
    .notEmpty()
    .withMessage("Quantity is required")

    .isInt({ min: 1 })
    .withMessage("Quantity must be at least 1")

    .custom(async (quantity, { req }) => {
      const productId = req.params?.productId;

      if (!productId) {
        throw new Error("Product ID is required");
      }

      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      if (quantity > product.stock) {
        throw new Error("Requested quantity is greater than available stock");
      }

      return true;
    }),
];
//remove cart validation
// =========================
// REMOVE FROM CART VALIDATION
// =========================

export const removeFromCartValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")

    .isMongoId()
    .withMessage("Invalid Product ID")

    .custom(async (productId, { req }) => {
      const userId = (req as any).user?.id;

      if (!userId) {
        throw new Error("Unauthorized");
      }

      const cartItem = await Cart.findOne({
        user: userId,
        product: productId,
      });

      if (!cartItem) {
        throw new Error("Product not found in cart");
      }

      return true;
    }),
];
//clear validation

// =========================
// CLEAR CART VALIDATION
// =========================

export const clearCartValidation = [
  body().custom(async (_value, { req }) => {
    const userId = (req as any).user?.id;

    if (!userId) {
      throw new Error("Unauthorized");
    }

    const user = await User.findById(userId);

    if (!user) {
      throw new Error("User not found");
    }

    return true;
  }),
];
//verify otp validation
export const verifyOtpValidations = [
  body("email")
    .notEmpty()
    .withMessage("Email is required")
    .isEmail()
    .withMessage("Please enter a valid email")
    .custom(async (value) => {
      const user = await User.findOne({
        email: value,
      });

      if (!user) {
        throw new Error("Email does not exist");
      }

      if (!user.resetPasswordOtp) {
        throw new Error("OTP not found. Please request a new OTP");
      }

      if (!user.resetPasswordOtpExpires) {
        throw new Error("OTP expiry not found. Please request a new OTP");
      }

      if (new Date() > user.resetPasswordOtpExpires) {
        throw new Error("OTP has expired. Please request a new OTP");
      }

      return true;
    }),

  body("otp")
    .notEmpty()
    .withMessage("OTP is required")
    .isLength({
      min: 6,
      max: 6,
    })
    .withMessage("OTP must be 6 digits")
    .isNumeric()
    .withMessage("OTP must contain only numbers"),
];

// =========================
// CREATE ORDER VALIDATIONS
// =========================

export const createOrderValidations = [
  // VALIDATE ADDRESS ID

  body("addressId")
    .notEmpty()
    .withMessage("Address ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid address ID"),

  // VALIDATE PAYMENT METHOD

  body("paymentMethod")
    .notEmpty()
    .withMessage("Payment method is required")
    .bail()
    .isString()
    .withMessage("Payment method must be a string")
    .bail()
    .trim()
    .isIn(["cod", "credit_card", "debit_card", "net_banking", "upi"])
    .withMessage("Invalid payment method"),
];

// =========================
// GET ORDER BY ID VALIDATION
// =========================

export const showSellerValidations = [
  query("type")
    .optional()
    .isString()
    .bail()
    .isIn(["all", "pending", "shipped"])
    .withMessage("Type must be all, pending, or shipped"),
  query("page")
    .optional()
    .isInt({ min: 1 })
    .withMessage("Page must be a positive integer"),
  query("limit")
    .optional()
    .isInt({ min: 1, max: 50 })
    .withMessage("Limit must be between 1 and 50"),
];

export const getOrderByIdValidations = [
  param("orderId")
    .notEmpty()
    .withMessage("Order ID is required")
    .isMongoId()
    .withMessage("Invalid order ID"),
];

// =========================
// CANCEL ORDER VALIDATION
// =========================

export const cancelOrderValidations = [
  param("orderId")
    .notEmpty()
    .withMessage("Order ID is required")
    .isMongoId()
    .withMessage("Invalid order ID"),
];
// =========================
// HANDLE RETURN ORDER VALIDATIONS
// =========================

export const handleReturnOrderValidations = [
  // SELLER ORDER ID
  param("sellerOrderId")
    .notEmpty()
    .withMessage("Seller order ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid seller order ID"),

  // ACTION
  body("action")
    .notEmpty()
    .withMessage("Return action is required")
    .bail()
    .isString()
    .withMessage("Return action must be a string")
    .bail()
    .isIn([...RETURN_ORDER_ACTIONS])
    .withMessage("Invalid return action"),

  // RETURN REASON
  body("reason")
    .if(body("action").equals("REQUEST"))
    .notEmpty()
    .withMessage("Return reason is required")
    .bail()
    .isString()
    .withMessage("Return reason must be a string")
    .bail()
    .trim(),

  // DESCRIPTION
  body("description")
    .if(body("action").equals("REQUEST"))
    .optional()
    .isString()
    .withMessage("Description must be a string")
    .bail()
    .trim(),

  // IMAGES
  body("images")
    .if(body("action").equals("REQUEST"))
    .optional()
    .isArray()
    .withMessage("Images must be an array"),

  body("images.*")
    .if(body("action").equals("REQUEST"))
    .isString()
    .withMessage("Each image must be a string")
    .bail()
    .trim()
    .notEmpty()
    .withMessage("Each image must be a non-empty string"),

  // RETURN QUANTITY
  body("quantity")
    .if(body("action").equals("REQUEST"))
    .custom(
      (value: unknown) =>
        typeof value === "number" &&
        Number.isSafeInteger(value) &&
        value > 0,
    )
    .withMessage("Return quantity must be a positive whole number"),

  // REJECTION REASON
  body("rejectionReason")
    .if(body("action").equals("REJECT"))
    .notEmpty()
    .withMessage("Rejection reason is required")
    .bail()
    .isString()
    .withMessage("Rejection reason must be a string")
    .bail()
    .trim(),
];
//for subscription validation

export const subscriptionValidation = [
  body("email")
    .trim()
    .notEmpty()
    .withMessage("Email is required")
    .bail()
    .isEmail()
    .withMessage("Please enter a valid email address")
    .normalizeEmail(),
];

// =========================
// REVIEW VALIDATIONS
// =========================
//create reviews

export const createReviewValidation = [
  // Check productId
  body("productId")
    .notEmpty()
    .withMessage("Product ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid product ID")
    .bail()
    .custom(async (productId, { req }) => {
      // Check whether product exists
      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      // Check whether user already reviewed this product
      const existingReview = await Review.findOne({
        user: req.user?.id,
        product: productId,
      });

      if (existingReview) {
        throw new Error("You have already reviewed this product");
      }

      return true;
    }),

  // Check rating
  body("rating")
    .notEmpty()
    .withMessage("Rating is required")
    .bail()
    .isInt({ min: 1, max: 5 })
    .withMessage("Rating must be between 1 and 5"),

  // Check comment
  body("comment").trim().notEmpty().withMessage("Comment is required"),
];
//get review

// GET PRODUCT REVIEWS VALIDATION

export const getProductReviewsValidation = [
  param("productId")
    .notEmpty()
    .withMessage("Product ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid product ID")
    .bail()
    .custom(async (productId) => {
      // Check whether product exists
      const product = await Product.findById(productId);

      if (!product) {
        throw new Error("Product not found");
      }

      return true;
    }),
];
// update  validation
export const updateReviewValidations = [
  param("reviewId")
    .notEmpty()
    .withMessage("Review ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid review ID"),

  body("rating")
    .customSanitizer((value) => (value === "" ? undefined : value))
    .optional()
    .isInt({ min: 1, max: 5 })
    .withMessage("Rating must be an integer between 1 and 5")
    .toInt(),

  body("comment")
    .optional({ checkFalsy: true })
    .isString()
    .withMessage("Comment must be a string")
    .bail()
    .trim(),
];
//for get  and del
export const reviewIdValidations = [
  param("reviewId")
    .notEmpty()
    .withMessage("Review ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid review ID"),
];
//create payment validation

export const createPaymentValidations = [
  body("orderId")
    .notEmpty()
    .withMessage("Order ID is required")
    .bail()
    .isMongoId()
    .withMessage("Invalid order ID")
    .bail()
    .custom(async (orderId, { req }) => {
      const order = await Order.findOne({
        _id: orderId,
        user: req.user?.id,
      });

      if (!order) {
        throw new Error("Order not found");
      }

      // CHECK ORDER STATUS
      if (order.paymentStatus === "paid" || order.orderStatus === "cancelled") {
        throw new Error(
          `Payment not allowed. Order is ${
            order.paymentStatus === "paid"
              ? " Order is already paid"
              : order.orderStatus
          }`,
        );
      }

      // CHECK PAYMENT METHOD
      const { paymentMethod } = req.body;

      if (
        (paymentMethod === "cod" && order.paymentMethod !== "cod") ||
        (paymentMethod === "stripe" && order.paymentMethod === "cod")
      ) {
        throw new Error("Payment method does not match the order");
      }

      // CHECK ORDER AMOUNT
      if (!Number.isFinite(order.totalAmount) || order.totalAmount <= 0) {
        throw new Error("Invalid order amount");
      }

      req.body.order = order;
      return true;
    }),

  body("paymentMethod")
    .notEmpty()
    .withMessage("Payment method is required")
    .bail()
    .isIn(["stripe", "cod"])
    .withMessage("Invalid payment method"),
];

//verify
// =================================================
// VERIFY PAYMENT VALIDATIONS
// =================================================

export const verifyPaymentValidations = [
  body("paymentIntentId")
    .notEmpty()
    .withMessage("PaymentIntent ID is required")
    .bail()
    .isString()
    .withMessage("PaymentIntent ID must be a string")
    .bail()
    .matches(/^pi_[a-zA-Z0-9]+$/)
    .withMessage("Invalid PaymentIntent ID")
    .bail()
    .custom(async (paymentIntentId, { req }) => {
      const payment = await Payment.findOne({
        stripePaymentIntentId: paymentIntentId,
        user: req.user?.id,
        paymentMethod: "stripe",
      });

      if (!payment) {
        throw new Error("Payment not found");
      }

      req.body.payment = payment;

      return true;
    }),
];
//get summary validation
// =================================================
// GET PAYMENT SUMMARY VALIDATIONS
// =================================================

export const getPaymentSummaryValidations = [
  body("paymentMethod")
    .notEmpty()
    .withMessage("Payment method is required")
    .bail()
    .isString()
    .withMessage("Payment method must be a string")
    .bail()
    .isIn(["stripe", "cod"])
    .withMessage("Invalid payment method"),
];

