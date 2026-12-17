import { execFile } from "node:child_process";
import { lstat, readFile, realpath } from "node:fs/promises";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);
const maxFiles = 1200;
const maxFileBytes = 128 * 1024;
const maxIndexedBytes = 24 * 1024 * 1024;
const extension = /\.(?:[cm]?[jt]sx?|py|rs|go|java|kt|cs|rb|php|vue|svelte|astro|css|scss|html|md|toml|sql|swift)$/i;
const blockedDirectory = /^(?:\..*|node_modules|vendor|dist|build|coverage|secrets?|credentials?)$/i;
const blockedFile = /(?:^\.|secret|credential|token|keystore|password|private.?key|lock\.)/i;
const stopWords = new Set("the and for with from have this that can you fix add into mujhe karo kar karna nahi hain hai wala wale hona mein aur mujhe main jab phir just please".split(" "));

function words(value) {
  return (value.replace(/([a-z\d])([A-Z])/g, "$1 $2").toLowerCase().match(/[a-z][a-z\d]+/g) ?? [])
    .filter((word) => !stopWords.has(word));
}

function permitted(relative) {
  const parts = relative.split("/");
  const name = parts.pop();
  return !parts.some((part) => blockedDirectory.test(part)) && !blockedFile.test(name)
    && (extension.test(name) || name === "Dockerfile");
}

function symbols(source) {
  return [...new Set(Array.from(
    source.matchAll(/^\s*(?:(?:export|default|async|public|private|static|final|pub)\s+)*(?:function|class|interface|type|enum|def|fn|const|func|struct)\s+([A-Za-z_$][\w$]{1,63})\b/gm),
    (match) => match[1],
  ))].filter((name) => !blockedFile.test(name)).slice(0, 80);
}

export function createProjectIndex(root) {
  let entries = new Map();
  let refreshedAt = 0;
  let pending;

  async function refresh() {
    const directory = await realpath(root);
    const { stdout } = await run("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard", "--"], {
      cwd: directory,
      maxBuffer: 8 * 1024 * 1024,
      timeout: 8000,
      windowsHide: true,
    });
    const names = [...new Set(stdout.split("\0").filter((name) => name && permitted(name)))];
    // shortcut: cap the local index for large repositories, add incremental paging when needed
    const next = new Map();
    let bytes = 0;
    for (const name of names.slice(0, maxFiles)) {
      const fullPath = path.resolve(directory, name);
      const relative = path.relative(directory, fullPath);
      if (relative.startsWith("..") || path.isAbsolute(relative)) continue;
      try {
        const stats = await lstat(fullPath);
        if (!stats.isFile() || stats.size > maxFileBytes || bytes + stats.size > maxIndexedBytes) continue;
        const actual = await realpath(fullPath);
        if (path.relative(fullPath, actual) !== "") continue;
        bytes += stats.size;
        const previous = entries.get(name);
        const stamp = `${stats.mtimeMs}:${stats.ctimeMs}:${stats.size}`;
        if (previous?.stamp === stamp) {
          next.set(name, previous);
          continue;
        }
        const source = await readFile(actual, "utf8");
        if (source.includes("\0") || Buffer.byteLength(source) > maxFileBytes) continue;
        const declarations = symbols(source);
        next.set(name, {
          stamp,
          declarations,
          pathWords: new Set(words(name)),
          symbolWords: new Set(declarations.flatMap(words)),
          bodyWords: new Set(words(source)),
        });
      } catch (error) {
        if (!["ENOENT", "ENOTDIR", "EACCES", "EPERM"].includes(error.code)) throw error;
      }
    }
    entries = next;
    refreshedAt = Date.now();
  }

  function warm() {
    if (Date.now() - refreshedAt < 2000) return Promise.resolve();
    pending ??= refresh().finally(() => { pending = undefined; });
    return pending;
  }

  return {
    warm,

    async search(query) {
      const terms = [...new Set(words(query.slice(0, 8000)))];
      if (!terms.length) return [];
      await warm();
      return [...entries]
        .map(([name, entry]) => {
          const score = terms.reduce((sum, term) => sum
            + (entry.pathWords.has(term) ? 8 : 0)
            + (entry.symbolWords.has(term) ? 5 : 0)
            + (entry.bodyWords.has(term) ? 1 : 0), 0);
          const relevantSymbols = entry.declarations.filter((symbol) => words(symbol).some((term) => terms.includes(term)));
          return {
            score,
            path: name,
            snippet: relevantSymbols.length ? `Symbols: ${relevantSymbols.slice(0, 5).join(", ")}` : "",
          };
        })
        .filter(({ score }) => score > 0)
        .sort((a, b) => b.score - a.score || a.path.localeCompare(b.path))
        .slice(0, 5)
        .map(({ path, snippet }) => ({ path, snippet }));
    },
  };
}
