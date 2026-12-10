import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { RouterProvider } from '@tanstack/react-router';
import { router } from './router.ts';
import '../styles/index.css';
import { startTheme } from '../features/settings/index.ts';
import { initLang } from '../data/lang.ts';
import { installCrashHandlers } from '../data/crashes.ts';
import { startWorker } from '../data/updates.ts';
import { installNativeApp } from '../data/native.ts';
import { CrashBar } from '../ui/CrashBar.tsx';
import { RootErrorBoundary } from '../ui/RootErrorBoundary.tsx';
import { ConfirmHost } from '../ui/confirm.tsx';
import { UpdateBar } from '../ui/UpdateBar.tsx';

installCrashHandlers(); // first of all: an error from here on is recorded, not lost
startTheme(); // before anything is drawn by React: paint the stored theme and follow the phone's setting

// The chosen language's text is fetched first (at once for English), so the first screen is not drawn in English and then redrawn.
const root = document.getElementById('root');
if (root) {
  void initLang().then(() => {
    createRoot(root).render(
      <StrictMode>
        <RootErrorBoundary>
          <RouterProvider router={router} />
          <CrashBar />
          <UpdateBar />
          <ConfirmHost />
        </RootErrorBoundary>
      </StrictMode>,
    );
  });
}

// Inside the Android app: Android's Back closes an open dialog first.
installNativeApp();

// Offline support. The app works without it, just not without a connection. A newer version taking over is offered as a reload.
if (import.meta.env.PROD) startWorker(`${import.meta.env.BASE_URL}sw.js`);
