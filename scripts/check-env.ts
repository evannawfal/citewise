import { checkEnv } from "../src/lib/env";

// Runs before every build and prints problems with the environment
// variables to the build log. Warns only: it always exits 0, so a
// missing or malformed variable never blocks a deploy.
try {
  const issues = checkEnv();
  if (issues.length) {
    console.warn(`[check-env] ${issues.length} warning${issues.length === 1 ? "" : "s"}:`);
    for (const i of issues) console.warn(`[check-env]   ${i}`);
  } else {
    console.log("[check-env] ok");
  }
} catch (e) {
  console.warn("[check-env] check failed to run:", (e as Error).message);
}
