import { Injectable, computed, signal } from '@angular/core';

// Counts the API calls in flight; the page loader shows while at least one is running,
// so parallel calls keep it on until the last one ends.
@Injectable({
    providedIn: 'root'
})
export class LoaderService {
    private readonly pendingCount = signal(0);

    readonly IsLoading = computed(() => this.pendingCount() > 0);

    Start(): void {
        this.pendingCount.update(count => count + 1);
    }

    Stop(): void {
        this.pendingCount.update(count => Math.max(0, count - 1));
    }
}
