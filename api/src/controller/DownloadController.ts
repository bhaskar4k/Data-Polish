import fs from "fs";
import path from "path";
import { Request, Response } from "express";
import archiver = require("archiver");
import { DownloadBusiness } from "../business/DownloadBusiness";
import { CommonBusiness } from "../business/CommonBusiness";
import { DatasetDownloadPlan } from "../entity/DatasetEntity";
import { SuccessDto } from "../dto/SuccessDto";
import { ErrorDto } from "../dto/ErrorDto";
import { HttpStatusCode } from "../enum/HttpStatusCode";
import { Status } from "../enum/CommonEnum";
import { Logger } from "../log/Logger";



export class DownloadController {
    /* Streams the raw file the user uploaded, in the same type it was uploaded in. */
    static async UnprocessedDataset(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("UnprocessedDataset -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const userId = Number(req.UserData!.id);

            // Checks the user owns this active dataset
            const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, userId, Status.Active);
            if (typeof datasetIdOrError === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, datasetIdOrError, HttpStatusCode.BAD_REQUEST));
                return;
            }

            const plan = await DownloadBusiness.UnprocessedDatasetDownloadPlan(datasetIdOrError);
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
                void Logger.Error("UnprocessedDataset file stream error", streamError, userId);
                if (!res.headersSent) {
                    res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).end();
                } else {
                    res.destroy(streamError as Error);
                }
            });
            stream.pipe(res);
        } catch (error) {
            await Logger.Error("UnprocessedDataset Error", error, req.UserData?.id);

            if (!res.headersSent) {
                res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                    new ErrorDto(null, "An unexpected error occurred while downloading the raw dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
                );
            }
        }
    }


    /* Generates the download file(s) of a processed dataset version in the chosen format.
    Returns true as data on success. */
    static async PrepareDownloadIngestedDataset(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("PrepareDownloadIngestedDataset -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();
            const datasetVersion = Number(req.body?.datasetVersion);
            const downloadedFileType = Number(req.body?.downloadedFileType);

            const result = await DownloadBusiness.PrepareDownloadIngestedDataset(Number(req.UserData!.id), datasetUid, datasetVersion, downloadedFileType);

            if (typeof result === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, result, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Download prepared successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Prepare Download Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(false, "An unexpected error occurred while preparing the download.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Streams a prepared processed download: one CSV/Parquet file, or the whole download folder as a zip for Excel. */
    static async ProcessedDataset(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("ProcessedDataset -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const datasetVersion = Number(req.params.datasetVersion);
            const downloadedFileType = Number(req.params.downloadedFileType);
            const userId = Number(req.UserData!.id);

            const plan = await DownloadBusiness.ResolveDownloadIngestedDataset(userId, datasetUid, datasetVersion, downloadedFileType);

            if (typeof plan === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, plan, HttpStatusCode.BAD_REQUEST));
                return;
            }

            await DownloadController.SendDownloadPlan(res, plan, userId);
        } catch (error) {
            await Logger.Error("ProcessedDataset Error", error, req.UserData?.id);

            if (!res.headersSent) {
                res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                    new ErrorDto(null, "An unexpected error occurred while downloading the dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
                );
            }
        }
    }


    /* Generates an Excel file of a dataset's history and streams it (or a zip when it has several chunks). */
    static async DatasetHistory(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetHistory Download -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const userId = Number(req.UserData!.id);

            const plan = await DownloadBusiness.PrepareDatasetHistoryDownload(userId, datasetUid);

            if (typeof plan === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, plan, HttpStatusCode.BAD_REQUEST));
                return;
            }

            await DownloadController.SendDownloadPlan(res, plan, userId);
        } catch (error) {
            await Logger.Error("DatasetHistory Download Error", error, req.UserData?.id);

            if (!res.headersSent) {
                res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                    new ErrorDto(null, "An unexpected error occurred while downloading the dataset history.", HttpStatusCode.INTERNAL_SERVER_ERROR)
                );
            }
        }
    }


    /* Sends a download plan: streams its single file, or zips its whole folder while streaming. */
    private static async SendDownloadPlan(res: Response, plan: DatasetDownloadPlan, userId: number): Promise<void> {
        // Sets the download name; the UTF-8 form keeps non-ASCII names working
        const asciiFallback = plan.fileName.replace(/[^\x20-\x7e]/g, "_");
        const disposition = `attachment; filename="${asciiFallback}"; filename*=UTF-8''${encodeURIComponent(plan.fileName)}`;
        res.setHeader("Content-Disposition", disposition);

        // Streams a single file
        if (!plan.isArchive) {
            const filePath = plan.filePath!;
            const extension = path.extname(filePath).toLowerCase();
            const contentType = extension === ".csv"
                ? "text/csv"
                : extension === ".xlsx"
                    ? "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                    : "application/octet-stream";
            res.setHeader("Content-Type", contentType);

            const stream = fs.createReadStream(filePath);
            stream.on("error", (streamError) => {
                void Logger.Error("Download file stream error", streamError, userId);
                if (!res.headersSent) {
                    res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).end();
                } else {
                    res.destroy(streamError as Error);
                }
            });
            stream.pipe(res);
            return;
        }

        // Zips everything in the folder while streaming, without saving the zip to disk
        res.setHeader("Content-Type", "application/zip");

        const archive = archiver("zip", { zlib: { level: 6 } });

        archive.on("warning", (warning) => {
            void Logger.Error("Download archive warning", warning, userId);
        });

        archive.on("error", (archiveError) => {
            void Logger.Error("Download archive error", archiveError, userId);
            if (!res.headersSent) {
                res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).end();
            } else {
                res.destroy(archiveError);
            }
        });

        archive.pipe(res);
        archive.directory(plan.folderPath!, false);
        await archive.finalize();
    }
}
