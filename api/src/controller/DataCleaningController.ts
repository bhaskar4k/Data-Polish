import { Request, Response } from "express";
import { DataCleaningBusiness } from "../business/DataCleaningBusiness";
import { SuccessDto } from "../dto/SuccessDto";
import { ErrorDto } from "../dto/ErrorDto";
import { HttpStatusCode } from "../enum/HttpStatusCode";
import { Logger } from "../log/Logger";
import { DuplicateSummaryRequest, HandleDuplicatesRequest, HandleMissingValueRequest } from "../entity/DataCleaningEntity";

export class DataCleaningController {
    /* Returns the available missing-value replacement strategies. */
    static async GetMissingValueReplacementStrategies(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetMissingValueReplacementStrategies -> Called", req.UserData?.id);

            const strategies = await DataCleaningBusiness.DoGetMissingValueReplacementStrategies();

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(strategies, "Missing value replacement strategies retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("GetMissingValueReplacementStrategies Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching replacement strategies.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }

    /* Returns the available duplicate-handling strategies. */
    static async GetDuplicateHandlingStrategies(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDuplicateHandlingStrategies -> Called", req.UserData?.id);

            const strategies = await DataCleaningBusiness.DoGetDuplicateHandlingStrategies();

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(strategies, "Duplicate handling strategies retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("GetDuplicateHandlingStrategies Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching duplicate handling strategies.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }

    /* Returns the keep orders of the "Keep by column" duplicate strategy (keep the highest or the lowest value). */
    static async GetDuplicateKeepOrders(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDuplicateKeepOrders -> Called", req.UserData?.id);

            const keepOrders = await DataCleaningBusiness.DoGetDuplicateKeepOrders();

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(keepOrders, "Duplicate keep orders retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("GetDuplicateKeepOrders Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching duplicate keep orders.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }

    /* Queues a missing-value handling job for a dataset column. */
    static async HandleMissingValue(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("HandleMissingValue -> Called", req.UserData?.id);

            const payload: HandleMissingValueRequest = {
                datasetUid: String(req.body?.datasetUid ?? "").trim(),
                datasetVersion: Number(req.body?.datasetVersion),
                columnId: Number(req.body?.columnId),
                strategyEnum: String(req.body?.strategyEnum ?? "").trim(),
                constantValue: req.body?.constantValue ?? null
            };

            const error = await DataCleaningBusiness.DoHandleMissingValue(Number(req.UserData!.id), payload);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Missing-value handling process has been successfully queued.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("HandleMissingValue Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while queuing missing-value handling process.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }

    /* Queues a duplicate handling job for a dataset version; the result becomes the next version. */
    static async HandleDuplicates(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("HandleDuplicates -> Called", req.UserData?.id);

            const orderByColumnId = req.body?.orderByColumnId;

            const payload: HandleDuplicatesRequest = {
                datasetUid: String(req.body?.datasetUid ?? "").trim(),
                datasetVersion: Number(req.body?.datasetVersion),
                strategyEnum: String(req.body?.strategyEnum ?? "").trim(),
                keyColumnIds: Array.isArray(req.body?.keyColumnIds) ? req.body.keyColumnIds.map(Number) : [],
                orderByColumnId: orderByColumnId === null || orderByColumnId === undefined ? null : Number(orderByColumnId),
                keepOrderEnum: req.body?.keepOrderEnum ? String(req.body.keepOrderEnum).trim() : null,
                ignoreCase: req.body?.ignoreCase === true,
                trimSpaces: req.body?.trimSpaces === true
            };

            const error = await DataCleaningBusiness.DoHandleDuplicates(Number(req.UserData!.id), payload);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Duplicate handling process has been successfully queued.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("HandleDuplicates Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while queuing duplicate handling process.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }

    /* Returns how many duplicate rows a dataset version has, on the chosen key columns or on every column. */
    static async GetDuplicateSummary(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDuplicateSummary -> Called", req.UserData?.id);

            const payload: DuplicateSummaryRequest = {
                datasetUid: String(req.body?.datasetUid ?? "").trim(),
                datasetVersion: Number(req.body?.datasetVersion),
                keyColumnIds: Array.isArray(req.body?.keyColumnIds) ? req.body.keyColumnIds.map(Number) : [],
                ignoreCase: req.body?.ignoreCase === true,
                trimSpaces: req.body?.trimSpaces === true
            };

            const result = await DataCleaningBusiness.GetDuplicateSummary(Number(req.UserData!.id), payload);

            if (typeof result === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(null, result, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(result, "Duplicate summary retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("GetDuplicateSummary Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while counting duplicates.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }
}
