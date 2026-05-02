const http = require("http");
const fs = require("fs");
const path = require("path");

const PORT = 3100;

// Load registry
const registryPath = path.join(__dirname, "registry.edn");
const registryContent = fs.readFileSync(registryPath, "utf-8");

// Simple EDN parser -- extract package entries
function parseRegistry(content) {
  const packages = [];
  const re = /\{:name\s+"([^"]+)"\s+:version\s+"([^"]+)"\s+:description\s+"([^"]+)"\s+:source\s+"([^"]+)"\}/g;
  let match;
  while ((match = re.exec(content)) !== null) {
    packages.push({
      name: match[1],
      version: match[2],
      description: match[3],
      source: path.resolve(__dirname, match[4]),
    });
  }
  return packages;
}

const packages = parseRegistry(registryContent);
const packageMap = {};
for (const pkg of packages) {
  packageMap[pkg.name] = pkg;
}

console.log(`lexpa: loaded ${packages.length} package(s): ${packages.map((p) => p.name).join(", ")}`);

const server = http.createServer((req, res) => {
  // CORS headers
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

  // GET /registry.edn
  if (pathname === "/registry.edn") {
    res.writeHead(200, { "Content-Type": "application/edn" });
    res.end(registryContent);
    return;
  }

  // GET /packages/<name>/package.edn
  // GET /packages/<name>/src/<path>
  const pkgMatch = pathname.match(/^\/packages\/([^/]+)\/(.+)$/);
  if (pkgMatch) {
    const pkgName = pkgMatch[1];
    const filePath = pkgMatch[2];

    // Find package by name or by short name (e.g., "vertico" matches "lexicon-vertico")
    const pkg = packageMap[pkgName] || packageMap[`lexicon-${pkgName}`];
    if (!pkg) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end(`Package not found: ${pkgName}`);
      return;
    }

    const fullPath = path.join(pkg.source, filePath);

    // Security: ensure resolved path is within the package source directory
    const resolved = path.resolve(fullPath);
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
      ext === ".edn" ? "application/edn" :
      ext === ".cljs" ? "text/plain" :
      "application/octet-stream";

    res.writeHead(200, { "Content-Type": contentType });
    res.end(content);
    return;
  }

  res.writeHead(404, { "Content-Type": "text/plain" });
  res.end("Not found");
});

server.listen(PORT, () => {
  console.log(`lexpa: package server running at http://localhost:${PORT}`);
  console.log(`lexpa: serving ${packages.length} package(s)`);
});
