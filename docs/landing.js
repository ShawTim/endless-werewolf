// Keep pre-launch language, reader and replay links working on static hosts.
// Relative to this script so a standalone build need not live at the domain root.
(() => {
  const base = new URL('.', document.currentScript.src);
  function route() {
    const { searchParams, hash } = new URL(location.href);
    const onEnglishPage = document.documentElement.lang === 'en';
    const english = searchParams.has('lang') ? searchParams.get('lang') === 'en' : onEnglishPage;
    let path;
    if (searchParams.has('game')) path = '2d.html';
    else if (/^#(?:home|archive|library|watch|models)(?:\/|$)/.test(hash)) path = 'observatory.html';
    else if (/^#(?:isolation|arenas|excerpt|architecture|cast)$/.test(hash)) path = 'framework.html';
    else if (english !== onEnglishPage || searchParams.has('lang')) {
      path = english ? 'en/' : './';
      searchParams.delete('lang');
    } else return;
    if (english && path.endsWith('.html')) searchParams.set('lang', 'en');
    const target = new URL(path, base);
    target.search = searchParams.toString();
    target.hash = hash === '#archive' ? '#library' : hash;
    location.replace(target.href);
  }
  route();
  window.addEventListener('hashchange', route);
})();
