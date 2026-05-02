const http = require("http");
const fs = require("fs");
const path = require("path");
const { execSync } = require("child_process");

const PORT = 3100;

// ---------------------------------------------------------------------------
// Recipe loader — reads recipes/*.edn, clones (or caches) repos locally
// ---------------------------------------------------------------------------

const recipesDir = path.join(__dirname, "recipes");
const cacheDir = path.join(__dirname, ".cache");

function parseRecipe(content) {
  const name = content.match(/:name\s+"([^"]+)"/)?.[1];
  const repo = content.match(/:repo\s+"([^"]+)"/)?.[1];
  const pkgPath = content.match(/:path\s+"([^"]+)"/)?.[1] || ".";
  const branch = content.match(/:branch\s+"([^"]+)"/)?.[1] || "main";
  return { name, repo, path: pkgPath, branch };
}

function loadRecipes() {
  const recipes = [];
  if (!fs.existsSync(recipesDir)) return recipes;

  for (const file of fs.readdirSync(recipesDir)) {
    if (!file.endsWith(".edn")) continue;
    const content = fs.readFileSync(path.join(recipesDir, file), "utf-8");
    recipes.push(parseRecipe(content));
  }
  return recipes;
}

// ---------------------------------------------------------------------------
// Local overrides — local.edn maps package names to local filesystem paths.
// This file is gitignored and only used for local development.
//
// Example local.edn:
//   {"vertico" "../lexpkgs/vertico"
//    "marginalia" "../lexpkgs/marginalia"}
// ---------------------------------------------------------------------------

const localOverridesPath = path.join(__dirname, "local.edn");

function loadLocalOverrides() {
  if (!fs.existsSync(localOverridesPath)) return {};
  const content = fs.readFileSync(localOverridesPath, "utf-8");
  const overrides = {};
  const re = /"([^"]+)"\s+"([^"]+)"/g;
  let match;
  while ((match = re.exec(content)) !== null) {
    overrides[match[1]] = path.resolve(__dirname, match[2]);
  }
  return overrides;
}

const localOverrides = loadLocalOverrides();

function resolvePackageDir(recipe) {
  // Check for local override first
  if (localOverrides[recipe.name]) {
    const localDir = localOverrides[recipe.name];
    if (fs.existsSync(localDir)) {
      return localDir;
    }
    console.warn(`lexpa: local override for ${recipe.name} not found at ${localDir}, falling back to clone`);
  }

  // Clone or update the repo in .cache/
  if (!fs.existsSync(cacheDir)) fs.mkdirSync(cacheDir, { recursive: true });

  const repoDir = path.join(cacheDir, recipe.name);

  if (fs.existsSync(repoDir)) {
    // Pull latest
    try {
      execSync(`git -C "${repoDir}" pull --quiet`, { stdio: "pipe" });
    } catch (_e) {
      // Ignore pull errors for offline dev
    }
  } else {
    console.log(`lexpa: cloning ${recipe.repo} -> .cache/${recipe.name}`);
    execSync(
      `git clone --depth 1 --branch ${recipe.branch} --single-branch --quiet ` +
        `https://github.com/${recipe.repo}.git "${repoDir}"`,
      { stdio: "pipe" }
    );
  }

  return path.resolve(repoDir, recipe.path);
}

// ---------------------------------------------------------------------------
// Build package map from recipes
// ---------------------------------------------------------------------------

const recipes = loadRecipes();
const packageMap = {};

for (const recipe of recipes) {
  try {
    const dir = resolvePackageDir(recipe);
    packageMap[recipe.name] = { ...recipe, source: dir };
    console.log(`lexpa: ${recipe.name} -> ${dir}`);
  } catch (e) {
    console.error(`lexpa: failed to resolve ${recipe.name}: ${e.message}`);
  }
}

console.log(`lexpa: loaded ${Object.keys(packageMap).length} package(s)`);

// ---------------------------------------------------------------------------
// Generate registry.edn from package.edn files
// ---------------------------------------------------------------------------

function generateRegistry() {
  let edn = "{:version 1\n :packages\n {\n";
  for (const [name, pkg] of Object.entries(packageMap)) {
    const pkgEdnPath = path.join(pkg.source, "package.edn");
    if (fs.existsSync(pkgEdnPath)) {
      const content = fs.readFileSync(pkgEdnPath, "utf-8");
      edn += `  "${name}"\n  ${content.trim()}\n`;
    }
  }
  edn += " }}";
  return edn;
}

// ---------------------------------------------------------------------------
// HTTP server
// ---------------------------------------------------------------------------

const server = http.createServer((req, res) => {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader("Access-Control-Allow-Methods", "GET, OPTIONS");
  res.setHeader("Access-Control-Allow-Headers", "Content-Type");

  if (req.method === "OPTIONS") {
    res.writeHead(204);
    res.end();
    return;
  }

  if (req.method !== "GET") {
    res.writeHead(405, { "Content-Type": "text/plain" });
    res.end("Method not allowed");
    return;
  }

  const url = new URL(req.url, `http://localhost:${PORT}`);
  const pathname = url.pathname;

  // GET /registry.edn — generated from all package.edn files
  if (pathname === "/registry.edn") {
    res.writeHead(200, { "Content-Type": "application/edn" });
    res.end(generateRegistry());
    return;
  }

  // GET /<package-name>/<path>
  // e.g., /vertico/package.edn, /vertico/src/lexicon/vertico/core.cljs
  const pkgMatch = pathname.match(/^\/([^/]+)\/(.+)$/);
  if (pkgMatch) {
    const pkgName = pkgMatch[1];
    const filePath = pkgMatch[2];

    const pkg = packageMap[pkgName];
    if (!pkg) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end(`Package not found: ${pkgName}`);
      return;
    }

    const fullPath = path.join(pkg.source, filePath);
    const resolved = path.resolve(fullPath);

    // Security: ensure resolved path is within the package source directory
    if (!resolved.startsWith(pkg.source)) {
      res.writeHead(403, { "Content-Type": "text/plain" });
      res.end("Forbidden");
      return;
    }

    if (!fs.existsSync(resolved)) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end(`File not found: ${filePath}`);
      return;
    }

    const content = fs.readFileSync(resolved, "utf-8");
    const ext = path.extname(resolved);
    const contentType =
      ext === ".edn"
        ? "application/edn"
        : ext === ".cljs"
          ? "text/plain"
          : "application/octet-stream";

    res.writeHead(200, { "Content-Type": contentType });
    res.end(content);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`lexpa: package server running at http://localhost:${PORT}`);
  console.log(`lexpa: serving ${Object.keys(packageMap).length} package(s)`);
});
