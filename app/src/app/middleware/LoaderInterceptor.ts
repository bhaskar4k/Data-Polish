import { HttpContext, HttpContextToken, HttpInterceptorFn } from '@angular/common/http';
import { inject } from '@angular/core';
import { finalize } from 'rxjs';
import { LoaderService } from '../services/loader.service';

// Set on a request that must not show the page loader (background polling, upload chunks)
export const SkipPageLoader = new HttpContextToken<boolean>(() => false);

// Request context that skips the page loader
export const SkipPageLoaderContext = (): HttpContext => new HttpContext().set(SkipPageLoader, true);

// Shows the page loader for every API call, until it succeeds, fails or is cancelled
export const LoaderInterceptor: HttpInterceptorFn = (req, next) => {
  if (req.context.get(SkipPageLoader)) {
    return next(req);
  }

  const loader = inject(LoaderService);
  loader.Start();

  return next(req).pipe(finalize(() => loader.Stop()));
};
