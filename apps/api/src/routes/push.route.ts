import { pushSubscriptionSchema, pushUnsubscribeSchema } from "@krikbuzz/shared";
import { Router } from "express";
import { AppError } from "../errors/app-error.js";
import { authenticateJwt } from "../middleware/auth.middleware.js";
import {
  getVapidPublicKey,
  registerPushSubscription,
  removePushSubscription,
} from "../services/push.service.js";

export const pushRouter = Router();

pushRouter.get("/vapid-public-key", authenticateJwt, (_req, res) => {
  res.status(200).json(getVapidPublicKey());
});

pushRouter.post("/subscribe", authenticateJwt, async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required", 401, "UNAUTHORIZED");
    }
    const input = pushSubscriptionSchema.parse(req.body);
    const subscription = await registerPushSubscription(req.user.id, input);
    res.status(201).json({ subscription });
  } catch (err) {
    next(err);
  }
});

pushRouter.delete("/subscribe", authenticateJwt, async (req, res, next) => {
  try {
    if (!req.user) {
      throw new AppError("Authentication required", 401, "UNAUTHORIZED");
    }
    const { endpoint } = pushUnsubscribeSchema.parse(req.body);
    const result = await removePushSubscription(req.user.id, endpoint);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});
