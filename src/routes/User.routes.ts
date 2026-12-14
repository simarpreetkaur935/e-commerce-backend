import express from "express";

import {
  getMyProfile,
  updateMyProfile,
  changePassword,
  deleteMyAccount,
  createUser,
} from "../app/Controllers/User.controller";

import { protect } from "../app/Middleware/Auth.middleware";

import {
  createUserValidations,
  updateUserValidations,
} from "../app/Middleware/Validations.middleware";

import { ErrorsCheck } from "../app/Middleware/ErrorsCheck.middleware";

const userRoutes = express.Router();

// Get my profile
userRoutes.get("/me", protect, getMyProfile);

// Update my profile
userRoutes.patch(
  "/me",
  protect,
  updateUserValidations,
  ErrorsCheck,
  updateMyProfile,
);

// Change password
userRoutes.put("/change-password", protect, changePassword);

// Delete my account
userRoutes.delete("/me", protect, deleteMyAccount);

// Create user// user management
userRoutes.post("/", protect, createUserValidations, ErrorsCheck, createUser);

// Update user // user management
userRoutes.patch(
  "/:id",
  protect,
  updateUserValidations,
  ErrorsCheck,
  updateMyProfile,
);

export default userRoutes;
