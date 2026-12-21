import { Router } from "express";
import type { HealthResponse } from "@krikbuzz/shared";

export const healthRouter = Router();

healthRouter.get("/health", (_req, res) => {
  const payload: HealthResponse = { status: "ok" };
  res.status(200).json(payload);
});
