import http from "node:http";
import { createApp } from "./app.js";
import { env } from "./config/env.js";
import { prisma } from "./lib/prisma.js";
import { redisPubSubBus } from "./lib/redis-pubsub.js";
import { liveMatchSimulator } from "./services/match-simulator.service.js";
import { createWebSocketServer } from "./ws/ws-server.js";

const app = createApp();
const server = http.createServer(app);
const wss = createWebSocketServer(server);

async function bootstrap(): Promise<void> {
  if (env.REDIS_URL) {
    const connected = await redisPubSubBus.connect(env.REDIS_URL);
    console.log(
      connected
        ? `Redis Pub/Sub connected (instance ${env.INSTANCE_ID})`
        : "Redis Pub/Sub unavailable; running with local delivery",
    );
  }

  server.listen(env.PORT, () => {
    console.log(`Krikbuzz API listening on http://localhost:${env.PORT}`);
    console.log(`Krikbuzz WS ready at ws://localhost:${env.PORT}/ws?matchId=demo&since=0`);

    if (env.ENABLE_DEMO_SIMULATOR) {
      void liveMatchSimulator.startDemoLoop(3000).catch((err) => {
        console.error("Failed to start demo match simulator:", err);
      });
    }
  });
}

void bootstrap();

async function shutdown(signal: string): Promise<void> {
  console.log(`Received ${signal}. Shutting down gracefully...`);
  liveMatchSimulator.stop();
  wss.close();
  server.close(async () => {
    await redisPubSubBus.disconnect();
    await prisma.$disconnect();
    process.exit(0);
  });
}

process.on("SIGINT", () => {
  void shutdown("SIGINT");
});

process.on("SIGTERM", () => {
  void shutdown("SIGTERM");
});
