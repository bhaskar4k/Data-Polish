import { Router } from "express";
import { DataCleaningController } from "../controller/DataCleaningController";
import { JwtMiddleWare } from "../middleware/JwtMiddleWare";

const DataCleaningRouter = Router();

DataCleaningRouter.use(JwtMiddleWare);

DataCleaningRouter.get(
    "/GetMissingValueReplacementStrategies",
    DataCleaningController.GetMissingValueReplacementStrategies
);

DataCleaningRouter.post(
    "/HandleMissingValue",
    DataCleaningController.HandleMissingValue
);

DataCleaningRouter.get(
    "/GetDuplicateHandlingStrategies",
    DataCleaningController.GetDuplicateHandlingStrategies
);

DataCleaningRouter.get(
    "/GetDuplicateKeepOrders",
    DataCleaningController.GetDuplicateKeepOrders
);

DataCleaningRouter.post(
    "/GetDuplicateSummary",
    DataCleaningController.GetDuplicateSummary
);

DataCleaningRouter.post(
    "/HandleDuplicates",
    DataCleaningController.HandleDuplicates
);

export default DataCleaningRouter;
