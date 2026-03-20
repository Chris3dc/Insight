import { existsSync } from "node:fs";
import path from "node:path";
import { config as loadEnv } from "dotenv";

function findEnvFile(startDir: string): string | null {
  let current = startDir;
  while (true) {
    const candidate = path.join(current, ".env");
    if (existsSync(candidate)) {
      return candidate;
    }

    const parent = path.dirname(current);
    if (parent === current) {
      return null;
    }
    current = parent;
  }
}

const envFile = findEnvFile(process.cwd());
if (envFile) {
  loadEnv({ path: envFile });
} else {
  loadEnv();
}

export const apiConfig = {
  port: Number(process.env.API_PORT ?? 4000),
  host: "0.0.0.0",
  webhook: {
    gitlabSecret: process.env.GITLAB_WEBHOOK_SECRET ?? "",
    giteaSecret: process.env.GITEA_WEBHOOK_SECRET ?? ""
  }
};
