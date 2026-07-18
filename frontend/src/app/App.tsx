import { lazy, Suspense } from 'react';
import { BrowserRouter } from 'react-router-dom';
import { RouteSkeleton } from './PageSkeleton';

const AuthenticatedApp = lazy(() => import('./AuthenticatedApp'));

export default function App() {
  return (
    <BrowserRouter>
      <Suspense fallback={<RouteSkeleton />}>
        <AuthenticatedApp />
      </Suspense>
    </BrowserRouter>
  );
}
