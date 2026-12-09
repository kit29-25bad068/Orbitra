import React from 'react';
import ReactDOM from 'react-dom/client';
import { AuthProvider } from '@orbitra/authentication';
import { I18nProvider } from '@orbitra/shared-ui';
import '@orbitra/shared-ui/styles.css';
import { App } from './App.js';

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <I18nProvider>
      <AuthProvider>
        <App />
      </AuthProvider>
    </I18nProvider>
  </React.StrictMode>
);
