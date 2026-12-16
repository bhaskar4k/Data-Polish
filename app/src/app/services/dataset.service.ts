import { Injectable } from '@angular/core';
import { HttpClient, HttpParams, HttpResponse } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Endpoints, GetBaseURL } from '../endpoints/endpoint';
import { ApiResponseDto } from '../models/dto.model';

@Injectable({
    providedIn: 'root'
})
export class DatasetService {
    constructor(private http: HttpClient) { }

    GetAll(page: number, pageSize: number, search: string = ''): Observable<ApiResponseDto> {
        let params = new HttpParams().set('page', page).set('pageSize', pageSize);

        if (search) {
            params = params.set('search', search);
        }

        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.GetAll, { params });
    }

    GetAllActive(): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.GetAllActive);
    }

    GetDeleted(page: number, pageSize: number, search: string = ''): Observable<ApiResponseDto> {
        let params = new HttpParams().set('page', page).set('pageSize', pageSize);

        if (search) {
            params = params.set('search', search);
        }

        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.GetDeleted, { params });
    }

    Restore(datasetUid: string): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.Restore, { datasetUid });
    }

    Process(datasetUid: string): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.Process, { datasetUid });
    }

    Delete(datasetUid: string): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.Delete, { datasetUid });
    }

    DeleteVersion(datasetUid: string, datasetVersion: number): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.DeleteVersion, { datasetUid, datasetVersion });
    }

    GetDetails(datasetUid: string, datasetVersion: number): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.GetDetails + '/' + encodeURIComponent(datasetUid) + '/' + datasetVersion);
    }

    GetDatasetVersionDropdownList(datasetUid: string): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.GetDatasetVersionDropdownList + '/' + encodeURIComponent(datasetUid));
    }

    Preview(datasetUid: string, datasetVersion: number): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.Preview + '/' + encodeURIComponent(datasetUid) + '/' + datasetVersion);
    }

    // Generates the download file(s) of one processed version; data is true on success
    PrepareDownloadIngestedDataset(datasetUid: string, datasetVersion: number, downloadedFileType: number): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(
            GetBaseURL() + Endpoints.Download.PrepareDownloadIngestedDataset,
            { datasetUid, datasetVersion, downloadedFileType }
        );
    }

    // Streams a single file (CSV / Parquet) or a zip of Excel chunks from the ingest parquet.
    // We use HttpClient so the JWT interceptor attaches the Bearer header, and ask for a blob
    // so the browser can save the response regardless of content type.
    DownloadIngestedDatasetBlob(datasetUid: string): Observable<HttpResponse<Blob>> {
        return this.http.get(
            GetBaseURL() + Endpoints.Download.DownloadIngestedDataset + '/' + encodeURIComponent(datasetUid),
            { observe: 'response', responseType: 'blob' }
        );
    }

    // Streams the raw file the user uploaded, in the same type it was uploaded in
    UnprocessedDataset(datasetUid: string): Observable<HttpResponse<Blob>> {
        return this.http.get(
            GetBaseURL() + Endpoints.Download.UnprocessedDataset + '/' + encodeURIComponent(datasetUid),
            { observe: 'response', responseType: 'blob' }
        );
    }

    UpdateName(datasetUid: string, newName: string): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.UpdateName, { datasetUid, newName });
    }

    UpdateColumnName(datasetUid: string, datasetVersion: number, columnId: number, newName: string): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.UpdateColumnName, { datasetUid, datasetVersion, columnId, newName });
    }

    DeleteColumn(datasetUid: string, datasetVersion: number, columnId: number): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(GetBaseURL() + Endpoints.Dataset.DeleteColumn, { datasetUid, datasetVersion, columnId });
    }
}
