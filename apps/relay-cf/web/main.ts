/** Client entry point. */
/* eslint-disable import/no-unassigned-import -- a custom element registers itself as a
   side effect of being imported; there is no export to assign. */
import 'ranui/theme-switch'; // registers <r-theme-switch>
import 'ranui/button'; // registers <r-button>
import 'ranui/icon'; // registers <r-icon> (GitHub mark in the top bar)
import 'ranui/select'; // registers <r-select> / <r-option>
import 'ranui/message'; // registers <r-message>
import { initTheme } from 'ranui/theme';
import './style.css';
import { mountApp } from './app.ts';

initTheme(); // restore the persisted light / dark / system choice
mountApp();

// PWA: installable to the home screen, and opens offline
if ('serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js').catch(() => {});
}
