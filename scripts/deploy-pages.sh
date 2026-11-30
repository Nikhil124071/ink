#!/usr/bin/env bash
# Builds the site for GitHub Pages and force-pushes it to the gh-pages branch.
# Usage: VITE_GOOGLE_CLIENT_ID=... npm run deploy
set -euo pipefail
cd "$(dirname "$0")/.."

remote_url=$(git remote get-url origin)
repo=$(basename -s .git "$remote_url")

# The Pages site runs the full platform in the browser on simulated data (see src/demo/browserApi.ts).
BASE_PATH="/$repo/" VITE_DEMO_BACKEND=true VITE_ALLOW_DEV_USERS=true npm run build
cp dist/index.html dist/404.html   # lets deep links like /ink/studio load the app
touch dist/.nojekyll

cd dist
rm -rf .git
git init -q -b gh-pages
git add -A
git -c user.name="${GIT_AUTHOR_NAME:-deploy}" -c user.email="${GIT_AUTHOR_EMAIL:-deploy@localhost}" \
  commit -qm "Deploy $(git -C .. rev-parse --short HEAD)"
git push -f "$remote_url" gh-pages
rm -rf .git
echo "Deployed. Site: https://$(echo "$remote_url" | sed -E 's#.*github.com[:/]([^/]+)/.*#\1#' | tr 'A-Z' 'a-z').github.io/$repo/"
