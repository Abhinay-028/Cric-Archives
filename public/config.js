/**
 * Single frontend configuration file.
 *
 * After deploying your Cloudflare Worker (`cd worker && npx wrangler deploy`),
 * paste its URL below (no trailing slash), e.g.:
 *   API_BASE_URL: "https://cricket-portfolio-api.<your-subdomain>.workers.dev"
 *
 * While API_BASE_URL is empty, index.html runs in clearly labeled Preview Mode
 * using public/data/demo_matches.json so you can test every filter, chart,
 * and print layout right away.
 */
window.PORTFOLIO_CONFIG = {
  API_BASE_URL: "https://cricket-portfolio-api.abhinaypuranam28.workers.dev",
  ENABLE_PREVIEW_FALLBACK: true,
  REPO_URL: "https://github.com/Abhinay-028/CricArchives",
};
