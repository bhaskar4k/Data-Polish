import { ChangeDetectorRef, Component, Inject, LOCALE_ID, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule, formatDate } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { MatPaginator, MatPaginatorModule } from '@angular/material/paginator';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSort, MatSortModule } from '@angular/material/sort';
import { MatTableDataSource, MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subject, Subscription, debounceTime, distinctUntilChanged, finalize } from 'rxjs';
import { AuditService } from '../../../services/audit.service';
import { DownloadService } from '../../../services/download.service';
import { DatasetItem } from '../../../models/dataset.model';
import { DatasetHistoryItem } from '../../../models/audit.model';
import { PreviewDatasetComponent, PreviewDatasetDialogData } from '../../../page-components-shared/preview-dataset/preview-dataset.component';
import { DatasetSelectionComponent } from '../../../page-components-shared/dataset-selection/dataset-selection.component';
import { CustomAlertComponent } from '../../../page-components-shared/custom-alert/custom-alert.component';
import { DateFormat, ResponseTypeColor } from '../../../constants/commonConsts';
import { LoaderService } from '../../../services/loader.service';

@Component({
  selector: 'app-history-dataset',
  imports: [
    CommonModule,
    MatProgressSpinnerModule,
    MatTableModule,
    MatPaginatorModule,
    MatSortModule,
    MatTooltipModule,
    DatasetSelectionComponent
  ],
  templateUrl: './history-dataset.component.html',
  styleUrl: './history-dataset.component.css'
})
export class HistoryDatasetComponent implements OnInit, OnDestroy {
  // The table is inside an @if, so it mounts only after the history loads.
  // These setters bind the paginator and sort as soon as they appear.
  @ViewChild(MatPaginator) set HistoryPaginator(value: MatPaginator | undefined) {
    if (value) this.HistoryDataSource.paginator = value;
  }

  @ViewChild(MatSort) set HistorySort(value: MatSort | undefined) {
    if (value) this.HistoryDataSource.sort = value;
  }

  readonly DateFormat = DateFormat;
  readonly DisplayedColumns = ['action', 'actionMessage', 'createdOn'];
  readonly PageSizeOptions = [5, 15, 25, 50, 100];
  readonly PageSize = 5;
  readonly SearchDebounceMs = 200;

  // True while any API call is running (shared page loader)
  get MatProgressBar(): boolean {
    return this.loaderService.IsLoading();
  }

  ShowDatasetSelection = true;
  SelectedDataset: DatasetItem | null = null;
  HistoryDataSource = new MatTableDataSource<DatasetHistoryItem>([]);
  IsHistoryPulledFromDb = false;
  SearchText = '';
  FirstActivity: string | null = null;
  LastActivity: string | null = null;
  DownloadingHistory = false;

  private readonly search$ = new Subject<string>();
  private historySubscription?: Subscription;
  private searchSubscription?: Subscription;
  private downloadSubscription?: Subscription;

  constructor(
    private loaderService: LoaderService,
    private changeDetectorRef: ChangeDetectorRef,
    private auditService: AuditService,
    private downloadService: DownloadService,
    private dialog: MatDialog,
    @Inject(LOCALE_ID) private locale: string
  ) {
    // Matches the search text against the action, the details and the shown date
    this.HistoryDataSource.filterPredicate = (data, filter) => {
      const text = filter.trim().toLowerCase();
      if (!text) return true;

      return data.action.toLowerCase().includes(text)
        || (data.actionMessage ?? '').toLowerCase().includes(text)
        || this.FormatDate(data.createdOn).toLowerCase().includes(text);
    };

    // Sorts the date by time, and text columns without case
    this.HistoryDataSource.sortingDataAccessor = (data, sortHeaderId) => {
      switch (sortHeaderId) {
        case 'action': return data.action.toLowerCase();
        case 'actionMessage': return (data.actionMessage ?? '').toLowerCase();
        case 'createdOn': return new Date(data.createdOn).getTime();
        default: return '';
      }
    };
  }

  ngOnInit(): void {
    this.searchSubscription = this.search$
      .pipe(debounceTime(this.SearchDebounceMs), distinctUntilChanged())
      .subscribe((text) => {
        this.HistoryDataSource.filter = text;
        this.HistoryDataSource.paginator?.firstPage();
      });
  }

  ngOnDestroy(): void {
    this.historySubscription?.unsubscribe();
    this.searchSubscription?.unsubscribe();
    this.downloadSubscription?.unsubscribe();
  }

  OnDatasetChange(dataset: DatasetItem | null): void {
    this.SelectedDataset = dataset;
    this.ClearHistory();

    if (dataset) {
      this.LoadHistory(dataset.datasetUid);
    }
  }

  OnSearch(text: string): void {
    this.SearchText = text;
    this.search$.next(text);
  }

  // The latest version must exist and be processed (isProcessed comes from the latest version).
  get CanPreview(): boolean {
    return !!this.SelectedDataset
      && this.SelectedDataset.isActive
      && this.SelectedDataset.isProcessed
      && this.SelectedDataset.latestVersion !== null;
  }

  // Opens the preview of the selected dataset's latest version.
  OnPreview(): void {
    const dataset = this.SelectedDataset;
    if (!dataset || dataset.latestVersion === null || !this.CanPreview || this.MatProgressBar) {
      return;
    }

    this.dialog.open<PreviewDatasetComponent, PreviewDatasetDialogData>(
      PreviewDatasetComponent,
      {
        data: {
          datasetUid: dataset.datasetUid,
          datasetVersion: dataset.latestVersion,
          versionLabel: dataset.latestVersionLabel,
          fileName: dataset.fileName,
          extension: dataset.extension
        },
        autoFocus: 'first-tabbable',
        panelClass: 'preview-dataset-dialog',
        maxWidth: '80vw',
        width: 'min(max-content, 80vw)',
        minWidth: 'min(560px, 90vw)'
      }
    );
  }

  // The history must be loaded and have at least one event to download.
  get CanDownloadHistory(): boolean {
    return !!this.SelectedDataset && this.IsHistoryPulledFromDb && this.HistoryDataSource.data.length > 0;
  }

  // Downloads the selected dataset's whole history as Excel.
  OnDownloadHistory(): void {
    const dataset = this.SelectedDataset;
    if (!dataset || !this.CanDownloadHistory || this.DownloadingHistory) {
      return;
    }

    this.DownloadingHistory = true;

    this.downloadSubscription = this.downloadService
      .DownloadDatasetHistory(dataset.datasetUid, `${dataset.fileName} - History.xlsx`)
      .pipe(finalize(() => {
        this.DownloadingHistory = false;
      }))
      .subscribe();
  }

  // Clears the selection and re-renders the dataset selection, so it starts over and loads the list again.
  OnRefresh(): void {
    if (this.MatProgressBar) {
      return;
    }
    this.SelectedDataset = null;
    this.ClearHistory();

    // Removes the dataset selection now, then adds a new one that loads its list again
    this.ShowDatasetSelection = false;
    this.changeDetectorRef.detectChanges();
    this.ShowDatasetSelection = true;
  }

  // Formats a date the same way the table's date pipe shows it, so search matches what is seen.
  private FormatDate(value: string): string {
    try {
      return formatDate(value, DateFormat, this.locale);
    } catch {
      return '';
    }
  }

  // Clears the loaded history, the summary and the search text.
  private ClearHistory(): void {
    this.historySubscription?.unsubscribe();
    this.HistoryDataSource.data = [];
    this.IsHistoryPulledFromDb = false;
    this.SearchText = '';
    this.HistoryDataSource.filter = '';
    this.FirstActivity = null;
    this.LastActivity = null;
  }

  private LoadHistory(datasetUid: string): void {
    this.historySubscription = this.auditService.GetDatasetHistory(datasetUid).subscribe({
      next: response => {
        if (!response.success) {
          this.dialog.open(CustomAlertComponent, {
            data: { text: response.message, type: ResponseTypeColor.ERROR }
          });
          return;
        }

        const items: DatasetHistoryItem[] = response.data ?? [];
        this.HistoryDataSource.data = items;

        // Finds the oldest and newest event for the summary
        const times = items.map((item) => new Date(item.createdOn).getTime()).filter((time) => !isNaN(time));
        this.FirstActivity = times.length ? new Date(Math.min(...times)).toISOString() : null;
        this.LastActivity = times.length ? new Date(Math.max(...times)).toISOString() : null;

        this.IsHistoryPulledFromDb = true;
      },
      error: () => {
        this.dialog.open(CustomAlertComponent, {
          data: { text: 'Failed to load dataset history.', type: ResponseTypeColor.ERROR }
        });
      }
    });
  }
}
