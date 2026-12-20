import { runtimeEnv } from "./runtime-env";

export function homeRuntimeValue(name: string) {
  return runtimeEnv[name] || process.env[name] || "";
}

const stagingMarkers = [
  "SUPABASE_URL_R2MIGRATION",
  "SUPABASE_PUBLISHABLE_KEY_R2MIGRATION",
  "SUPABASE_SECRET_KEY_R2MIGRATION",
  "R2_ACCOUNT_ID_R2MIGRATION",
  "R2_ACCESS_KEY_ID_R2MIGRATION",
  "R2_SECRET_ACCESS_KEY_R2MIGRATION",
  "R2_BUCKET_R2MIGRATION",
  "R2_PUBLIC_ORIGIN_R2MIGRATION",
  "R2_DRAFT_BUCKET_R2MIGRATION",
  "R2_DELETION_BUCKET_R2MIGRATION",
];

export function explicitHomeDeployment() {
  // Next embeds this non-sensitive deployment label at build time because
  // Netlify's BRANCH and CONTEXT are build metadata, not function variables.
  const deployment = process.env.GARY_HOME_DEPLOYMENT;
  if (deployment === "staging" || deployment === "production") return deployment;
  const branch = homeRuntimeValue("BRANCH").toLowerCase();
  if (branch === "r2migration") return "staging";
  if (branch === "main" || homeRuntimeValue("CONTEXT") === "production") return "production";
  return null;
}

export function usesStagingBackend() {
  const deployment = explicitHomeDeployment();
  if (deployment) return deployment === "staging";
  // Branch-specific settings can exist as empty placeholders in other deploys.
  // A nonempty staging marker still selects staging even if its keys are incomplete.
  return stagingMarkers.some(name => Boolean(homeRuntimeValue(name).trim()));
}
