import { execFileSync } from "node:child_process";
import { mkdtemp, mkdir, rm, symlink, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setTimeout } from "node:timers/promises";
import { createProjectIndex } from "../src/context.mjs";

test("ranks project files, omits private content, and refreshes changed files", async (t) => {
  const folder = await mkdtemp(path.join(os.tmpdir(), "sayline-context-"));
  t.after(() => rm(folder, { recursive: true, force: true }));
  const repo = path.join(folder, "project");
  await mkdir(repo);
  execFileSync("git", ["init", "--quiet"], { cwd: repo, windowsHide: true });
  await writeFile(path.join(repo, ".gitignore"), "ignored.ts\n");
  await writeFile(path.join(repo, "SearchBox.tsx"), "export function searchProducts() {}\nconst value = 'example data';");
  await writeFile(path.join(repo, "Orders.ts"), "export function orderHistory() {}\n// Search link");
  await writeFile(path.join(repo, "ignored.ts"), "export function searchProducts() {}");
  await writeFile(path.join(repo, ".env"), "searchProducts=should-not-be-indexed");
  await writeFile(path.join(repo, "credentials.ts"), "export function searchProducts() {}");
  const outside = path.join(folder, "Elsewhere.ts");
  await writeFile(outside, "export function searchProducts() {}");
  try {
    await symlink(outside, path.join(repo, "SearchLeak.ts"), "file");
  } catch (error) {
    if (!["EPERM", "EACCES", "ENOTSUP"].includes(error.code)) throw error;
  }
  const index = createProjectIndex(repo);
  const [first, concurrent] = await Promise.all([index.search("search products kabhi stale"), index.search("search products kabhi stale")]);
  assert.deepEqual(first, concurrent);
  assert.deepEqual(first, [
    { path: "SearchBox.tsx", snippet: "Symbols: searchProducts" },
    { path: "Orders.ts", snippet: "" },
  ]);
  assert.deepEqual(await index.search("unknownnonsense"), []);
  await writeFile(path.join(repo, "SearchBox.tsx"), "export function lookupProducts() {}");
  await setTimeout(2050);
  assert.deepEqual(await index.search("lookup"), [
    { path: "SearchBox.tsx", snippet: "Symbols: lookupProducts" },
  ]);
});
