import type { CatalogConnector } from "./personalize.ts";

const remote = (id: string, name: string, url: string, color: string): CatalogConnector => ({
  id,
  name,
  transport: "http",
  url,
  command: null,
  color,
  companyClientOnly: false,
});

const companyClient = (id: string, name: string, url: string, color: string): CatalogConnector => ({
  ...remote(id, name, url, color),
  companyClientOnly: true,
});

const local = (id: string, name: string, command: string, color: string): CatalogConnector => ({
  id,
  name,
  transport: "stdio",
  url: null,
  command,
  color,
  companyClientOnly: false,
});

export const connectorCatalog: CatalogConnector[] = [
  remote("github", "GitHub", "https://api.githubcopilot.com/mcp/", "#16191A"),
  remote("linear", "Linear", "https://mcp.linear.app/mcp", "#5E6AD2"),
  remote("notion", "Notion", "https://mcp.notion.com/mcp", "#16191A"),
  remote("slack", "Slack", "https://mcp.slack.com/mcp", "#4A154B"),
  remote("figma", "Figma", "https://mcp.figma.com/mcp", "#A259FF"),
  remote("sentry", "Sentry", "https://mcp.sentry.dev/mcp", "#362D59"),
  remote("vercel", "Vercel", "https://mcp.vercel.com", "#16191A"),
  remote("stripe", "Stripe", "https://mcp.stripe.com", "#635BFF"),
  remote("atlassian", "Atlassian", "https://mcp.atlassian.com/v1/mcp", "#0052CC"),
  remote("asana", "Asana", "https://mcp.asana.com/mcp", "#F06A6A"),
  remote("hubspot", "HubSpot", "https://mcp.hubspot.com/", "#E8703A"),
  remote("canva", "Canva", "https://mcp.canva.com/mcp", "#00C4CC"),
  remote("supabase", "Supabase", "https://mcp.supabase.com/mcp", "#3ECF8E"),
  remote("monday", "monday.com", "https://mcp.monday.com/mcp", "#FF3D57"),
  remote("box", "Box", "https://mcp.box.com", "#0061D5"),
  remote("intercom", "Intercom", "https://mcp.intercom.com/mcp", "#1F8DED"),
  remote("webflow", "Webflow", "https://mcp.webflow.com/mcp", "#4353FF"),
  remote("zapier", "Zapier", "https://mcp.zapier.com/api/mcp/mcp", "#FF4F00"),
  remote("paypal", "PayPal", "https://mcp.paypal.com/mcp", "#003087"),
  remote("huggingface", "Hugging Face", "https://huggingface.co/mcp", "#FF9D00"),
  remote("deepwiki", "DeepWiki", "https://mcp.deepwiki.com/mcp", "#2E6A47"),
  remote("context7", "Context7", "https://mcp.context7.com/mcp", "#2E6A47"),
  remote("cloudflare-docs", "Cloudflare docs", "https://docs.mcp.cloudflare.com/mcp", "#F38020"),
  companyClient("google-drive", "Google Drive", "https://drivemcp.googleapis.com/mcp/v1", "#4285F4"),
  companyClient("gmail", "Gmail", "https://gmailmcp.googleapis.com/mcp/v1", "#EA4335"),
  companyClient("google-calendar", "Google Calendar", "https://calendarmcp.googleapis.com/mcp/v1", "#4285F4"),
  companyClient("google-docs", "Google Docs", "https://docsmcp.googleapis.com/mcp/v1", "#4285F4"),
  companyClient("google-sheets", "Google Sheets", "https://sheetsmcp.googleapis.com/mcp/v1", "#34A853"),
  companyClient("google-slides", "Google Slides", "https://slidesmcp.googleapis.com/mcp/v1", "#FBBC04"),
  local("filesystem", "Filesystem", "npx -y @modelcontextprotocol/server-filesystem ~/Documents", "#5B6361"),
  local(
    "postgres",
    "Postgres",
    "npx -y @modelcontextprotocol/server-postgres postgresql://localhost/postgres",
    "#336791",
  ),
  local("playwright", "Playwright", "npx -y @playwright/mcp@latest", "#2EAD33"),
  local("fetch", "Fetch", "uvx mcp-server-fetch", "#5B6361"),
  local("git", "Git", "uvx mcp-server-git", "#F05032"),
];
