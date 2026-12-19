import { GetRabbitMqChannel } from "../../config/RabbitMqConfig";
import { Logger } from "../../log/Logger";
import { DuplicateHandlingQueuePayload } from "../../entity/DataCleaningEntity";
import { ProcessingBusiness } from "../../business/ProcessingBusiness";
import { QueueRegistry } from "../QueueRegistry";
import { Semaphore } from "../../entity/Semaphore";


const MaxParallelProcessing = Math.max(1, Number(process.env.DUPLICATE_HANDLING_MAX_PARALLEL) || 5);
const DuplicateHandlingQueue = process.env.RABBITMQ_DUPLICATE_HANDLING_QUEUE_NAME || "DUPLICATE_HANDLING";


// Limits how many jobs run at the same time
const ProcessingSemaphore = new Semaphore(MaxParallelProcessing);


// Number of jobs running right now
let ActiveJobCount = 0;

// Shows this queue on the Processing page
QueueRegistry.Register({
    DisplayName: "Duplicate Handling",
    QueueName: DuplicateHandlingQueue,
    MaxParallel: MaxParallelProcessing,
    GetProcessingCount: () => ActiveJobCount
});


/* Called on every worker tick. Takes messages from the queue while slots are free
and runs each job in the background. Returns once the queue is empty. */
export async function DuplicateHandlingTick(): Promise<void> {
    const channel = GetRabbitMqChannel();
    await channel.assertQueue(DuplicateHandlingQueue, { durable: true });

    while (true) {
        await ProcessingSemaphore.Acquire();

        const message = await channel.get(DuplicateHandlingQueue, { noAck: false });

        // Stops when the queue is empty
        if (message === false) {
            ProcessingSemaphore.Release();
            break;
        }

        ActiveJobCount += 1;

        // Runs the job without blocking the loop
        void (async () => {
            try {
                const payload = JSON.parse(message.content.toString()) as DuplicateHandlingQueuePayload;

                await ProcessingBusiness.ProcessDuplicateHandling(payload);
                channel.ack(message);
            } catch (error) {
                await Logger.Error("DuplicateHandling: tick error.", error);
                // Drops the message instead of requeueing, so a bad message can't loop forever
                channel.nack(message, false, false);
            } finally {
                ActiveJobCount -= 1;
                ProcessingSemaphore.Release();
            }
        })();
    }
}
