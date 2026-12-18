import { Router } from "express";
import { AuditController } from "../controller/AuditController";
import { JwtMiddleWare } from "../middleware/JwtMiddleWare";

const AuditRouter = Router();

AuditRouter.use(JwtMiddleWare);

AuditRouter.get("/GetDatasetHistory/:datasetUid", AuditController.GetDatasetHistory);

export default AuditRouter;
