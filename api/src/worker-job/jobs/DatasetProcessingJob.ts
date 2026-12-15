import { GetRabbitMqChannel } from "../../config/RabbitMqConfig";
import { Logger } from "../../log/Logger";
import { QueueRegistry } from "../QueueRegistry";
import { Semaphore } from "../../entity/Semaphore";
import { ProcessingBusiness } from "../../business/ProcessingBusiness";
import { DatasetProcessingPayload } from "../../entity/ProcessingEntity";
import { DatasetProcessingActionType } from "../../enum/DatasetActionType";


const MaxParallelProcessing = Math.max(1, Number(process.env.DATASET_PROCESSING_MAX_PARALLEL) || 5);
const DatasetProcessingQueue = process.env.RABBITMQ_DATASET_PROCESSING_QUEUE_NAME || "DATASET_PROCESSING";


// Limits how many datasets are processed at the same time
const ProcessingSemaphore = new Semaphore(MaxParallelProcessing);

// Number of datasets being processed right now
let ActiveJobCount = 0;

// Shows this queue on the Processing page
QueueRegistry.Register({
    DisplayName: "Dataset Processing",
    QueueName: DatasetProcessingQueue,
    MaxParallel: MaxParallelProcessing,
    GetProcessingCount: () => ActiveJobCount
});


/* Called on every worker tick. Takes messages from the queue while slots are free
and runs each one in the background, based on its actionType. */
export async function DatasetProcessingTick(): Promise<void> {
    const channel = GetRabbitMqChannel();
    await channel.assertQueue(DatasetProcessingQueue, { durable: true });

    while (true) {
        await ProcessingSemaphore.Acquire();

        const message = await channel.get(DatasetProcessingQueue, { noAck: false });

        // Stops when the queue is empty
        if (message === false) {
            ProcessingSemaphore.Release();
            break;
        }

        ActiveJobCount += 1;

        // Processes the dataset without blocking the loop
        void (async () => {
            try {
                const payload = JSON.parse(message.content.toString()) as Partial<DatasetProcessingPayload>;

                // Runs the work for the message's action type
                switch (payload.actionType) {
                    case DatasetProcessingActionType.RAW_TO_INGESTION_PROCESSING:
                        await ProcessingBusiness.ProcessDataset(payload as DatasetProcessingPayload);
                        break;

                    case DatasetProcessingActionType.COLUMN_RENAMING:
                        await ProcessingBusiness.ProcessColumnRenaming(payload as DatasetProcessingPayload);
                        break;

                    case DatasetProcessingActionType.COLUMN_DELETION:
                        await ProcessingBusiness.ProcessColumnDeletion(payload as DatasetProcessingPayload);
                        break;

                    default:
                        await Logger.Error(`DatasetProcessing: unknown action type in payload '${message.content.toString()}'`);
                        break;
                }

                channel.ack(message);
            } catch (error) {
                await Logger.Error("DatasetProcessing: tick error.", error);
                // Drops the message instead of requeueing, so a bad message can't loop forever
                channel.nack(message, false, false);
            } finally {
                ActiveJobCount -= 1;
                ProcessingSemaphore.Release();
            }
        })();
    }
}
