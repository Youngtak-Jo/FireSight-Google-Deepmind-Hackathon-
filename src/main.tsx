import {createRoot} from 'react-dom/client';
import App from './App.tsx';
import { CamPage } from './components/CamPage.tsx';
import { CrewPage } from './components/CrewPage.tsx';
import { VehicleSheet } from './components/VehicleSheet.tsx';
import './index.css';

// /cam — 웨어러블캠·현장영상 담당 휴대폰에서 여는 영상 연결 페이지
// /crew — 진입 대원 개인 휴대폰 위치 추적 페이지 (RIT)
const path = window.location.pathname;
createRoot(document.getElementById('root')!).render(path.startsWith('/cam') ? <CamPage /> : path.startsWith('/crew') ? <CrewPage /> : path.startsWith('/vehicles') ? <VehicleSheet /> : <App />);

// 통신 두절 대비: 앱 화면과 마지막 사건 상태를 저장해 두는 서비스워커 (localhost 또는 https에서만 동작)
if ('serviceWorker' in navigator && (window.isSecureContext || location.hostname === 'localhost')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('/mdt-sw.js').catch(() => undefined);
  });
}
