import { GetRabbitMqChannel } from "../../config/RabbitMqConfig";
import { Logger } from "../../log/Logger";
import { MissingValueHandlingQueuePayload } from "../../entity/DataCleaningEntity";
import { ProcessingBusiness } from "../../business/ProcessingBusiness";
import { QueueRegistry } from "../QueueRegistry";
import { Semaphore } from "../../entity/Semaphore";


const MaxParallelProcessing = Math.max(1, Number(process.env.MISSING_VALUE_HANDLING_MAX_PARALLEL) || 5);
const MissingValueHandlingQueue = process.env.RABBITMQ_MISSING_VALUE_HANDLING_QUEUE_NAME || "MISSING_VALUE_HANDLING";


// Limits how many jobs run at the same time
const ProcessingSemaphore = new Semaphore(MaxParallelProcessing);


// Number of jobs running right now
let ActiveJobCount = 0;

// Shows this queue on the Processing page
QueueRegistry.Register({
    DisplayName: "Missing Value Handling",
    QueueName: MissingValueHandlingQueue,
    MaxParallel: MaxParallelProcessing,
    GetProcessingCount: () => ActiveJobCount
});


/* Called on every worker tick. Takes messages from the queue while slots are free
and runs each job in the background. Returns once the queue is empty. */
export async function MissingValueHandlingTick(): Promise<void> {
    const channel = GetRabbitMqChannel();
    await channel.assertQueue(MissingValueHandlingQueue, { durable: true });

    while (true) {
        await ProcessingSemaphore.Acquire();

        const message = await channel.get(MissingValueHandlingQueue, { noAck: false });

        // Stops when the queue is empty
        if (message === false) {
            ProcessingSemaphore.Release();
            break;
        }

        ActiveJobCount += 1;

        // Runs the job without blocking the loop
        void (async () => {
            try {
                const payload = JSON.parse(message.content.toString()) as MissingValueHandlingQueuePayload;

                await ProcessingBusiness.ProcessMissingValueHandling(payload);
                channel.ack(message);
            } catch (error) {
                await Logger.Error("MissingValueHandling: tick error.", error);
                // Drops the message instead of requeueing, so a bad message can't loop forever
                channel.nack(message, false, false);
            } finally {
                ActiveJobCount -= 1;
                ProcessingSemaphore.Release();
            }
        })();
    }
}
