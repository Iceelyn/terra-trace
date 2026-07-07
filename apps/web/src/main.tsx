/// <reference types="vite-plugin-pwa/client" />
import React from 'react';
import ReactDOM from 'react-dom/client';
import { RouterProvider, createBrowserRouter } from 'react-router-dom';
import { registerSW } from 'virtual:pwa-register';
import { App, RequireAuth } from './App';
import { Admin } from './pages/Admin';
import { Capture } from './pages/Capture';
import { Certificate } from './pages/Certificate';
import { Login } from './pages/Login';
import { LotDetailPage } from './pages/LotDetail';
import { Lots } from './pages/Lots';
import { Sync } from './pages/Sync';
import './styles.css';

registerSW({ immediate: true });

const router = createBrowserRouter([
  { path: '/login', element: <Login /> },
  { path: '/c/:token', element: <Certificate /> },
  {
    path: '/',
    element: (
      <RequireAuth>
        <App />
      </RequireAuth>
    ),
    children: [
      { index: true, element: <Lots /> },
      { path: 'lots/:id', element: <LotDetailPage /> },
      { path: 'capture', element: <Capture /> },
      { path: 'sync', element: <Sync /> },
      { path: 'admin', element: <Admin /> },
    ],
  },
]);

ReactDOM.createRoot(document.getElementById('root')!).render(
  <React.StrictMode>
    <RouterProvider router={router} />
  </React.StrictMode>,
);
