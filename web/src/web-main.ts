import './app/styles.css';
import { webHost } from './app/host';
import { mountApp } from './app/ui';

mountApp(document.getElementById('app')!, webHost());
