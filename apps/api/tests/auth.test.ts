import request from "supertest";
import { beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import bcrypt from "bcrypt";

interface StoredUser {
  id: string;
  name: string;
  email: string;
  passwordHash: string;
  role: "FAN" | "ADMIN";
  createdAt: Date;
  updatedAt: Date;
}

const usersByEmail = new Map<string, StoredUser>();
let idCounter = 1;

vi.mock("../src/lib/prisma.js", () => ({
  prisma: {
    user: {
      findUnique: vi.fn(async ({ where }: { where: { email: string } }) => {
        return usersByEmail.get(where.email) ?? null;
      }),
      create: vi.fn(
        async ({
          data,
        }: {
          data: { name: string; email: string; passwordHash: string; role: "FAN" | "ADMIN" };
        }) => {
          const now = new Date();
          const user: StoredUser = {
            id: `user_${idCounter++}`,
            name: data.name,
            email: data.email,
            passwordHash: data.passwordHash,
            role: data.role,
            createdAt: now,
            updatedAt: now,
          };
          usersByEmail.set(user.email, user);
          return user;
        },
      ),
    },
    $disconnect: vi.fn(async () => undefined),
  },
}));

vi.mock("../src/services/match-simulator.service.js", () => ({
  recordAndBroadcastNextDelivery: vi.fn(async () => ({
    ball: { sequence: 1 },
    innings: { runs: 1 },
  })),
  listMatches: vi.fn(async () => []),
  getMatchBallsSince: vi.fn(async () => []),
}));

let createApp: typeof import("../src/app.js").createApp;

beforeAll(async () => {
  process.env.JWT_SECRET = "vitest-secret-key-for-auth-tests-only";
  process.env.BCRYPT_SALT_ROUNDS = "4";
  ({ createApp } = await import("../src/app.js"));
});

beforeEach(() => {
  usersByEmail.clear();
  idCounter = 1;
});

describe("Authentication & RBAC", () => {
  it("creates a FAN account on signup, hashes password with bcrypt, and omits passwordHash", async () => {
    const app = createApp();
    const res = await request(app).post("/api/auth/signup").send({
      name: "Virat Fan",
      email: "Virat.Fan@Example.com",
      password: "Password123!",
    });

    expect(res.status).toBe(201);
    expect(typeof res.body.token).toBe("string");
    expect(res.body.user).toMatchObject({
      name: "Virat Fan",
      email: "virat.fan@example.com",
      role: "FAN",
    });
    expect(res.body.user.passwordHash).toBeUndefined();

    const stored = usersByEmail.get("virat.fan@example.com");
    expect(stored).toBeDefined();
    expect(stored?.passwordHash).not.toBe("Password123!");
    expect(await bcrypt.compare("Password123!", stored!.passwordHash)).toBe(true);
  });

  it("prevents public signup from creating ADMIN accounts even when role is supplied", async () => {
    const app = createApp();
    const res = await request(app).post("/api/auth/signup").send({
      name: "Sneaky Admin",
      email: "sneaky@example.com",
      password: "Password123!",
      role: "ADMIN",
    });

    expect(res.status).toBe(201);
    expect(res.body.user.role).toBe("FAN");
    expect(usersByEmail.get("sneaky@example.com")?.role).toBe("FAN");
  });

  it("rejects duplicate email on signup with 409", async () => {
    const app = createApp();
    await request(app).post("/api/auth/signup").send({
      name: "First User",
      email: "dup@example.com",
      password: "Password123!",
    });

    const res = await request(app).post("/api/auth/signup").send({
      name: "Second User",
      email: "dup@example.com",
      password: "Password123!",
    });

    expect(res.status).toBe(409);
    expect(res.body).toMatchObject({
      error: {
        code: "EMAIL_ALREADY_EXISTS",
      },
    });
  });

  it("validates signup payload with Zod", async () => {
    const app = createApp();
    const res = await request(app).post("/api/auth/signup").send({
      name: "A",
      email: "not-an-email",
      password: "short",
    });

    expect(res.status).toBe(400);
    expect(res.body).toMatchObject({
      error: {
        code: "VALIDATION_ERROR",
      },
    });
  });

  it("logs in with valid credentials and rejects invalid credentials", async () => {
    const app = createApp();
    await request(app).post("/api/auth/signup").send({
      name: "Rohit Fan",
      email: "rohit@example.com",
      password: "Password123!",
    });

    const okRes = await request(app).post("/api/auth/login").send({
      email: "rohit@example.com",
      password: "Password123!",
    });

    expect(okRes.status).toBe(200);
    expect(typeof okRes.body.token).toBe("string");
    expect(okRes.body.user).toMatchObject({
      email: "rohit@example.com",
      role: "FAN",
    });
    expect(okRes.body.user.passwordHash).toBeUndefined();

    const wrongPassRes = await request(app).post("/api/auth/login").send({
      email: "rohit@example.com",
      password: "WrongPassword!",
    });
    expect(wrongPassRes.status).toBe(401);
    expect(wrongPassRes.body.error.code).toBe("INVALID_CREDENTIALS");

    const unknownUserRes = await request(app).post("/api/auth/login").send({
      email: "nobody@example.com",
      password: "Password123!",
    });
    expect(unknownUserRes.status).toBe(401);
    expect(unknownUserRes.body.error.code).toBe("INVALID_CREDENTIALS");
  });

  it("enforces JWT authentication on protected routes", async () => {
    const app = createApp();

    const noTokenRes = await request(app).get("/api/auth/me");
    expect(noTokenRes.status).toBe(401);
    expect(noTokenRes.body.error.code).toBe("UNAUTHORIZED");

    const badTokenRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", "Bearer invalid.jwt.token");
    expect(badTokenRes.status).toBe(401);
    expect(badTokenRes.body.error.code).toBe("INVALID_TOKEN");

    const signupRes = await request(app).post("/api/auth/signup").send({
      name: "Me User",
      email: "me@example.com",
      password: "Password123!",
    });

    const meRes = await request(app)
      .get("/api/auth/me")
      .set("Authorization", `Bearer ${signupRes.body.token}`);
    expect(meRes.status).toBe(200);
    expect(meRes.body.user).toMatchObject({
      email: "me@example.com",
      role: "FAN",
    });
  });

  it("restricts POST /api/matches/:id/simulate to ADMIN role only", async () => {
    const app = createApp();

    const unauthRes = await request(app).post("/api/matches/demo/simulate");
    expect(unauthRes.status).toBe(401);

    const fanSignup = await request(app).post("/api/auth/signup").send({
      name: "Fan User",
      email: "fan@example.com",
      password: "Password123!",
    });

    const fanRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${fanSignup.body.token}`);
    expect(fanRes.status).toBe(403);
    expect(fanRes.body.error.code).toBe("FORBIDDEN");

    const adminPasswordHash = await bcrypt.hash("AdminPass123!", 4);
    const now = new Date();
    usersByEmail.set("admin@example.com", {
      id: "user_admin",
      name: "Match Admin",
      email: "admin@example.com",
      passwordHash: adminPasswordHash,
      role: "ADMIN",
      createdAt: now,
      updatedAt: now,
    });

    const adminLogin = await request(app).post("/api/auth/login").send({
      email: "admin@example.com",
      password: "AdminPass123!",
    });

    const adminRes = await request(app)
      .post("/api/matches/demo/simulate")
      .set("Authorization", `Bearer ${adminLogin.body.token}`);
    expect(adminRes.status).toBe(200);
    expect(adminRes.body).toMatchObject({
      status: "accepted",
      matchId: "demo",
      triggeredBy: "user_admin",
    });
  });
});
