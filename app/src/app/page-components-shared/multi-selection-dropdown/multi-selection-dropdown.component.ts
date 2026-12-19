import {
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  Output,
  SimpleChanges,
  ViewChild
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatSelectModule } from '@angular/material/select';
import { MatTooltipModule } from '@angular/material/tooltip';
import { Dropdown } from '../../models/common.model';


// Same look and search as single-selection-dropdown, but several options can be picked.
// Emits the picked options in the order they appear in options.
@Component({
  selector: 'app-multi-selection-dropdown',
  imports: [
    CommonModule,
    FormsModule,
    MatFormFieldModule,
    MatSelectModule,
    MatTooltipModule
  ],
  templateUrl: './multi-selection-dropdown.component.html',
  styleUrl: './multi-selection-dropdown.component.css'
})
export class MultiSelectionDropdownComponent implements OnChanges {
  @Input() options: Dropdown[] = [];
  @Input() placeholder: string = 'Select Items';
  @Input() selectedItems: Dropdown[] = [];
  @Input() searchPlaceholder: string = 'Search...';

  @Output() selectionChange = new EventEmitter<Dropdown[]>();

  @ViewChild('searchInput') searchInput?: ElementRef<HTMLInputElement>;

  selectedValues: (string | number)[] = [];
  searchText: string = '';
  visibleIds = new Set<string | number>();

  ngOnChanges(changes: SimpleChanges): void {
    // Mirrors selectedItems into the mat-select value; an empty list clears it back to the placeholder
    if (changes['selectedItems']) {
      this.selectedValues = (this.selectedItems ?? []).map(item => item.id);
    }

    if (changes['options']) {
      this.updateVisible();
    }
  }

  get visibleCount(): number {
    return this.visibleIds.size;
  }

  // Text shown in the closed field: the first picked option, plus how many more
  get triggerText(): string {
    const picked = this.pickedOptions();
    if (picked.length === 0) {
      return '';
    }
    return picked.length === 1 ? picked[0].text : `${picked[0].text} (+${picked.length - 1} more)`;
  }

  isVisible(opt: Dropdown): boolean {
    return this.visibleIds.has(opt.id);
  }

  onValueChange(values: (string | number)[]): void {
    this.selectedValues = values ?? [];
    this.emit();
  }

  // Adds every visible, enabled option to the selection (respects the search box)
  selectAllVisible(): void {
    const toAdd = this.options
      .filter(o => !o.disabled && this.visibleIds.has(o.id))
      .map(o => o.id);
    this.selectedValues = Array.from(new Set([...this.selectedValues, ...toAdd]));
    this.emit();
  }

  clearSelection(): void {
    this.selectedValues = [];
    this.emit();
  }

  onPanelOpenedChange(opened: boolean): void {
    if (opened) {
      // Panel is created lazily, so defer focus until the input is in the DOM.
      setTimeout(() => this.searchInput?.nativeElement.focus(), 0);
    } else {
      // Defer the search reset until mat-select's close animation finishes.
      setTimeout(() => {
        this.searchText = '';
        this.updateVisible();
      }, 220);
    }
  }

  onSearchChange(): void {
    this.updateVisible();
  }

  // Keeps typed keys out of mat-select's typeahead; Escape still closes the panel.
  onSearchKeydown(event: KeyboardEvent): void {
    if (event.key !== 'Escape') {
      event.stopPropagation();
    }
  }

  clearSearch(): void {
    this.searchText = '';
    this.updateVisible();
    this.searchInput?.nativeElement.focus();
  }

  private pickedOptions(): Dropdown[] {
    const picked = new Set(this.selectedValues);
    return this.options.filter(o => picked.has(o.id));
  }

  private emit(): void {
    this.selectionChange.emit(this.pickedOptions());
  }

  private updateVisible(): void {
    const text = this.searchText.trim().toLowerCase();
    this.visibleIds = new Set(
      text
        ? this.options.filter(o => o.text.toLowerCase().includes(text)).map(o => o.id)
        : this.options.map(o => o.id)
    );
  }
}
