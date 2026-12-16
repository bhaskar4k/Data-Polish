import { Router } from "express";
import { DownloadController } from "../controller/DownloadController";
import { JwtMiddleWare } from "../middleware/JwtMiddleWare";

const DownloadRouter = Router();

DownloadRouter.use(JwtMiddleWare);

DownloadRouter.get("/UnprocessedDataset/:datasetUid", DownloadController.UnprocessedDataset);

export default DownloadRouter;
