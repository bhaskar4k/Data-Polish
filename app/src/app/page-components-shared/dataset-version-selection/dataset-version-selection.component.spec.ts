import { ComponentFixture, TestBed } from '@angular/core/testing';

import { DatasetVersionSelectionComponent } from './dataset-version-selection.component';

describe('DatasetVersionSelectionComponent', () => {
  let component: DatasetVersionSelectionComponent;
  let fixture: ComponentFixture<DatasetVersionSelectionComponent>;

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [DatasetVersionSelectionComponent]
    })
    .compileComponents();

    fixture = TestBed.createComponent(DatasetVersionSelectionComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });
});
