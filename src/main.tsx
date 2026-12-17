import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { startDiagnostics } from './engine/diagnostics';
import './index.css';

startDiagnostics();
createRoot(document.getElementById('root')!).render(<App />);
