import { createHmac, timingSafeEqual } from "node:crypto";
import { enqueueCollectorTrigger } from "@git-insight/db";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { apiConfig } from "../../config.js";

const gitlabPayloadSchema = z.object({
  ref: z.string().optional(),
  project: z
    .object({
      path_with_namespace: z.string().optional(),
      git_http_url: z.string().optional(),
      git_ssh_url: z.string().optional(),
      name: z.string().optional()
    })
    .optional(),
  repository: z
    .object({
      git_http_url: z.string().optional(),
      git_ssh_url: z.string().optional(),
      name: z.string().optional()
    })
    .optional(),
  commits: z.array(z.unknown()).optional()
});

const giteaPayloadSchema = z.object({
  ref: z.string().optional(),
  repository: z
    .object({
      full_name: z.string().optional(),
      clone_url: z.string().optional(),
      ssh_url: z.string().optional(),
      name: z.string().optional()
    })
    .optional(),
  commits: z.array(z.unknown()).optional()
});

function normalizeProjectKey(input: string): string {
  return input
    .trim()
    .replace(/^https?:\/\//i, "")
    .replace(/^ssh:\/\//i, "")
    .replace(/^git@/i, "")
    .replace(/\.git$/i, "")
    .replace(/[/:\\\s]+/g, "_")
    .toLowerCase();
}

function extractBranch(ref: string | undefined): string | null {
  if (!ref) {
    return null;
  }
  if (ref.startsWith("refs/heads/")) {
    return ref.slice("refs/heads/".length);
  }
  return ref;
}

function safeTokenEquals(actual: string | undefined, expected: string): boolean {
  if (!expected) {
    return true;
  }
  const actualBuffer = Buffer.from(actual ?? "", "utf8");
  const expectedBuffer = Buffer.from(expected, "utf8");
  if (actualBuffer.length !== expectedBuffer.length) {
    return false;
  }
  return timingSafeEqual(actualBuffer, expectedBuffer);
}

function isPushEvent(eventName: string | null): boolean {
  if (!eventName) {
    return true;
  }
  return eventName.toLowerCase().includes("push");
}

function parseHeaderValue(value: unknown): string | null {
  return typeof value === "string" ? value : null;
}

function verifyOptionalSignature(input: {
  signatureHeader: string | null;
  body: unknown;
  secret: string;
}): boolean {
  if (!input.signatureHeader || !input.secret) {
    return true;
  }
  try {
    const digest = createHmac("sha256", input.secret)
      .update(JSON.stringify(input.body ?? {}), "utf8")
      .digest("hex");
    return safeTokenEquals(input.signatureHeader.toLowerCase(), digest.toLowerCase());
  } catch {
    return false;
  }
}

export async function registerIntegrationRoutes(app: FastifyInstance) {
  app.post("/integrations/webhook/gitlab", async (request, reply) => {
    const token = parseHeaderValue(request.headers["x-gitlab-token"]);
    if (!safeTokenEquals(token ?? undefined, apiConfig.webhook.gitlabSecret)) {
      reply.status(403);
      return { error: "Invalid gitlab webhook token" };
    }

    const eventName = parseHeaderValue(request.headers["x-gitlab-event"]);
    if (!isPushEvent(eventName)) {
      return { ok: true, ignored: true, reason: "non-push event" };
    }

    const parsed = gitlabPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid payload",
        details: parsed.error.flatten()
      };
    }

    const payload = parsed.data;
    const repoUrl =
      payload.project?.git_http_url ??
      payload.project?.git_ssh_url ??
      payload.repository?.git_http_url ??
      payload.repository?.git_ssh_url;

    if (!repoUrl) {
      reply.status(400);
      return { error: "Missing repository url in payload" };
    }

    const projectKey = normalizeProjectKey(payload.project?.path_with_namespace ?? repoUrl);

    const trigger = await enqueueCollectorTrigger({
      provider: "gitlab",
      projectKey,
      repoUrl,
      branch: extractBranch(payload.ref),
      eventName,
      payload
    });

    return {
      ok: true,
      triggerId: trigger.id,
      projectKey,
      repoUrl,
      branch: trigger.branch,
      commitCount: payload.commits?.length ?? 0
    };
  });

  app.post("/integrations/webhook/gitea", async (request, reply) => {
    const tokenHeader = parseHeaderValue(request.headers["x-gitea-token"]);
    const giteaSignature = parseHeaderValue(request.headers["x-gitea-signature"]);
    const secret = apiConfig.webhook.giteaSecret;
    const tokenValid = safeTokenEquals(tokenHeader ?? undefined, secret);
    const signatureValid = verifyOptionalSignature({
      signatureHeader: giteaSignature,
      body: request.body,
      secret
    });
    if (secret && !tokenValid && !signatureValid) {
      reply.status(403);
      return { error: "Invalid gitea webhook auth" };
    }

    const eventName = parseHeaderValue(request.headers["x-gitea-event"]);
    if (!isPushEvent(eventName)) {
      return { ok: true, ignored: true, reason: "non-push event" };
    }

    const parsed = giteaPayloadSchema.safeParse(request.body);
    if (!parsed.success) {
      reply.status(400);
      return {
        error: "Invalid payload",
        details: parsed.error.flatten()
      };
    }

    const payload = parsed.data;
    const repoUrl = payload.repository?.clone_url ?? payload.repository?.ssh_url;
    if (!repoUrl) {
      reply.status(400);
      return { error: "Missing repository url in payload" };
    }

    const projectKey = normalizeProjectKey(payload.repository?.full_name ?? repoUrl);

    const trigger = await enqueueCollectorTrigger({
      provider: "gitea",
      projectKey,
      repoUrl,
      branch: extractBranch(payload.ref),
      eventName,
      payload
    });

    return {
      ok: true,
      triggerId: trigger.id,
      projectKey,
      repoUrl,
      branch: trigger.branch,
      commitCount: payload.commits?.length ?? 0
    };
  });
}
