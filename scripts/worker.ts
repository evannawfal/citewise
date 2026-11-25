import { startWorker } from "../src/lib/jobs/worker";

if (!process.env.DATABASE_URL) {
  console.error("A separate worker needs DATABASE_URL (the embedded database can only be opened by one process).");
  process.exit(1);
}
startWorker({ label: "standalone" });
