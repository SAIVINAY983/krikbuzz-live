import type { UserRole } from "@krikbuzz/shared";
import jwt, { type SignOptions } from "jsonwebtoken";
import { env } from "../config/env.js";
import { AppError } from "../errors/app-error.js";

export interface AuthTokenPayload {
  sub: string;
  email: string;
  role: UserRole;
}

function getJwtSecret(): string {
  if (!env.JWT_SECRET) {
    throw new AppError("JWT secret is not configured", 500, "AUTH_CONFIG_ERROR");
  }
  return env.JWT_SECRET;
}

export function signAuthToken(payload: AuthTokenPayload): string {
  const options: SignOptions = {
    expiresIn: env.JWT_EXPIRES_IN as NonNullable<SignOptions["expiresIn"]>,
  };
  return jwt.sign(payload, getJwtSecret(), options);
}

export function verifyAuthToken(token: string): AuthTokenPayload {
  try {
    const decoded = jwt.verify(token, getJwtSecret());
    if (
      typeof decoded !== "object" ||
      decoded === null ||
      typeof decoded.sub !== "string" ||
      typeof decoded.email !== "string" ||
      (decoded.role !== "FAN" && decoded.role !== "ADMIN")
    ) {
      throw new AppError("Invalid authentication token", 401, "INVALID_TOKEN");
    }

    return {
      sub: decoded.sub,
      email: decoded.email,
      role: decoded.role,
    };
  } catch (err) {
    if (err instanceof AppError) {
      throw err;
    }
    throw new AppError("Invalid or expired authentication token", 401, "INVALID_TOKEN");
  }
}
