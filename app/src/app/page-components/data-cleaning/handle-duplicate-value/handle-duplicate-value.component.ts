import { Component, OnDestroy, OnInit, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import { DatasetService } from '../../../services/dataset.service';
import { DataCleaningService } from '../../../services/data-cleaning.service';
import { DatasetColumnItem, DatasetItem } from '../../../models/dataset.model';
import {
  DuplicateHandlingStrategyEnum,
  DuplicateSampleGroup,
  DuplicateSummaryPayload,
  DuplicateSummaryResult,
  HandleDuplicatesPayload
} from '../../../models/data-cleaning.model';
import { Dropdown } from '../../../models/common.model';
import { PreviewDatasetComponent, PreviewDatasetDialogData } from '../../../page-components-shared/preview-dataset/preview-dataset.component';
import { DatasetSelectionComponent } from '../../../page-components-shared/dataset-selection/dataset-selection.component';
import { DatasetVersionSelectionComponent } from '../../../page-components-shared/dataset-version-selection/dataset-version-selection.component';
import { SingleSelectionDropdownComponent } from '../../../page-components-shared/single-selection-dropdown/single-selection-dropdown.component';
import { MultiSelectionDropdownComponent } from '../../../page-components-shared/multi-selection-dropdown/multi-selection-dropdown.component';
import { CustomAlertComponent } from '../../../page-components-shared/custom-alert/custom-alert.component';
import { ResponseTypeColor } from '../../../constants/commonConsts';
import { DATA_TYPE_LABEL } from '../../../enums/data-type.enum';

// Column id of the count in the sample groups table; picked so it can't clash with a dataset column name
const SampleCountColumn = '__duplicate_count__';

@Component({
  selector: 'app-handle-duplicate-value',
  imports: [
    CommonModule,
    FormsModule,
    MatProgressSpinnerModule,
    MatTableModule,
    MatTooltipModule,
    DatasetSelectionComponent,
    DatasetVersionSelectionComponent,
    SingleSelectionDropdownComponent,
    MultiSelectionDropdownComponent
  ],
  templateUrl: './handle-duplicate-value.component.html',
  styleUrl: './handle-duplicate-value.component.css'
})
export class HandleDuplicateValueComponent implements OnInit, OnDestroy {
  @ViewChild(DatasetSelectionComponent) datasetSelection?: DatasetSelectionComponent;

  readonly SampleCountColumn = SampleCountColumn;

  MatProgressBar = false;

  OrderDirectionOptions: Dropdown[] = [];

  SelectedDataset: DatasetItem | null = null;
  SelectedVersion: Dropdown | null = null;

  Columns: DatasetColumnItem[] = [];
  ColumnOptions: Dropdown[] = [];
  IsColumnListPulledFromDb = false;

  SelectedKeyColumns: Dropdown[] = [];
  IgnoreCase = false;
  TrimSpaces = false;

  Summary: DuplicateSummaryResult | null = null;
  SampleColumns: string[] = [];

  StrategyOptions: Dropdown[] = [];
  SelectedStrategy: Dropdown | null = null;
  SelectedOrderColumn: Dropdown | null = null;
  SelectedOrderDirection: Dropdown | null = null;

  private columnSubscription?: Subscription;
  private strategySubscription?: Subscription;
  private keepOrderSubscription?: Subscription;
  private summarySubscription?: Subscription;
  private applySubscription?: Subscription;

  constructor(
    private datasetService: DatasetService,
    private dataCleaningService: DataCleaningService,
    private dialog: MatDialog
  ) { }

  ngOnInit(): void {
    this.LoadStrategies();
    this.LoadKeepOrders();
  }

  ngOnDestroy(): void {
    this.columnSubscription?.unsubscribe();
    this.strategySubscription?.unsubscribe();
    this.keepOrderSubscription?.unsubscribe();
    this.summarySubscription?.unsubscribe();
    this.applySubscription?.unsubscribe();
  }

  get CanPreview(): boolean {
    return !!this.SelectedDataset && !!this.SelectedVersion
      && this.SelectedDataset.isActive && this.SelectedDataset.isProcessed;
  }

  get IsKeepByColumn(): boolean {
    return this.SelectedStrategy?.id === DuplicateHandlingStrategyEnum.KeepByColumn;
  }

  get HasDuplicates(): boolean {
    return !!this.Summary && this.Summary.duplicateRows > 0;
  }

  // Every required choice is made, including the order column for Keep by column
  get IsApplyDisabled(): boolean {
    if (this.MatProgressBar || !this.HasDuplicates || !this.SelectedStrategy) {
      return true;
    }
    return this.IsKeepByColumn && (!this.SelectedOrderColumn || !this.SelectedOrderDirection);
  }

  OnDatasetChange(dataset: DatasetItem | null): void {
    this.SelectedDataset = dataset;
    this.SelectedVersion = null;
    this.ClearColumnState();
  }

  OnVersionChange(version: Dropdown | null): void {
    this.SelectedVersion = version;
    this.ClearColumnState();

    if (this.SelectedDataset && version) {
      this.LoadColumns(this.SelectedDataset.datasetUid, Number(version.id));
    }
  }

  // Any change to how rows are matched makes the last summary out of date
  OnKeyColumnsChange(columns: Dropdown[]): void {
    this.SelectedKeyColumns = columns;
    this.ClearSummary();
  }

  OnMatchOptionChange(): void {
    this.ClearSummary();
  }

  OnStrategyChange(option: Dropdown): void {
    this.SelectedStrategy = option;
  }

  OnOrderColumnChange(option: Dropdown): void {
    this.SelectedOrderColumn = option;
  }

  OnOrderDirectionChange(option: Dropdown): void {
    this.SelectedOrderDirection = option;
  }

  // Counts the duplicates of the selected version on the chosen key columns (all columns when none)
  OnCheckDuplicates(): void {
    if (!this.SelectedDataset || !this.SelectedVersion || this.MatProgressBar) {
      return;
    }

    const payload: DuplicateSummaryPayload = {
      datasetUid: this.SelectedDataset.datasetUid,
      datasetVersion: Number(this.SelectedVersion.id),
      keyColumnIds: this.SelectedKeyColumns.map(c => Number(c.id)),
      ignoreCase: this.IgnoreCase,
      trimSpaces: this.TrimSpaces
    };

    this.MatProgressBar = true;
    this.ClearSummary();

    this.summarySubscription = this.dataCleaningService.GetDuplicateSummary(payload).subscribe({
      next: response => {
        this.MatProgressBar = false;

        if (!response.success) {
          this.ShowAlert(response.message, ResponseTypeColor.ERROR);
          return;
        }

        this.Summary = response.data as DuplicateSummaryResult;
        this.SampleColumns = [...this.Summary.keyColumns, SampleCountColumn];
      },
      error: () => {
        this.MatProgressBar = false;
        this.ShowAlert('Failed to count duplicates.', ResponseTypeColor.ERROR);
      }
    });
  }

  // Queues the chosen strategy on the selected version; the result becomes the next version
  OnApply(): void {
    // IsApplyDisabled gates every mandatory field, so these narrowings are only for TS.
    if (this.IsApplyDisabled || !this.SelectedDataset || !this.SelectedVersion || !this.SelectedStrategy) {
      return;
    }

    const payload: HandleDuplicatesPayload = {
      datasetUid: this.SelectedDataset.datasetUid,
      datasetVersion: Number(this.SelectedVersion.id),
      strategyEnum: String(this.SelectedStrategy.id),
      keyColumnIds: this.SelectedKeyColumns.map(c => Number(c.id)),
      orderByColumnId: this.IsKeepByColumn && this.SelectedOrderColumn ? Number(this.SelectedOrderColumn.id) : null,
      keepOrderEnum: this.IsKeepByColumn && this.SelectedOrderDirection ? String(this.SelectedOrderDirection.id) : null,
      ignoreCase: this.IgnoreCase,
      trimSpaces: this.TrimSpaces
    };

    this.MatProgressBar = true;
    this.applySubscription?.unsubscribe();

    this.applySubscription = this.dataCleaningService.HandleDuplicates(payload).subscribe({
      next: response => {
        this.MatProgressBar = false;
        this.ShowAlert(response.message, response.success ? ResponseTypeColor.SUCCESS : ResponseTypeColor.ERROR);

        // Starts over and reloads the dataset list, so the dataset shows as In Queue
        if (response.success) {
          this.ResetComponentState();
          this.datasetSelection?.Reload();
        }
      },
      error: () => {
        this.MatProgressBar = false;
        this.ShowAlert('Failed to queue duplicate handling process.', ResponseTypeColor.ERROR);
      }
    });
  }

  // Starts the page over: clears every selection and reloads the dataset list and strategies.
  OnRefresh(): void {
    if (this.MatProgressBar) {
      return;
    }
    this.ResetComponentState();
    this.datasetSelection?.Reload();
    this.LoadStrategies();
    this.LoadKeepOrders();
  }

  OnPreview(): void {
    if (!this.CanPreview || this.MatProgressBar || !this.SelectedDataset || !this.SelectedVersion) {
      return;
    }

    this.dialog.open<PreviewDatasetComponent, PreviewDatasetDialogData>(
      PreviewDatasetComponent,
      {
        data: {
          datasetUid: this.SelectedDataset.datasetUid,
          datasetVersion: Number(this.SelectedVersion.id),
          versionLabel: this.SelectedVersion.text,
          fileName: this.SelectedDataset.fileName,
          extension: this.SelectedDataset.extension
        },
        autoFocus: 'first-tabbable',
        panelClass: 'preview-dataset-dialog',
        maxWidth: '80vw',
        width: 'min(max-content, 80vw)',
        minWidth: 'min(560px, 90vw)'
      }
    );
  }

  // Shows a sample cell; null stays visible as the word null
  SampleValue(group: DuplicateSampleGroup, column: string): string {
    const value = group.values[column];
    return value === null || value === undefined ? 'null' : String(value);
  }

  IsSampleNull(group: DuplicateSampleGroup, column: string): boolean {
    const value = group.values[column];
    return value === null || value === undefined;
  }

  private ResetComponentState(): void {
    this.SelectedDataset = null;
    this.SelectedVersion = null;
    this.ClearColumnState();
  }

  private ClearSummary(): void {
    this.summarySubscription?.unsubscribe();
    this.Summary = null;
    this.SampleColumns = [];
    this.SelectedStrategy = null;
    this.SelectedOrderColumn = null;
    this.SelectedOrderDirection = this.OrderDirectionOptions[0] ?? null;
  }

  private ClearColumnState(): void {
    this.columnSubscription?.unsubscribe();
    this.Columns = [];
    this.ColumnOptions = [];
    this.IsColumnListPulledFromDb = false;
    this.SelectedKeyColumns = [];
    this.IgnoreCase = false;
    this.TrimSpaces = false;
    this.ClearSummary();
  }

  private ShowAlert(text: string, type: number): void {
    this.dialog.open(CustomAlertComponent, { data: { text, type } });
  }

  private LoadStrategies(): void {
    this.MatProgressBar = true;
    this.strategySubscription?.unsubscribe();

    this.strategySubscription = this.dataCleaningService.GetDuplicateHandlingStrategies().subscribe({
      next: response => {
        this.MatProgressBar = false;

        if (!response.success) {
          this.ShowAlert(response.message, ResponseTypeColor.ERROR);
          return;
        }
        this.StrategyOptions = response.data ?? [];
      },
      error: () => {
        this.MatProgressBar = false;
        this.ShowAlert('Failed to load duplicate handling strategies.', ResponseTypeColor.ERROR);
      }
    });
  }

  private LoadKeepOrders(): void {
    this.keepOrderSubscription?.unsubscribe();

    this.keepOrderSubscription = this.dataCleaningService.GetDuplicateKeepOrders().subscribe({
      next: response => {
        if (!response.success) {
          this.ShowAlert(response.message, ResponseTypeColor.ERROR);
          return;
        }
        this.OrderDirectionOptions = response.data ?? [];
        this.SelectedOrderDirection = this.SelectedOrderDirection ?? this.OrderDirectionOptions[0] ?? null;
      },
      error: () => this.ShowAlert('Failed to load duplicate keep orders.', ResponseTypeColor.ERROR)
    });
  }

  private LoadColumns(datasetUid: string, datasetVersion: number): void {
    this.MatProgressBar = true;

    this.columnSubscription = this.datasetService.GetDetails(datasetUid, datasetVersion).subscribe({
      next: response => {
        this.MatProgressBar = false;

        if (!response.success) {
          this.ShowAlert(response.message, ResponseTypeColor.ERROR);
          return;
        }

        this.Columns = response.data?.columns ?? [];
        this.ColumnOptions = this.Columns.map(c => ({
          id: c.id,
          text: `${c.columnName} (${DATA_TYPE_LABEL[c.type]?.label ?? 'Unknown'})`
        }));
        this.IsColumnListPulledFromDb = true;
      },
      error: () => {
        this.MatProgressBar = false;
        this.ShowAlert('Failed to load dataset columns.', ResponseTypeColor.ERROR);
      }
    });
  }
}
