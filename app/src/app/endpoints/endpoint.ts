export const EndpointType = {
    dev: "http://localhost:3000/",
    prod: "https://educarecenter-in-gogy.onrender.com/"
}

export function GetBaseURL() {
    let BaseUrl = EndpointType.dev;
    // let BaseUrl = EndpointType.prod;

    return BaseUrl + "Api/";
}

export const Endpoints = {
    Auth: {
        Register: "Authentication/Register",
        Login: "Authentication/Login",
    },
    Common: {
        GetMenu: "Common/GetMenu",
    },
    Processing: {
        GetQueueStatus: "Processing/GetQueueStatus",
    },
    Dataset: {
        GetAll: "Dataset/GetAll",
        GetAllActive: "Dataset/GetAllActive",
        GetDeleted: "Dataset/GetDeleted",
        GetDetails: "Dataset/GetDetails",
        GetDatasetVersionDropdownList: "Dataset/GetDatasetVersionDropdownList",
        Preview: "Dataset/Preview",
        Process: "Dataset/Process",
        UpdateName: "Dataset/UpdateName",
        UpdateColumnName: "Dataset/UpdateColumnName",
        DeleteColumn: "Dataset/DeleteColumn",
        Delete: "Dataset/Delete",
        DeleteVersion: "Dataset/DeleteVersion",
        Restore: "Dataset/Restore",
    },
    Upload: {
        Initiate: "Upload/Initiate",
        Chunk: "Upload/Chunk",
        Complete: "Upload/Complete"
    },
    DataCleaning: {
        GetMissingValueReplacementStrategies: "DataCleaning/GetMissingValueReplacementStrategies",
        HandleMissingValue: "DataCleaning/HandleMissingValue",
        GetDuplicateHandlingStrategies: "DataCleaning/GetDuplicateHandlingStrategies",
        GetDuplicateKeepOrders: "DataCleaning/GetDuplicateKeepOrders",
        GetDuplicateSummary: "DataCleaning/GetDuplicateSummary",
        HandleDuplicates: "DataCleaning/HandleDuplicates",
    },
    UserStorage: {
        GetDetails: "UserStorage/GetDetails",
    },
    Audit: {
        GetDatasetHistory: "Audit/GetDatasetHistory",
    },
    UserProfile: {
        GetDetails: "UserProfile/GetDetails",
        ChangePassword: "UserProfile/ChangePassword",
    },
    Download: {
        SingleFile: "file/download/single-file",
        UnprocessedDataset: "Download/UnprocessedDataset",
        PrepareDownloadIngestedDataset: "Download/PrepareDownloadIngestedDataset",
        ProcessedDataset: "Download/ProcessedDataset",
        DatasetHistory: "Download/DatasetHistory",
    },
    Folder: {
        ValidateFolderAccess: "file/folder/validate-folder-access",
        Create: "file/folder/create",
        GetAll: "file/folder/get-all",
        GetAllFavourite: "file/folder/get-all-favourite",
        GetSubfolderAndFileCount: "file/folder/get-sub-folder-and-file-count",
        Rename: "file/folder/rename",
        Delete: "file/folder/delete",
        UpdateFavourite: "file/folder/update-favourite",
    },
    File: {
        Get: "file/file/get",
        GetAll: "file/file/get-all",
        GetAllFavourite: "file/file/get-all-favourite",
        Rename: "file/file/rename",
        Delete: "file/file/delete",
        UpdateFavourite: "file/file/update-favourite",
    }
}