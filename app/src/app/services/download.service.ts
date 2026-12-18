import { Injectable } from '@angular/core';
import { HttpClient, HttpResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { EMPTY, Observable, catchError, from, map, of, switchMap } from 'rxjs';
import { Endpoints, GetBaseURL } from '../endpoints/endpoint';
import { ApiResponseDto } from '../models/dto.model';
import { ResponseTypeColor } from '../constants/commonConsts';
import { CustomAlertComponent } from '../page-components-shared/custom-alert/custom-alert.component';
import { DownloadIngestedDatasetComponent, DownloadIngestedDatasetFormatDialogData, DownloadIngestedDatasetFormatDialogResult } from '../page-components-shared/download-ingested-dataset/download-ingested-dataset.component';

// What a component passes in to download one dataset version
export interface DatasetDownloadRequest {
    datasetUid: string;
    datasetVersion: number;
    versionLabel?: string | null;
    isProcessed: boolean;
    fileName: string;
    extension: string;
}

@Injectable({
    providedIn: 'root'
})
export class DownloadService {
    constructor(private http: HttpClient, private dialog: MatDialog) { }

    // Downloads one dataset version: the raw uploaded file when it isn't processed,
    // otherwise asks for a format, prepares the file(s) and downloads them.
    // onStart runs once the download really begins; the observable completes when it ends or is cancelled.
    DownloadDataset(request: DatasetDownloadRequest, onStart: () => void): Observable<void> {
        if (!request.isProcessed) {
            onStart();
            return this.SaveBlob(this.UnprocessedDataset(request.datasetUid), `${request.fileName}${request.extension}`);
        }

        return this.PickFileType(request).pipe(
            switchMap(downloadedFileType => {
                if (downloadedFileType === null) {
                    return EMPTY;
                }

                onStart();
                return this.PrepareAndSave(request, downloadedFileType);
            })
        );
    }

    // Generates the download file(s) of one processed version; data is true on success
    PrepareDownloadIngestedDataset(datasetUid: string, datasetVersion: number, downloadedFileType: number): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(
            GetBaseURL() + Endpoints.Download.PrepareDownloadIngestedDataset,
            { datasetUid, datasetVersion, downloadedFileType }
        );
    }

    // Streams a prepared processed version: one CSV/Parquet file, or a zip for Excel
    ProcessedDataset(datasetUid: string, datasetVersion: number, downloadedFileType: number): Observable<HttpResponse<Blob>> {
        return this.http.get(
            GetBaseURL() + Endpoints.Download.ProcessedDataset + '/' + encodeURIComponent(datasetUid) + '/' + datasetVersion + '/' + downloadedFileType,
            { observe: 'response', responseType: 'blob' }
        );
    }

    // Downloads a dataset's history as Excel (or a zip of Excel chunks); the observable completes when it ends
    DownloadDatasetHistory(datasetUid: string, fallbackName: string): Observable<void> {
        return this.SaveBlob(this.DatasetHistory(datasetUid), fallbackName);
    }

    // Generates and streams a dataset's history as Excel, or a zip of Excel chunks
    DatasetHistory(datasetUid: string): Observable<HttpResponse<Blob>> {
        return this.http.get(
            GetBaseURL() + Endpoints.Download.DatasetHistory + '/' + encodeURIComponent(datasetUid),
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

    // Opens the format picker; emits the chosen file type, or null when cancelled
    private PickFileType(request: DatasetDownloadRequest): Observable<number | null> {
        const dialogRef = this.dialog.open<DownloadIngestedDatasetComponent, DownloadIngestedDatasetFormatDialogData, DownloadIngestedDatasetFormatDialogResult>(
            DownloadIngestedDatasetComponent,
            {
                data: { datasetUid: request.datasetUid, versionLabel: request.versionLabel, fileName: request.fileName, extension: request.extension },
                autoFocus: 'first-tabbable'
            }
        );

        return dialogRef.afterClosed().pipe(map(result => result ? result.downloadedFileType : null));
    }

    // Prepares the chosen version's download file(s), then saves them
    private PrepareAndSave(request: DatasetDownloadRequest, downloadedFileType: number): Observable<void> {
        return this.PrepareDownloadIngestedDataset(request.datasetUid, request.datasetVersion, downloadedFileType).pipe(
            catchError(() => {
                this.ShowError('Failed to prepare the download.');
                return EMPTY;
            }),
            switchMap(response => {
                if (!response.success || response.data !== true) {
                    this.ShowError(response.message);
                    return EMPTY;
                }

                // Uses the server's file name; the dataset name is only a fallback
                return this.SaveBlob(this.ProcessedDataset(request.datasetUid, request.datasetVersion, downloadedFileType), request.fileName);
            })
        );
    }

    // Saves the downloaded file under the server's Content-Disposition name, or the fallback name
    private SaveBlob(request$: Observable<HttpResponse<Blob>>, fallbackName: string): Observable<void> {
        return request$.pipe(
            switchMap(response => {
                // The API sends errors as JSON with status 200; shows their message instead of saving them as a file
                const contentType = response.headers.get('Content-Type') ?? '';
                if (response.body && contentType.includes('application/json')) {
                    return from(response.body.text()).pipe(map(text => {
                        let message = 'Failed to download the dataset.';
                        try {
                            message = (JSON.parse(text) as ApiResponseDto).message || message;
                        } catch { /* keeps the default message */ }
                        this.ShowError(message);
                        return null;
                    }));
                }
                return of(response);
            }),
            map(response => {
                if (response === null) {
                    return;
                }

                if (!response.body) {
                    this.ShowError('Download returned no file.');
                    return;
                }

                const header = response.headers.get('Content-Disposition') ?? '';
                const match = /filename\*=UTF-8''([^;]+)|filename="?([^";]+)"?/i.exec(header);
                const fileName = decodeURIComponent(match?.[1] ?? match?.[2] ?? fallbackName).trim();

                const url = URL.createObjectURL(response.body);
                const anchor = document.createElement('a');
                anchor.href = url;
                anchor.download = fileName;
                document.body.appendChild(anchor);
                anchor.click();
                anchor.remove();
                URL.revokeObjectURL(url);
            }),
            catchError(() => {
                this.ShowError('Failed to download the dataset.');
                return of(undefined);
            })
        );
    }

    private ShowError(text: string): void {
        this.dialog.open(CustomAlertComponent, { data: { text, type: ResponseTypeColor.ERROR } });
    }
}
