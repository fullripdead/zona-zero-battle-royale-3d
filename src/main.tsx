import { createRoot } from 'react-dom/client';
import App from './App.tsx';
import './index.css';

// Remove service workers e caches antigos que podiam prender o APK, o app de PC e o
// navegador em uma versão velha do jogo (sem o servidor online, por exemplo).
if ('serviceWorker' in navigator) {
  navigator.serviceWorker
    .getRegistrations()
    .then((regs) => regs.forEach((r) => void r.unregister()))
    .catch(() => {});
}
if (typeof caches !== 'undefined') {
  caches
    .keys()
    .then((keys) => Promise.all(keys.map((k) => caches.delete(k))))
    .catch(() => {});
}

createRoot(document.getElementById('root')!).render(<App />);
