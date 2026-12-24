import cors from "cors";
import express from "express";
import { env } from "./config/env.js";
import { errorHandler, notFoundHandler } from "./middleware/error-handler.js";
import { authRouter } from "./routes/auth.route.js";
import { healthRouter } from "./routes/health.route.js";
import { matchesRouter } from "./routes/matches.route.js";
import { pushRouter } from "./routes/push.route.js";

export function createApp(): express.Express {
  const app = express();

  app.use(
    cors({
      origin: env.CLIENT_ORIGIN,
      credentials: true,
    }),
  );
  app.use(express.json({ limit: "1mb" }));

  app.use("/api", healthRouter);
  app.use("/api/auth", authRouter);
  app.use("/api/matches", matchesRouter);
  app.use("/api/push", pushRouter);

  app.use(notFoundHandler);
  app.use(errorHandler);

  return app;
}
