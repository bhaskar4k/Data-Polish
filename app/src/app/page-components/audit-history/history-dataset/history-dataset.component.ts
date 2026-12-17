import { Component, OnDestroy, ViewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatTableModule } from '@angular/material/table';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Subscription } from 'rxjs';
import { AuditService } from '../../../services/audit.service';
import { DatasetItem } from '../../../models/dataset.model';
import { DatasetHistoryItem } from '../../../models/audit.model';
import { DatasetSelectionComponent } from '../../../page-components-shared/dataset-selection/dataset-selection.component';
import { CustomAlertComponent } from '../../../page-components-shared/custom-alert/custom-alert.component';
import { DateFormat, ResponseTypeColor } from '../../../constants/commonConsts';

@Component({
  selector: 'app-history-dataset',
  imports: [CommonModule, MatProgressSpinnerModule, MatTableModule, MatTooltipModule, DatasetSelectionComponent],
  templateUrl: './history-dataset.component.html',
  styleUrl: './history-dataset.component.css'
})
export class HistoryDatasetComponent implements OnDestroy {
  @ViewChild(DatasetSelectionComponent) datasetSelection?: DatasetSelectionComponent;

  readonly DateFormat = DateFormat;
  readonly DisplayedColumns = ['action', 'actionMessage', 'createdOn'];

  MatProgressBar = false;
  SelectedDataset: DatasetItem | null = null;
  History: DatasetHistoryItem[] = [];
  IsHistoryPulledFromDb = false;

  private historySubscription?: Subscription;

  constructor(
    private auditService: AuditService,
    private dialog: MatDialog
  ) { }

  ngOnDestroy(): void {
    this.historySubscription?.unsubscribe();
  }

  OnDatasetChange(dataset: DatasetItem | null): void {
    this.SelectedDataset = dataset;
    this.ClearHistory();

    if (dataset) {
      this.LoadHistory(dataset.datasetUid);
    }
  }

  // Clears the selection and reloads the dataset list.
  OnRefresh(): void {
    if (this.MatProgressBar) {
      return;
    }
    this.SelectedDataset = null;
    this.ClearHistory();
    this.datasetSelection?.Reload();
  }

  private ClearHistory(): void {
    this.historySubscription?.unsubscribe();
    this.History = [];
    this.IsHistoryPulledFromDb = false;
  }

  private LoadHistory(datasetUid: string): void {
    this.MatProgressBar = true;

    this.historySubscription = this.auditService.GetDatasetHistory(datasetUid).subscribe({
      next: response => {
        this.MatProgressBar = false;

        if (!response.success) {
          this.dialog.open(CustomAlertComponent, {
            data: { text: response.message, type: ResponseTypeColor.ERROR }
          });
          return;
        }

        this.History = response.data ?? [];
        this.IsHistoryPulledFromDb = true;
      },
      error: () => {
        this.MatProgressBar = false;
        this.dialog.open(CustomAlertComponent, {
          data: { text: 'Failed to load dataset history.', type: ResponseTypeColor.ERROR }
        });
      }
    });
  }
}
