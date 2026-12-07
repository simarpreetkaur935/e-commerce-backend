import { Router } from "express";

import {
  getGlobalOrderDetails,
  getTotalSales,
} from "../app/Controllers/GlobalDetail.controller";


import { protect } from "../app/Middleware/Auth.middleware";


const router = Router();

// =========================
// GLOBAL ADMIN AND SELLER DETAILS
// =========================

router.get("/orders", protect, getGlobalOrderDetails);
router.get("/total-sales", protect, getTotalSales);

export default router;
