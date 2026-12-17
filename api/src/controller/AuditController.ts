import { Request, Response } from "express";
import { AuditBusiness } from "../business/AuditBusiness";
import { SuccessDto } from "../dto/SuccessDto";
import { ErrorDto } from "../dto/ErrorDto";
import { HttpStatusCode } from "../enum/HttpStatusCode";
import { Logger } from "../log/Logger";


export class AuditController {
    /* Returns the history of the dataset given by datasetUid. */
    static async GetDatasetHistory(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDatasetHistory -> Called", req.UserData?.id);

            const datasetUid = String(req.params?.datasetUid ?? "").trim();

            const result = await AuditBusiness.GetDatasetHistory(Number(req.UserData!.id), datasetUid);

            if (typeof result === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(null, result, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(result, "Dataset history retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("GetDatasetHistory Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching dataset history.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }
}
