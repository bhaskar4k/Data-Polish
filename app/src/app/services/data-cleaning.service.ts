import { Injectable } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable } from 'rxjs';
import { Endpoints, GetBaseURL } from '../endpoints/endpoint';
import { ApiResponseDto } from '../models/dto.model';
import { DuplicateSummaryPayload, HandleDuplicatesPayload, HandleMissingValuePayload } from '../models/data-cleaning.model';

@Injectable({
    providedIn: 'root'
})
export class DataCleaningService {
    constructor(private http: HttpClient) { }

    GetMissingValueReplacementStrategies(): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.GetMissingValueReplacementStrategies
        );
    }

    HandleMissingValue(payload: HandleMissingValuePayload): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.HandleMissingValue,
            payload
        );
    }

    GetDuplicateHandlingStrategies(): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.GetDuplicateHandlingStrategies
        );
    }

    GetDuplicateKeepOrders(): Observable<ApiResponseDto> {
        return this.http.get<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.GetDuplicateKeepOrders
        );
    }

    GetDuplicateSummary(payload: DuplicateSummaryPayload): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.GetDuplicateSummary,
            payload
        );
    }

    HandleDuplicates(payload: HandleDuplicatesPayload): Observable<ApiResponseDto> {
        return this.http.post<ApiResponseDto>(
            GetBaseURL() + Endpoints.DataCleaning.HandleDuplicates,
            payload
        );
    }
}
