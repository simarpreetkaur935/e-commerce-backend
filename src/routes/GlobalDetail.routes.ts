import { Router } from "express";

import {
  getGlobalOrderDetails,
} from "../app/Controllers/GlobalDetail.controller";


import { protect } from "../app/Middleware/Auth.middleware";


const router = Router();

// =========================
// GLOBAL ADMIN AND SELLER DETAILS
// =========================

router.get("/orders", protect, getGlobalOrderDetails);

export default router;