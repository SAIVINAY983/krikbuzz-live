import {
  askMatchSchema,
  ballsQuerySchema,
  createChatMessageSchema,
  createPredictionSchema,
} from "@krikbuzz/shared";
import { Router } from "express";
import { z } from "zod";
import { AppError } from "../errors/app-error.js";
import { authenticateJwt, requireRole } from "../middleware/auth.middleware.js";
import { askTheMatch } from "../services/ask-match.service.js";
import {
  listMatchChatMessages,
  submitChatMessage,
} from "../services/chat.service.js";
import { getInningsSummary } from "../services/innings-summary.service.js";
import {
  getMatchBallsSince,
  listMatches,
  recordAndBroadcastNextDelivery,
} from "../services/match-simulator.service.js";
import {
  getMatchLeaderboard,
  getUserPredictionsForMatch,
  submitPrediction,
} from "../services/prediction.service.js";

const matchIdParamSchema = z.object({
  id: z.string().trim().min(1, "Match ID is required"),
});

export const matchesRouter = Router();

matchesRouter.get("/", async (_req, res, next) => {
  try {
    const matches = await listMatches();
    res.status(200).json({ matches });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/balls", async (req, res, next) => {
  try {
    const { id } = matchIdParamSchema.parse(req.params);
    const { since } = ballsQuerySchema.parse(req.query);
    const balls = await getMatchBallsSince(id, since);
    res.status(200).json({
      matchId: id,
      since,
      balls,
    });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  "/:id/predictions",
  authenticateJwt,
  requireRole("FAN"),
  async (req, res, next) => {
    try {
      const { id } = matchIdParamSchema.parse(req.params);
      const input = createPredictionSchema.parse(req.body);
      if (!req.user) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }
      const prediction = await submitPrediction(req.user.id, id, input);
      res.status(201).json({ prediction });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.get(
  "/:id/predictions/me",
  authenticateJwt,
  async (req, res, next) => {
    try {
      const { id } = matchIdParamSchema.parse(req.params);
      if (!req.user) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }
      const predictions = await getUserPredictionsForMatch(req.user.id, id);
      res.status(200).json({ predictions });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.get("/:id/leaderboard", async (req, res, next) => {
  try {
    const { id } = matchIdParamSchema.parse(req.params);
    const entries = await getMatchLeaderboard(id);
    res.status(200).json({
      matchId: id,
      entries,
    });
  } catch (err) {
    next(err);
  }
});

matchesRouter.get("/:id/chat", async (req, res, next) => {
  try {
    const { id } = matchIdParamSchema.parse(req.params);
    const messages = await listMatchChatMessages(id);
    res.status(200).json({
      matchId: id,
      messages,
    });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  "/:id/chat",
  authenticateJwt,
  requireRole("FAN"),
  async (req, res, next) => {
    try {
      const { id } = matchIdParamSchema.parse(req.params);
      const { text } = createChatMessageSchema.parse(req.body);
      if (!req.user) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }
      const message = await submitChatMessage(req.user.id, id, text);
      res.status(201).json({ message });
    } catch (err) {
      next(err);
    }
  },
);

matchesRouter.post(
  "/:id/ask",
  authenticateJwt,
  requireRole("FAN"),
  async (req, res, next) => {
    try {
      const { id } = matchIdParamSchema.parse(req.params);
      const { question } = askMatchSchema.parse(req.body);
      if (!req.user) {
        throw new AppError("Authentication required", 401, "UNAUTHORIZED");
      }
      const result = await askTheMatch(req.user.id, id, question);
      res.status(200).json(result);
    } catch (err) {
      next(err);
    }
  },
);

const summaryQuerySchema = z.object({
  innings: z.coerce.number().int().min(1).max(2).optional(),
});

matchesRouter.get("/:id/summary", async (req, res, next) => {
  try {
    const { id } = matchIdParamSchema.parse(req.params);
    const { innings } = summaryQuerySchema.parse(req.query);
    const summary = await getInningsSummary(id, innings);
    res.status(200).json({ summary });
  } catch (err) {
    next(err);
  }
});

matchesRouter.post(
  "/:id/simulate",
  authenticateJwt,
  requireRole("ADMIN"),
  async (req, res, next) => {
    try {
      const { id } = matchIdParamSchema.parse(req.params);
      const result = await recordAndBroadcastNextDelivery(id);
      res.status(200).json({
        status: "accepted",
        matchId: id,
        triggeredBy: req.user?.id,
        ...result,
      });
    } catch (err) {
      next(err);
    }
  },
);
