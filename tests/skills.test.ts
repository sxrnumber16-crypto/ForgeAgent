import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { buildSystemPrompt } from "../src/agent-core/agent.js";
import { LIMITS } from "../src/shared/limits.js";
import { defaultSkillsDir, listSkills, readSkillBody, scanSkills } from "../src/skills/skills.js";
import { getTool } from "../src/tools/registry.js";
import { runTool } from "../src/tools/types.js";
import { makeContext, makeTempWorkspace } from "./helpers.js";

function mustTool(name: string) {
  const t = getTool(name);
  if (!t) throw new Error(`tool missing: ${name}`);
  return t;
}

async function writeSkill(
  dir: string,
  folder: string,
  name: string,
  description: string,
  body: string,
): Promise<void> {
  const skillDir = join(dir, folder);
  await mkdir(skillDir, { recursive: true });
  await writeFile(
    join(skillDir, "SKILL.md"),
    `---\nname: ${name}\ndescription: ${description}\n---\n\n${body}\n`,
    "utf8",
  );
}

async function makeSkillsDir(): Promise<{ root: string; cleanup: () => Promise<void> }> {
  const ws = await makeTempWorkspace({});
  await writeSkill(ws.root, "alpha-skill", "alpha-skill", "Alpha description", "Alpha body steps.");
  await writeSkill(ws.root, "beta-skill", "beta-skill", "Beta description", "Beta body steps.");
  // Malformed: no description in frontmatter — must be skipped, not crash.
  const badDir = join(ws.root, "broken-skill");
  await mkdir(badDir, { recursive: true });
  await writeFile(join(badDir, "SKILL.md"), "---\nname: broken-skill\n---\n\nNo description.\n");
  return ws;
}

describe("skills module", () => {
  it("lists and parses skills (frontmatter name + description), skipping malformed files", async () => {
    const dir = await makeSkillsDir();
    try {
      const skills = await scanSkills(dir.root);
      expect(skills.map((s) => s.name)).toEqual(["alpha-skill", "beta-skill"]);
      expect(skills[0]?.description).toBe("Alpha description");
      const listed = await listSkills(dir.root);
      expect(listed).toEqual([
        { name: "alpha-skill", description: "Alpha description" },
        { name: "beta-skill", description: "Beta description" },
      ]);
    } finally {
      await dir.cleanup();
    }
  });

  it("readSkillBody resolves only exact listed names — traversal strings find nothing", async () => {
    const dir = await makeSkillsDir();
    try {
      const loaded = await readSkillBody(dir.root, "alpha-skill");
      expect(loaded?.body).toContain("Alpha body steps.");
      // A traversal string is simply not in the scanned set: null, and no
      // file outside the skills directory is ever touched. (Disabled
      // filtering happens one layer up, in the load_skill tool.)
      for (const hostile of ["../alpha-skill", "alpha-skill/../../x", "..", "ALPHA-SKILL", ""]) {
        expect(await readSkillBody(dir.root, hostile), hostile).toBeNull();
      }
    } finally {
      await dir.cleanup();
    }
  });

  it("truncates an oversized skill body with a note", async () => {
    const ws = await makeTempWorkspace({});
    try {
      await writeSkill(
        ws.root,
        "big-skill",
        "big-skill",
        "Big description",
        "x".repeat(LIMITS.maxSkillBodyChars + 5000),
      );
      const loaded = await readSkillBody(ws.root, "big-skill");
      expect(loaded?.truncated).toBe(true);
      expect(loaded?.body.length).toBeLessThanOrEqual(LIMITS.maxSkillBodyChars + 100);
      expect(loaded?.body).toContain("truncated");
    } finally {
      await ws.cleanup();
    }
  });

  it("ships the 10 bundled skills in the repo skills/ directory", async () => {
    const skills = await scanSkills(defaultSkillsDir());
    expect(skills.map((s) => s.name)).toEqual([
      "android-kotlin-compose",
      "code-review-checklist",
      "debugging-methodically",
      "git-workflow-and-commits",
      "performance-optimization",
      "react-and-frontend-craft",
      "responsive-css-layout",
      "rest-api-design",
      "testing-and-qa",
      "web-app-architecture",
    ]);
    for (const s of skills) {
      expect(s.description.length).toBeGreaterThan(10);
    }
  });
});

describe("load_skill tool", () => {
  it("returns the body for an enabled skill and refuses disabled/unknown/traversal names", async () => {
    const skillsDir = await makeSkillsDir();
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const { ctx, store } = await makeContext(ws.root, undefined, {
      skillsDir: skillsDir.root,
      disabledSkills: ["beta-skill"],
    });
    try {
      const okRes = await runTool(mustTool("load_skill"), ctx, { name: "alpha-skill" });
      expect(okRes.ok).toBe(true);
      if (okRes.ok) {
        expect((okRes.data as { name: string }).name).toBe("alpha-skill");
        expect((okRes.data as { body: string }).body).toContain("Alpha body steps.");
      }
      for (const name of ["beta-skill", "nope", "../alpha-skill", "alpha-skill/x"]) {
        const r = await runTool(mustTool("load_skill"), ctx, { name });
        expect(r.ok, name).toBe(false);
        if (!r.ok) expect(r.error.code, name).toBe("NOT_FOUND");
      }
    } finally {
      store.close();
      await ws.cleanup();
      await skillsDir.cleanup();
    }
  });

  it("reports NOT_IMPLEMENTED when no skills are wired into the context", async () => {
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const { ctx, store } = await makeContext(ws.root);
    try {
      const r = await runTool(mustTool("load_skill"), ctx, { name: "alpha-skill" });
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.error.code).toBe("NOT_IMPLEMENTED");
    } finally {
      store.close();
      await ws.cleanup();
    }
  });

  it("the system prompt manifest lists ENABLED skills only", async () => {
    const skillsDir = await makeSkillsDir();
    const ws = await makeTempWorkspace({ "a.txt": "x" });
    const enabled = await makeContext(ws.root, undefined, { skillsDir: skillsDir.root });
    const filtered = await makeContext(ws.root, undefined, {
      skillsDir: skillsDir.root,
      disabledSkills: ["beta-skill"],
    });
    try {
      const promptAll = await buildSystemPrompt(enabled.ctx);
      expect(promptAll).toContain("Available skills");
      expect(promptAll).toContain("alpha-skill");
      expect(promptAll).toContain("beta-skill");
      const promptFiltered = await buildSystemPrompt(filtered.ctx);
      expect(promptFiltered).toContain("alpha-skill");
      expect(promptFiltered).not.toContain("beta-skill");
    } finally {
      enabled.store.close();
      filtered.store.close();
      await ws.cleanup();
      await skillsDir.cleanup();
    }
  });
});
