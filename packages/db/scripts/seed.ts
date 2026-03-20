import { pool, upsertCommitEvent, upsertProject } from "../src/index.js";

const members = [
  { name: "Alice", email: "alice@example.com" },
  { name: "Bob", email: "bob@example.com" },
  { name: "Carol", email: "carol@example.com" }
];

function randomInt(min: number, max: number) {
  return Math.floor(Math.random() * (max - min + 1)) + min;
}

function daysAgo(dayOffset: number): Date {
  const date = new Date();
  date.setUTCHours(9, 0, 0, 0);
  date.setUTCDate(date.getUTCDate() - dayOffset);
  return date;
}

async function run() {
  const countResult = await pool.query<{ total: string }>("SELECT COUNT(*)::text AS total FROM commit_events");
  const existing = Number(countResult.rows[0]?.total ?? 0);

  if (existing > 0) {
    console.log("Seed skipped: commit_events already has data.");
    return;
  }

  const projectApi = await upsertProject({
    key: "git-insight-api",
    name: "git-insight-api",
    repoUrl: "https://git.local.xxx.net/team/git-insight-api.git"
  });
  const projectWeb = await upsertProject({
    key: "git-insight-web",
    name: "git-insight-web",
    repoUrl: "https://git.local.xxx.net/team/git-insight-web.git"
  });

  const projects = [projectApi, projectWeb];

  for (let day = 0; day < 14; day += 1) {
    for (const member of members) {
      const commitCount = randomInt(0, 3);
      for (let i = 0; i < commitCount; i += 1) {
        const project = projects[randomInt(0, projects.length - 1)];
        const timestamp = daysAgo(day);
        timestamp.setUTCMinutes(randomInt(0, 59));
        timestamp.setUTCSeconds(randomInt(0, 59));

        const additions = randomInt(5, 200);
        const deletions = randomInt(0, 120);
        const files = randomInt(1, 15);
        const sha = `${project.key}-${member.email}-${day}-${i}`;

        await upsertCommitEvent({
          projectId: project.id,
          sha,
          authorName: member.name,
          authorEmail: member.email,
          authoredAt: timestamp,
          message: `seed commit ${day}-${i}`,
          filesChanged: files,
          additions,
          deletions,
          isMerge: false
        });
      }
    }
  }

  console.log("Seed complete.");
}

run()
  .catch((error) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    await pool.end();
  });
