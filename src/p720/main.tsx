import React from 'react';
import ReactDOM from 'react-dom/client';
import App from './App';
import './styles/p720.css';

if (typeof window !== 'undefined' && 'serviceWorker' in navigator) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/720pgc/sw.js', { scope: '/720pgc/' }).catch(() => {
      // Ignore SW registration failure on unsupported/non-HTTPS environments
    });
  });
}

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <App />
  </React.StrictMode>,
);
