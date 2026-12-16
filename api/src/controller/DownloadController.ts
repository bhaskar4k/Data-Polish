import fs from "fs";
import { Request, Response } from "express";
import { DownloadBusiness } from "../business/DownloadBusiness";
import { CommonBusiness } from "../business/CommonBusiness";
import { ErrorDto } from "../dto/ErrorDto";
import { HttpStatusCode } from "../enum/HttpStatusCode";
import { Status } from "../enum/CommonEnum";
import { Logger } from "../log/Logger";



export class DownloadController {
    /* Streams the raw file the user uploaded, in the same type it was uploaded in. */
    static async UnprocessedDatasetDownload(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("UnprocessedDatasetDownload -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const userId = Number(req.UserData!.id);

            // Checks the user owns this active dataset
            const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, userId, Status.Active);
            if (typeof datasetIdOrError === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, datasetIdOrError, HttpStatusCode.BAD_REQUEST));
                return;
            }

            const plan = await DownloadBusiness.UnprocessedDatasetDownload(datasetIdOrError);
            if (typeof plan === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, plan, HttpStatusCode.BAD_REQUEST));
                return;
            }

            // Sets the download name; the UTF-8 form keeps non-ASCII names working
            const asciiFallback = plan.suggestedDownloadName.replace(/[^\x20-\x7e]/g, "_");
            const disposition = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(plan.suggestedDownloadName)}`;
            res.setHeader("Content-Disposition", disposition);
            res.setHeader("Content-Type", "application/octet-stream");

            // Streams the raw file to the response
            const stream = fs.createReadStream(plan.filePath);
            stream.on("error", (streamError) => {
                void Logger.Error("UnprocessedDatasetDownload file stream error", streamError, userId);
                if (!res.headersSent) {
                    res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).end();
                } else {
                    res.destroy(streamError as Error);
                }
            });
            stream.pipe(res);
        } catch (error) {
            await Logger.Error("UnprocessedDatasetDownload Error", error, req.UserData?.id);

            if (!res.headersSent) {
                res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                    new ErrorDto(null, "An unexpected error occurred while downloading the raw dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
                );
            }
        }
    }
}
