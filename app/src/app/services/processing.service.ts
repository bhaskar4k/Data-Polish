import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Endpoints, GetBaseURL } from '../endpoints/endpoint';
import { ApiResponseDto } from '../models/dto.model';
import { SkipPageLoaderContext } from '../middleware/LoaderInterceptor';

@Injectable({
    providedIn: 'root'
})
export class ProcessingService {
    constructor(private http: HttpClient) { }

    // ShowLoader is false for background polling, so the page loader doesn't flash every few seconds
    GetQueueStatus(ShowLoader = true): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(
            GetBaseURL() + Endpoints.Processing.GetQueueStatus,
            ShowLoader ? {} : { context: SkipPageLoaderContext() }
        );
    }
}
