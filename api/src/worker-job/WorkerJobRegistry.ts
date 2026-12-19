import { Logger } from "../log/Logger";
import { WorkerJobManager } from "./WorkerJobManager";
import { DatasetProcessingTick } from "./jobs/DatasetProcessingJob";
import { MissingValueHandlingTick } from "./jobs/MissingValueHandlingJob";
import { DuplicateHandlingTick } from "./jobs/DuplicateHandlingJob";

/* Registers every background job. Called once from job.server.ts before StartAll.
Register takes (name, intervalMs, task, runImmediately?). */
export function RegisterWorkerJobs(): void {
    console.log("=====================================================");
    console.log(" Started :: Registering Worker Jobs\n");

    WorkerJobManager.Register("Heartbeat", 60_000, async () => {});
    console.log("✅ Heartbeat Job Registered Successfully.");

    WorkerJobManager.Register("DatasetProcessing", 5_000, DatasetProcessingTick, true);
    console.log("✅ DatasetProcessing Job Registered Successfully.");

    WorkerJobManager.Register("MissingValueHandling", 5_000, MissingValueHandlingTick, true);
    console.log("✅ MissingValueHandling Job Registered Successfully.");

    WorkerJobManager.Register("DuplicateHandling", 5_000, DuplicateHandlingTick, true);
    console.log("✅ DuplicateHandling Job Registered Successfully.");

    console.log("\n Finished :: Registering Worker Jobs");
    console.log("=====================================================\n");
}
