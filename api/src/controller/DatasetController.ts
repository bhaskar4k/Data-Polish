import { Request, Response } from "express";
import { DatasetBusiness } from "../business/DatasetBusiness";
import { SuccessDto } from "../dto/SuccessDto";
import { ErrorDto } from "../dto/ErrorDto";
import { HttpStatusCode } from "../enum/HttpStatusCode";
import { Logger } from "../log/Logger";
import { CommonBusiness } from "../business/CommonBusiness";
import { Status } from "../enum/CommonEnum";
import { GenerateDatasetVersionList } from "../util/DatasetUtil";

const DefaultPageSize = 5;
const MaxPageSize = 100;
const MaxSearchLength = 100;


export class DatasetController {
    /* Returns one page of the user's active datasets, with optional search. */
    static async GetAll(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetAllDatasets -> Called", req.UserData?.id);

            // Reads paging and search from the query string
            const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
            const pageSize = Math.min(MaxPageSize, Math.max(1, Math.floor(Number(req.query.pageSize)) || DefaultPageSize));

            const search = String(req.query.search ?? "").trim().slice(0, MaxSearchLength);

            const result = await DatasetBusiness.GetDatasets(Number(req.UserData!.id), page, pageSize, search);

            res.status(HttpStatusCode.OK).json(new SuccessDto(result, "Datasets retrieved successfully.", HttpStatusCode.OK));
        } catch (error) {
            await Logger.Error("GetAll Datasets Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred to get datasets.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Returns all of the user's active datasets without paging. */
    static async GetAllActive(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetAllActiveDatasets -> Called", req.UserData?.id);

            const result = await DatasetBusiness.GetAllActiveDatasets(Number(req.UserData!.id));

            res.status(HttpStatusCode.OK).json(new SuccessDto(result, "Active datasets retrieved successfully.", HttpStatusCode.OK));
        } catch (error) {
            await Logger.Error("GetAllActive Datasets Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred to get active datasets.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Returns one page of the user's deleted datasets, with optional search. */
    static async GetDeleted(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDeletedDatasets -> Called", req.UserData?.id);

            // Reads paging and search from the query string
            const page = Math.max(1, Math.floor(Number(req.query.page)) || 1);
            const pageSize = Math.min(MaxPageSize, Math.max(1, Math.floor(Number(req.query.pageSize)) || DefaultPageSize));

            const search = String(req.query.search ?? "").trim().slice(0, MaxSearchLength);

            const result = await DatasetBusiness.GetDeletedDatasets(Number(req.UserData!.id), page, pageSize, search);

            res.status(HttpStatusCode.OK).json(new SuccessDto(result, "Deleted datasets retrieved successfully.", HttpStatusCode.OK));
        } catch (error) {
            await Logger.Error("GetDeleted Datasets Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred to get deleted datasets.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Restores a dataset from the recycle bin. */
    static async Restore(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetRestore -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();

            const error = await DatasetBusiness.Restore(Number(req.UserData!.id), datasetUid);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Dataset restored successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset Restore Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while restoring the dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Returns the details and columns of one version of a dataset. */
    static async GetDetails(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDatasetDetails -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const datasetVersion = Number(req.params.datasetVersion);

            const result = await DatasetBusiness.GetDetails(Number(req.UserData!.id), datasetUid, datasetVersion);

            if (typeof result === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, result, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(result, "Dataset details retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Get Dataset Details Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching the dataset details.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Returns one dropdown item for each existing version of the dataset. */
    static async GetDatasetVersionDropdownList(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("GetDatasetVersionDropdownList -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();

            // Checks the dataset exists, is active and belongs to the user
            const datasetIdOrError = await CommonBusiness.ResolveDatasetOwnership(datasetUid, Number(req.UserData!.id), Status.Active);
            if (typeof datasetIdOrError === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, datasetIdOrError, HttpStatusCode.BAD_REQUEST));
                return;
            }

            // Builds one dropdown item per existing version (no versions gives an empty list)
            const datasetVersions = await DatasetBusiness.GetAllDatasetVersionList(datasetIdOrError);
            const result = GenerateDatasetVersionList(datasetVersions);

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(result, "Dataset versions retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Get Dataset Version Dropdown List Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching the dataset versions.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Returns the first rows of one processed version of a dataset. */
    static async Preview(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("PreviewDataset -> Called", req.UserData?.id);

            const datasetUid = String(req.params.datasetUid ?? "").trim();
            const datasetVersion = Number(req.params.datasetVersion);

            const result = await DatasetBusiness.Preview(Number(req.UserData!.id), datasetUid, datasetVersion);

            if (typeof result === "string") {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, result, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(result, "Dataset preview retrieved successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Preview Dataset Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while fetching the dataset preview.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Queues a column delete of a dataset version as a new version. */
    static async DeleteColumn(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetDeleteColumn -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();
            const datasetVersion = Number(req.body?.datasetVersion);
            const columnId = Number(req.body?.columnId);

            const error = await DatasetBusiness.DeleteColumn(Number(req.UserData!.id), datasetUid, datasetVersion, columnId);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Column delete has been queued as a new dataset version.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset DeleteColumn Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while deleting the column.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Queues a column rename of a dataset version as a new version. */
    static async UpdateColumnName(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetUpdateColumnName -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();
            const datasetVersion = Number(req.body?.datasetVersion);
            const columnId = Number(req.body?.columnId);
            const newName = String(req.body?.newName ?? "");

            const error = await DatasetBusiness.UpdateColumnName(Number(req.UserData!.id), datasetUid, datasetVersion, columnId, newName);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Column rename has been queued as a new dataset version.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset UpdateColumnName Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while renaming the column.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Renames a dataset. */
    static async UpdateName(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetUpdateName -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();
            const newName = String(req.body?.newName ?? "");

            const error = await DatasetBusiness.UpdateName(Number(req.UserData!.id), datasetUid, newName);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Dataset name has been successfully updated.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset UpdateName Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while renaming the dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Moves a dataset to the recycle bin. */
    static async Delete(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetDelete -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();

            const error = await DatasetBusiness.Delete(Number(req.UserData!.id), datasetUid);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Dataset has been deleted successfully.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset Delete Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while deleting the dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Deletes a dataset version and every version that supersedes it. */
    static async DeleteVersion(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetDeleteVersion -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();
            const datasetVersion = Number(req.body?.datasetVersion);

            const error = await DatasetBusiness.DeleteVersion(Number(req.UserData!.id), datasetUid, datasetVersion);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Dataset version and the versions built from it have been deleted.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset DeleteVersion Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while deleting the dataset version.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }


    /* Queues a dataset for processing. */
    static async Process(req: Request, res: Response): Promise<void> {
        try {
            await Logger.Info("DatasetProcess -> Called", req.UserData?.id);

            const datasetUid = String(req.body?.datasetUid ?? "").trim();

            const error = await DatasetBusiness.Process(Number(req.UserData!.id), datasetUid);

            if (error) {
                res.status(HttpStatusCode.OK).json(new ErrorDto(false, error, HttpStatusCode.BAD_REQUEST));
                return;
            }

            res.status(HttpStatusCode.OK).json(
                new SuccessDto(true, "Dataset has been successfully queued for processing.", HttpStatusCode.OK)
            );
        } catch (error) {
            await Logger.Error("Dataset Process Error", error, req.UserData?.id);

            res.status(HttpStatusCode.INTERNAL_SERVER_ERROR).json(
                new ErrorDto(null, "An unexpected error occurred while queueing the dataset.", HttpStatusCode.INTERNAL_SERVER_ERROR)
            );
        }
    }
}
