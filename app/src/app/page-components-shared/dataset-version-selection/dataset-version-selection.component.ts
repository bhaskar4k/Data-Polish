import { Component, EventEmitter, Input, OnChanges, OnDestroy, Output, SimpleChanges } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { Subscription } from 'rxjs';
import { DatasetService } from '../../services/dataset.service';
import { Dropdown } from '../../models/common.model';
import { SingleSelectionDropdownComponent } from '../single-selection-dropdown/single-selection-dropdown.component';
import { CustomAlertComponent } from '../custom-alert/custom-alert.component';
import { ResponseTypeColor } from '../../constants/commonConsts';

@Component({
  selector: 'app-dataset-version-selection',
  imports: [CommonModule, MatProgressSpinnerModule, SingleSelectionDropdownComponent],
  templateUrl: './dataset-version-selection.component.html',
  styleUrl: './dataset-version-selection.component.css'
})
export class DatasetVersionSelectionComponent implements OnChanges, OnDestroy {
  @Input() datasetUid: string | null = null;
  // When true, the latest version (last in the list) is selected once the list loads
  @Input() autoSelectLatest = false;
  @Output() versionChange = new EventEmitter<Dropdown | null>();

  Loading = false;
  Versions: Dropdown[] = [];
  Options: Dropdown[] = [];
  SelectedOption: Dropdown | null = null;

  private loadSubscription?: Subscription;

  constructor(
    private datasetService: DatasetService,
    private dialog: MatDialog
  ) { }

  ngOnChanges(changes: SimpleChanges): void {
    // Loads the version list again whenever the parent picks a different dataset.
    if (changes['datasetUid']) {
      this.Reload();
    }
  }

  ngOnDestroy(): void {
    this.loadSubscription?.unsubscribe();
  }

  OnVersionChange(option: Dropdown): void {
    this.SelectedOption = option;
    // Option ids are positions in the list, so they map back to the version from the API.
    const version = this.Versions[this.Options.findIndex(o => o.id === option.id)] ?? null;
    this.versionChange.emit(version);
  }

  // Clears the current selection and re-fetches the version list of the current dataset.
  Reload(): void {
    this.SelectedOption = null;
    this.Load();
  }

  private Load(): void {
    this.loadSubscription?.unsubscribe();

    if (!this.datasetUid) {
      this.Loading = false;
      this.Versions = [];
      this.Options = [];
      return;
    }

    this.Loading = true;

    this.loadSubscription = this.datasetService.GetDatasetVersionDropdownList(this.datasetUid).subscribe({
      next: response => {
        this.Loading = false;

        if (!response.success) {
          this.dialog.open(CustomAlertComponent, {
            data: { text: response.message, type: ResponseTypeColor.ERROR }
          });
          return;
        }

        this.Versions = response.data as Dropdown[] ?? [];

        // The dropdown id only needs to be unique, so it is a running number.
        this.Options = this.Versions.map(v => ({
          id: v.id,
          text: v.text
        }));

        // Selects the latest version so its details load right away
        if (this.autoSelectLatest && this.Options.length > 0) {
          this.OnVersionChange(this.Options[this.Options.length - 1]);
        }
      },
      error: () => {
        this.Loading = false;
        this.dialog.open(CustomAlertComponent, {
          data: { text: 'Failed to load dataset versions.', type: ResponseTypeColor.ERROR }
        });
      }
    });
  }
}
