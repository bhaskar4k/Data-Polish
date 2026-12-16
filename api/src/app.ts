import express from "express";
import { ConnectionPool } from "./data-access-layer/database";
import { HttpStatusCode } from "./enum/HttpStatusCode";
import { SuccessDto } from "./dto/SuccessDto";
import { ErrorDto } from "./dto/ErrorDto";
import CommonRouter from "./router/CommonRouter";
import AuthenticationRouter from "./router/AuthenticationRouter";
import UploadRouter from "./router/UploadRoutes";
import DatasetRouter from "./router/DatasetRoutes";
import PythonRouter from "./router/PythonRoutes";
import ProcessingRouter from "./router/ProcessingRoutes";
import DataCleaningRouter from "./router/DataCleaningRoutes";
import DatasetHistoryRouter from "./router/DatasetHistoryRoutes";
import UserStorageRouter from "./router/UserStorageRoutes";
import UserProfileRouter from "./router/UserProfileRoutes";
import DownloadRouter from "./router/DownloadRoutes";
import CorsConfig from "./config/CorsConfig";

const app = express();

app.use(CorsConfig);
app.use(express.json());

// Routers
app.use("/Api/Common", CommonRouter);
app.use("/Api/Authentication", AuthenticationRouter);
app.use("/Api/Upload", UploadRouter);
app.use("/Api/Dataset", DatasetRouter);
app.use("/Api/Python", PythonRouter);
app.use("/Api/Processing", ProcessingRouter);
app.use("/Api/DataCleaning", DataCleaningRouter);
app.use("/Api/DatasetHistory", DatasetHistoryRouter);
app.use("/Api/UserStorage", UserStorageRouter);
app.use("/Api/UserProfile", UserProfileRouter);
app.use("/Api/Download", DownloadRouter);


// Health check: confirms the API can reach the database
app.get("/api/health", async (_req, res) => {
    try {
        const DB = await ConnectionPool;
        await DB.query("SELECT 1");

        res.status(HttpStatusCode.OK).json(
            new SuccessDto(
                true,
                "API and Database Are healthy ✅ 💪",
                HttpStatusCode.OK
            )
        );
    } catch {
        res.status(HttpStatusCode.SERVICE_UNAVAILABLE).json(
            new ErrorDto(
                false,
                "Database Connection Failed ❌ 💥",
                HttpStatusCode.SERVICE_UNAVAILABLE
            )
        );
    }
});

export default app;