import { loginSchema, signupSchema } from "@krikbuzz/shared";
import { Router } from "express";
import { authenticateJwt } from "../middleware/auth.middleware.js";
import * as authService from "../services/auth.service.js";

export const authRouter = Router();

authRouter.post("/signup", async (req, res, next) => {
  try {
    const input = signupSchema.parse(req.body);
    const result = await authService.signup(input);
    res.status(201).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.post("/login", async (req, res, next) => {
  try {
    const input = loginSchema.parse(req.body);
    const result = await authService.login(input);
    res.status(200).json(result);
  } catch (err) {
    next(err);
  }
});

authRouter.get("/me", authenticateJwt, (req, res) => {
  res.status(200).json({ user: req.user });
});
