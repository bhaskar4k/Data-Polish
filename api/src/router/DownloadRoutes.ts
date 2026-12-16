import { Router } from "express";
import { DownloadController } from "../controller/DownloadController";
import { JwtMiddleWare } from "../middleware/JwtMiddleWare";

const DownloadRouter = Router();

DownloadRouter.use(JwtMiddleWare);

DownloadRouter.get("/UnprocessedDatasetDownload/:datasetUid", DownloadController.UnprocessedDatasetDownload);

export default DownloadRouter;
