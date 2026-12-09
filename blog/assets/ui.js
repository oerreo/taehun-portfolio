(() => {
  const html = document.documentElement;
  const media = matchMedia('(prefers-color-scheme: dark)');
  const toggle = document.getElementById('theme-toggle');
  let stored = null;
  try { stored = localStorage.getItem('oerreo-theme'); } catch {}
  const paint = value => {
    html.dataset.theme = value;
    if (!toggle) return;
    const dark = value === 'dark';
    toggle.setAttribute('aria-pressed', String(dark));
    toggle.title = dark ? 'Switch to light mode' : 'Switch to dark mode';
  };
  paint(stored === 'light' || stored === 'dark' ? stored : (media.matches ? 'dark' : 'light'));
  toggle?.addEventListener('click', () => {
    stored = html.dataset.theme === 'dark' ? 'light' : 'dark';
    try { localStorage.setItem('oerreo-theme', stored); } catch {}
    paint(stored);
  });
  media.addEventListener?.('change', event => { if (!stored) paint(event.matches ? 'dark' : 'light'); });

  document.querySelectorAll('.prose pre').forEach(pre => {
    const code = pre.querySelector('code');
    if (!code) return;
    const wrapper = document.createElement('div');
    wrapper.className = 'code-card';
    const button = document.createElement('button');
    button.type = 'button';
    button.className = 'copy-code';
    button.textContent = 'Copy';
    button.setAttribute('aria-label','Copy code');
    pre.before(wrapper);
    wrapper.append(pre, button);
    pre.tabIndex=0;
    button.addEventListener('click', async () => {
      try { await navigator.clipboard.writeText(code.textContent); button.textContent='Copied'; }
      catch { button.textContent='Could not copy'; }
      setTimeout(() => { button.textContent='Copy'; },1600);
    });
  });

  const posts = document.getElementById('posts-panel');
  if (!posts) return;
  const params = new URLSearchParams(location.search);
  if (params.get('view') === 'about') {
    location.replace(document.querySelector('[data-tab="about"]').href);
    return;
  }
  const view = params.get('view') === 'series' ? 'series' : 'posts';
  for (const name of ['posts','series']) {
    document.getElementById(name+'-panel').hidden = name !== view;
    const link = document.querySelector('[data-tab="'+name+'"]');
    if (name === view) link.setAttribute('aria-current','page');
    else link.removeAttribute('aria-current');
  }
  if (view !== 'posts') return;
  const activeTag = params.get('tag') || '', series = params.get('series') || '';
  for (const a of document.querySelectorAll('[data-tag]')) {
    if (a.dataset.tag === activeTag && !series) a.setAttribute('aria-current','true');
    else a.removeAttribute('aria-current');
  }
  if (series || activeTag) {
    document.getElementById('filter-label').textContent = series || '#'+activeTag;
    document.getElementById('active-filter').hidden = false;
  }
  const search = document.getElementById('search'), status=document.getElementById('result-status');
  const norm = s=>s.normalize('NFC').toLocaleLowerCase('ko');
  const rows = [...document.querySelectorAll('.post-row')].map(node=>({node,tags:JSON.parse(node.dataset.tags),series:node.dataset.series,text:norm(node.textContent+' '+node.dataset.tags)}));
  function filter() {
    const query=norm(search.value.trim()).split(/\s+/).filter(Boolean);
    let count=0;
    for(const row of rows){
      const show=(!activeTag||row.tags.includes(activeTag))&&(!series||row.series===series)&&query.every(q=>row.text.includes(q));
      row.node.hidden=!show;
      if(show)count++;
    }
    document.getElementById('no-results').hidden=count!==0;
    status.textContent=count+' '+(count===1?'post':'posts');
  }
  search.addEventListener('input',filter);filter();
})();
