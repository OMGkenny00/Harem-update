import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { startDiagnostics } from './engine/diagnostics';
import { markSubsystemInitialized } from './engine/buildIdentity';
import './index.css';

startDiagnostics();
markSubsystemInitialized('diagnostics');
createRoot(document.getElementById('root')!).render(<App />);
