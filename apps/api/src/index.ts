import cors from "@fastify/cors";
import Fastify from "fastify";
import { apiConfig } from "./config.js";
import { registerHealthRoutes } from "./modules/health/routes.js";
import { registerIntegrationRoutes } from "./modules/integrations/routes.js";
import { registerEvolutionRoutes } from "./modules/evolution/routes.js";
import { registerMemberRoutes } from "./modules/members/routes.js";
import { registerProjectRoutes } from "./modules/projects/routes.js";
import { registerRealtimeRoutes } from "./modules/realtime/routes.js";
import { registerStatsRoutes } from "./modules/stats/routes.js";

async function main() {
  const app = Fastify({
    logger: true
  });

  await app.register(cors, {
    origin: true
  });

  await registerHealthRoutes(app);
  await registerProjectRoutes(app);
  await registerMemberRoutes(app);
  await registerIntegrationRoutes(app);
  await registerStatsRoutes(app);
  await registerRealtimeRoutes(app);
  await registerEvolutionRoutes(app);

  await app.listen({
    port: apiConfig.port,
    host: apiConfig.host
  });
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
