import { Router } from "express";
import { DownloadController } from "../controller/DownloadController";
import { JwtMiddleWare } from "../middleware/JwtMiddleWare";

const DownloadRouter = Router();

DownloadRouter.use(JwtMiddleWare);

DownloadRouter.get("/UnprocessedDataset/:datasetUid", DownloadController.UnprocessedDataset);
DownloadRouter.post("/PrepareDownloadIngestedDataset", DownloadController.PrepareDownloadIngestedDataset);
DownloadRouter.get("/ProcessedDataset/:datasetUid/:datasetVersion/:downloadedFileType", DownloadController.ProcessedDataset);

export default DownloadRouter;
