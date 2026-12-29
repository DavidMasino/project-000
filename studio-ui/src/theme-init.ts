// Classic script, run before first paint so the saved theme and layout never flash. Must stay free of module syntax.
(() => {
  const { dataset } = document.documentElement;
  dataset.theme = 'light';
  dataset.dev = 'false';
  dataset.rail = 'open';
  dataset.insp = 'closed';
  try {
    if (matchMedia('(prefers-color-scheme: dark)').matches) dataset.theme = 'dark';
    const restore = (key: 'theme' | 'dev' | 'rail' | 'insp', storageKey: string, allowed: string[]) => {
      const saved = localStorage.getItem(storageKey);
      if (saved !== null && allowed.includes(saved)) dataset[key] = saved;
    };
    restore('theme', 'p000-theme', ['light', 'dark']);
    restore('dev', 'p000-dev', ['true', 'false']);
    restore('rail', 'p000-rail', ['open', 'closed']);
    restore('insp', 'p000-insp', ['open', 'closed']);
  } catch {
    // Storage is blocked: the defaults above stand.
  }
})();
