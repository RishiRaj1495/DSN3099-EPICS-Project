// Lazy loading of third-party scripts and styles (TensorFlow.js, jsQR, Leaflet) with caching.
const cache = new Map();

export function loadScript(src) {
  if (cache.has(src)) return cache.get(src);
  const p = new Promise((resolve, reject) => {
    const s = document.createElement('script');
    s.src = src;
    s.async = true;
    s.crossOrigin = 'anonymous';
    s.onload = () => resolve();
    s.onerror = () => {
      cache.delete(src);
      s.remove();
      reject(new Error('Could not load ' + src));
    };
    document.head.appendChild(s);
  });
  cache.set(src, p);
  return p;
}

export function loadStyle(href) {
  if (cache.has(href)) return cache.get(href);
  const p = new Promise((resolve, reject) => {
    const l = document.createElement('link');
    l.rel = 'stylesheet';
    l.href = href;
    l.crossOrigin = 'anonymous';
    l.onload = () => resolve();
    l.onerror = () => {
      cache.delete(href);
      l.remove();
      reject(new Error('Could not load ' + href));
    };
    document.head.appendChild(l);
  });
  cache.set(href, p);
  return p;
}
