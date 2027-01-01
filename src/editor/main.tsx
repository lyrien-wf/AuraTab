import React from 'react';
import { createRoot } from 'react-dom/client';
import { ErrorBoundary } from '../ui/ErrorBoundary';
import EditorApp from './EditorApp';
import '../styles/global.css';

createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <ErrorBoundary title="书签编辑器出错了">
      <EditorApp />
    </ErrorBoundary>
  </React.StrictMode>,
);
