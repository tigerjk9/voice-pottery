// 목소리 항아리 시작점: 화면을 켜고, 오프라인용 서비스 워커를 등록한다(?nosw 로 끌 수 있음).
import { start } from './app.js';

start();

if ('serviceWorker' in navigator && !new URLSearchParams(location.search).has('nosw')) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register('./sw.js').catch(() => { /* 오프라인 저장만 안 될 뿐, 앱은 돈다 */ });
  });
}
