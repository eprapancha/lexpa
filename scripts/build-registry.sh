#!/usr/bin/env bash
# build-registry.sh — Build the package registry for GitHub Pages deployment.
#
# For each recipe in recipes/, clones the source repo (shallow),
# copies the package directory into _site/, and generates a
# registry.edn index from all package.edn files.
#
# Usage: ./scripts/build-registry.sh
#
# Output: _site/ directory ready for GitHub Pages deployment

set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT_DIR="$(dirname "$SCRIPT_DIR")"
SITE_DIR="$ROOT_DIR/_site"
RECIPES_DIR="$ROOT_DIR/recipes"
TMP_DIR="$(mktemp -d)"

trap 'rm -rf "$TMP_DIR"' EXIT

echo "=== lexpa: building package registry ==="

# Clean output
rm -rf "$SITE_DIR"
mkdir -p "$SITE_DIR"

# Process each recipe
pkg_count=0
for recipe in "$RECIPES_DIR"/*.edn; do
  [ -f "$recipe" ] || continue

  pkg_name="$(basename "$recipe" .edn)"

  # Parse recipe fields (simple grep — recipes are small, flat EDN)
  repo="$(grep -oP ':repo\s+"\K[^"]+' "$recipe")"
  pkg_path="$(grep -oP ':path\s+"\K[^"]+' "$recipe")"
  branch="$(grep -oP ':branch\s+"\K[^"]+' "$recipe" 2>/dev/null || echo "main")"

  echo "--- $pkg_name: cloning $repo (branch: $branch, path: $pkg_path)"

  # Shallow clone into temp dir
  clone_dir="$TMP_DIR/$pkg_name"
  git clone --depth 1 --branch "$branch" --single-branch --quiet \
    "https://github.com/$repo.git" "$clone_dir"

  # Copy package directory to site
  src="$clone_dir/$pkg_path"
  if [ ! -f "$src/package.edn" ]; then
    echo "ERROR: $src/package.edn not found — skipping $pkg_name"
    continue
  fi

  cp -r "$src" "$SITE_DIR/$pkg_name"
  rm -rf "$SITE_DIR/$pkg_name/.git"

  pkg_count=$((pkg_count + 1))
  echo "    -> copied to _site/$pkg_name"
done

# Generate registry.edn index from all package.edn files
echo "--- generating registry.edn"

{
  echo "{:version 1"
  echo " :packages"
  echo " {"

  first=true
  for pkg_dir in "$SITE_DIR"/*/; do
    [ -f "$pkg_dir/package.edn" ] || continue
    pkg_name="$(basename "$pkg_dir")"

    if [ "$first" = true ]; then
      first=false
    else
      echo ""
    fi

    echo "  \"$pkg_name\""
    # Indent the package.edn content
    sed 's/^/  /' "$pkg_dir/package.edn"
  done

  echo " }}"
} > "$SITE_DIR/registry.edn"

echo "=== lexpa: built registry with $pkg_count package(s) ==="
echo "=== output: $SITE_DIR ==="
