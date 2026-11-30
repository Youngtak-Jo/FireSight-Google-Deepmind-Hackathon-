import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import './index.css';

createRoot(document.getElementById('root')!).render(<App />);

// 통신 두절 대비: 앱 화면과 마지막 사건 상태를 저장해 두는 서비스워커 (localhost 또는 https에서만 동작)
if ('serviceWorker' in navigator && (window.isSecureContext || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/mdt-sw.js').catch(() => undefined);
  });
}
