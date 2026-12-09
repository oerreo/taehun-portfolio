import { readFile, readdir, writeFile, mkdir, cp } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRenderer } from './render.mjs';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, '_blog_content');
const blog = path.join(root, 'blog');
const renderer = await createRenderer();
const readJson = async (f) => JSON.parse(await readFile(f, 'utf8'));
const input = await Promise.all((await readdir(path.join(src, 'posts'))).filter(f=>f.endsWith('.json')).map(f=>readJson(path.join(src,'posts',f))));
const media = await readJson(path.join(src,'media.json')).catch(e=>e.code==='ENOENT'?{}:Promise.reject(e));
const e = x => String(x??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const raw = s => { try { return decodeURIComponent(s).normalize('NFC'); } catch { return s; } };
const safeSegment = s => { const t=raw(String(s??'')); if(!t || t==='.' || t==='..' || /[\\/\x00-\x1f]/.test(t)) throw Error('Invalid post slug'); return t; };
const isoDate=s=>{ const x=String(s??''); if(!/^\d{4}-\d{2}-\d{2}/.test(x)||Number.isNaN(new Date(x.length===10?x+'T00:00:00+09:00':x).getTime())) throw Error('Invalid date: '+s); return x; };
const quality={media:new Set(),missingMedia:new Set(),rewritten:0,missingInternal:new Set(),empty:[]};
const isSemicon = p => p.series === 'Semicon Insights';
const semiconNumber = p => Number(p.issueNumber || String(p.title).match(/Semicon Insights\s*#(\d+)/i)?.[1] || 0);
function sortDate(p) {
  if (!isSemicon(p)) return new Date(p.date);
  if (p.issueDate) return new Date(p.issueDate);
  const printed = String(p.markdown || '').slice(0,380).match(/📅\s*(\d{4})[./-]\s*(\d{1,2})[./-]\s*(\d{1,2})/);
  if (!printed) return new Date(p.date);
  const [,y,m,d] = printed;
  const day = new Date(y+'-'+m.padStart(2,'0')+'-'+d.padStart(2,'0')+'T00:00:00+09:00');
  return Number.isNaN(day.getTime()) ? new Date(p.date) : day;
}
const all = input.map(p=>({...p,slug:safeSegment(p.slug),date:isoDate(p.date),tags:Array.from(new Set((p.tags??[]).filter(t=>typeof t==='string'&&t.trim()).map(t=>t.trim())))}))
  .sort((a,b)=>sortDate(b)-sortDate(a)||(isSemicon(a)&&isSemicon(b)?semiconNumber(b)-semiconNumber(a):0)||a.slug.localeCompare(b.slug));
const bySlug = new Map(all.map(p=>[p.slug,p]));
if (!all.length || bySlug.size!==all.length) throw Error('Empty archive or duplicate slugs');
const groups = new Map();
const tags = new Map();
for (const p of all) {
  if(p.series){if(!groups.has(p.series))groups.set(p.series,[]);groups.get(p.series).push(p);}
  for(const t of p.tags)tags.set(t,(tags.get(t)??0)+1);
  if(!p.markdown?.trim()&&!p.html?.trim())quality.empty.push(p.slug);
}
const dateText = d=>new Intl.DateTimeFormat('en-US',{year:'numeric',month:'long',day:'numeric',timeZone:'Asia/Seoul'}).format(new Date(d.length===10?d+'T00:00:00+09:00':d));
const slugUrl=p=>encodeURIComponent(p.slug);
const postHref=(p,base='')=>base+'post/'+slugUrl(p)+'/';
const seriesHref=(s,base='')=>base+'?series='+encodeURIComponent(s);
const tagHref=(s,base='')=>base+'?tag='+encodeURIComponent(s);
const siteUrl = 'https://oerreo.github.io/taehun-portfolio/';
const blogUrl = new URL('blog/', siteUrl).href;
const canonicalUrl = (route = '') => new URL(route, blogUrl).href;
const linkedinUrl = 'https://www.linkedin.com/in/taehun-ko-7113b5324/';
const githubUrl = 'https://github.com/oerreo';
const aboutHref = (base = '') => base + 'about/';
const blogUser='oerreo';
function rewrite(value,kind,base) {
  const v=String(value??'').trim();
  if(v.startsWith('#'))return v;
  if(/^\.?\/?media\/[A-Za-z0-9_.-]+$/.test(v))return base+v.replace(/^\.\//,'').replace(/^\//,'');
  const pmedia=media[v]??media[v.replace(/[?#].*$/,'')];
  if(pmedia&&/^media\/[A-Za-z0-9_.-]+$/.test(pmedia)){quality.media.add(pmedia);return base+pmedia;}
  try{const u=new URL(v,'https://velog.io/@oerreo/');
    if(u.hostname==='velog.velcdn.com'&&u.pathname.startsWith('/images/oerreo/')&&kind==='src') quality.missingMedia.add(u.pathname);
    if(u.hostname==='velog.io'||u.hostname==='alpha.velog.io'||u.hostname==='beta.velog.io'){
      const parts=u.pathname.split('/').filter(Boolean).map(raw);
      if(parts[0]==='@'+blogUser){
        if(parts[1]==='series'&&parts[2])return seriesHref(parts[2],base)+u.hash;
        if(!parts[1]||parts[1]==='posts')return base||'./';
        if(bySlug.has(parts[1])){quality.rewritten++;return postHref(bySlug.get(parts[1]),base)+u.hash;}
        if(parts.length===2)quality.missingInternal.add(parts[1]);
      }
    }
    return ['http:','https:','mailto:'].includes(u.protocol)?u.href:'';
  }catch{return '';}
}
const count=(n)=>new Intl.NumberFormat('en-US').format(n);
const css=base=>base+'assets/blog.css';
const logo=`<svg width="23" height="23" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"><path d="M3 10.5 12 3l9 7.5M5.5 9v11h13V9M10 20v-6h4v6"/></svg>`;
const switcher=`<button id="theme-toggle" type="button" aria-label="Dark mode" title="Switch to dark mode" aria-pressed="false"><svg class="moon" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><path d="M21 13a9 9 0 0 1-10-10 9 9 0 1 0 10 10Z"/></svg><svg class="sun" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.7" aria-hidden="true"><circle cx="12" cy="12" r="4"/><path d="M12 2v2m0 16v2M2 12h2m16 0h2M5 5l2 2m10 10 2 2M19 5l-2 2M7 17l-2 2"/></svg></button>`;
function shell({base='',route='',title,description='',content,math=false}) {
  const home=aboutHref(base);
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${e(title)} | oerreo's blog</title><meta name="description" content="${e(description)}">
<link rel="canonical" href="${e(canonicalUrl(route))}">
<script>try{const p=localStorage.getItem('oerreo-theme');document.documentElement.dataset.theme=p==='dark'||p==='light'?p:matchMedia('(prefers-color-scheme: dark)').matches?'dark':'light'}catch{}</script>
<link rel="stylesheet" href="${css(base)}">${math?`<link rel="stylesheet" href="${base}assets/katex/katex.min.css">`:''}
<script src="${base}assets/ui.js" defer></script></head>
<body><a class="skip" href="#main">Skip to content</a>
<header class="site-header"><div class="site-bar">
<a class="wordmark" href="${home}" aria-label="Home: About">${logo}<span>oerreo's blog</span></a><div class="site-actions"><a href="${base}../">Portfolio</a>${switcher}</div></div></header>
${content}
<footer class="site-footer"><a href="${home}">oerreo's blog</a></footer></body></html>\n`;
}
const plain = s=>String(s??'').replace(/^```[\s\S]*?^```/gm,' ').replace(/!?\[([^\]]*)\]\([^\n)]*\)/g,'$1').replace(/https?:\/\/\S+/g,' ').replace(/^\s*[>#*\-]+\s*/gm,'').replace(/\s+/g,' ').trim();
const description=p=>plain(p.description||p.excerpt||p.shortDescription||p.markdown||String(p.html??'').replace(/<[^>]+>/g,' ')).slice(0,190);
const postTags=(p,base)=>p.tags.length?`<ul class="tags" aria-label="Tags">${p.tags.map(t=>`<li><a href="${tagHref(t,base)}">${e(t)}</a></li>`).join('')}</ul>`:'';
const sideTags=Array.from(tags.entries()).sort((a,b)=>b[1]-a[1]||a[0].localeCompare(b[0],'ko'));
const covers = new Map();
for(const p of all)if(p.thumbnail)covers.set(p.slug,rewrite(p.thumbnail,'src',''));
const listMarkup=all.map(p=>{
  const cover=covers.get(p.slug);
  return `<article class="post-row" data-series="${e(p.series)}" data-tags="${e(JSON.stringify(p.tags))}">
${cover?`<a class="card-cover" href="${postHref(p)}" tabindex="-1" aria-hidden="true"><img src="${e(cover)}" alt="" loading="lazy" decoding="async"></a>`:''}
<h2><a href="${postHref(p)}">${e(p.title)}</a></h2>
${description(p)?`<p class="excerpt">${e(description(p))}</p>`:''}
<p class="post-date"><time lang="en" datetime="${e(p.date)}">${dateText(p.date)}</time>${p.series?` <span aria-hidden="true">·</span> <a href="${seriesHref(p.series)}">${e(p.series)}</a>`:''}</p>
</article>`;
}).join('\n');
const seriesMarkup=Array.from(groups).sort((a,b)=>b[1].length-a[1].length).map(([s,ps])=>`<a class="series-tile" href="${seriesHref(s)}"><strong>${e(s)}</strong><span>${count(ps.length)} ${ps.length===1?'post':'posts'}</span></a>`).join('');
const profileMarkup = (base = '') => `
<section class="profile"><div class="profile-top"><img class="avatar" src="${base}assets/avatar.webp" width="122" height="122" alt=""><div><h1>oerreo</h1><p>Semiconductors · FPGA · Digital Hardware Design</p></div></div>
<div class="profile-links"><a href="${base}../">Portfolio</a><a href="${linkedinUrl}">LinkedIn</a><a href="${githubUrl}">GitHub</a></div></section>`;
const tabs = (base, active) => {
  const current = name => active === name ? ' aria-current="page"' : '';
  return `<nav class="home-tabs" aria-label="Blog navigation"><a href="${base||'./'}" data-tab="posts"${current('posts')}>Posts</a><a href="${base}?view=series" data-tab="series"${current('series')}>Series</a><a href="${aboutHref(base)}" data-tab="about"${current('about')}>About</a></nav>`;
};
await writeFile(path.join(blog,'index.html'),shell({title:'Posts',description:'A technical blog on semiconductors, FPGAs, and digital hardware design.',content:`
<main id="main" class="blog-wrap blog-home">
${profileMarkup()}${tabs('', 'posts')}
<div id="posts-panel" class="feed">
<aside class="tag-list" aria-label="Tags"><h2>Tags</h2><a href="./" data-tag="" aria-current="true">All posts <span>(${count(all.length)})</span></a>
${sideTags.map(([t,n])=>`<a href="${tagHref(t)}" data-tag="${e(t)}">${e(t)} <span>(${count(n)})</span></a>`).join('')}</aside>
<div class="list-tools"><label for="search">Search posts</label><input id="search" type="search" placeholder="Enter a search term" autocomplete="off"></div>
<div id="active-filter" class="active-filter" hidden><span id="filter-label"></span> <a href="./">Clear filter</a></div>
<div id="post-list" lang="ko">${listMarkup}</div><p id="no-results" class="notice" hidden>No matching posts.</p><p id="result-status" class="visually-hidden" aria-live="polite"></p>
</div>
<section id="series-panel" aria-label="Series" class="series-grid" hidden>${seriesMarkup}</section>
</main>`}));
await mkdir(path.join(blog,'about'),{recursive:true});
await writeFile(path.join(blog,'about','index.html'),shell({base:'../',route:'about/',title:'About',description:'Taehun Ko is a digital hardware design engineer at BLUEDOT.',content:`
<main id="main" class="blog-wrap blog-home">
${profileMarkup('../')}${tabs('../', 'about')}
<section id="about-panel" class="about"><h2>About</h2><p>I'm Taehun Ko, a digital hardware design engineer at BLUEDOT, where I work on video codec hardware.</p><p>I write about the semiconductor industry, FPGA and RTL design, and what I'm learning along the way.</p></section>
</main>`}));
function addHeadings(markup) {
  const used=new Set(), toc=[];
  const html=markup.replace(/<h([1-6])([^>]*)>([\s\S]*?)<\/h\1>/g,(whole,l,attrs,body)=>{
    const level=Number(l);
    let text=body.replace(/<[^>]+>/g,'').replace(/&amp;/g,'&').replace(/&lt;/g,'<').replace(/&gt;/g,'>').replace(/&quot;/g,'"').replace(/&#39;|&#x27;/g,"'");
    let id=text.toLocaleLowerCase().normalize('NFC').replace(/[^\p{L}\p{N}\p{Emoji_Presentation}\s_-]/gu,'').trim().replace(/\s+/g,'-')||'section';
    const existing=attrs.match(/\bid="([^"]+)"/);
    if(existing)id=existing[1].replace(/&amp;/g,'&');
    const base=id;let i=2;while(used.has(id))id=base+'-'+i++;
    attrs=attrs.replace(/\s+id="[^"]*"/,'');
    used.add(id);toc.push({id,text,level});
    return `<h${Math.min(6,level+1)}${attrs} id="${e(id)}">${body}</h${Math.min(6,level+1)}>`;
  });
  return {html,toc};
}
function postSeries(p,base){
  if(!p.series)return '';
  const ps=[...groups.get(p.series)].reverse();
  if (isSemicon(p) && ps.every(x=>semiconNumber(x)>0)) ps.sort((a,b)=>semiconNumber(a)-semiconNumber(b));
  const i=ps.findIndex(x=>x.slug===p.slug);
  return `<section class="series-box" aria-label="Series"><h2><a href="${seriesHref(p.series,base)}">${e(p.series)}</a></h2><div class="series-meta">
<details><summary>View posts</summary><ol>${ps.map(x=>`<li><a${x.slug===p.slug?' aria-current="page"':''} href="${postHref(x,base)}">${e(x.title)}</a></li>`).join('')}</ol></details>
<span class="series-pages">${i+1}/${ps.length} ${ps[i-1]?`<a href="${postHref(ps[i-1],base)}" aria-label="Previous post in series">‹</a>`:''} ${ps[i+1]?`<a href="${postHref(ps[i+1],base)}" aria-label="Next post in series">›</a>`:''}</span></div></section>`;
}
for (const p of all) {
  const base='../../', f=path.join(blog,'post',p.slug,'index.html');
  await mkdir(path.dirname(f),{recursive:true});
  // Keep the title line in standalone briefing Markdown, but display it only once on the web page.
  const standaloneTitle = (p.title || '') + '\n';
  const body = p.issueNumber && p.markdown?.startsWith(standaloneTitle)
    ? p.markdown.slice(standaloneTitle.length).trimStart()
    : p.markdown;
  const actual=body?.trim()?renderer.render(body,{rewriteUrl:(url,kind)=>rewrite(url,kind,base)}):'';
  const {html,toc}=addHeadings(actual);
  const math=html.includes('class="katex');
  const cover=p.thumbnail?rewrite(p.thumbnail,'src',base):'';
  const article=`<main id="main" class="blog-wrap article-wrap"><article>
<header class="article-header"><h1 lang="ko">${e(p.title)}</h1><div class="article-meta"><a href="${base}">oerreo</a><span aria-hidden="true">·</span><time lang="en" datetime="${e(p.date)}">${dateText(p.date)}</time></div>
${postTags(p,base)}</header>${postSeries(p,base)}
${cover?`<img class="article-cover" src="${e(cover)}" alt="" decoding="async">`:''}
${toc.length>1?`<aside class="toc"><details><summary>Table of contents</summary><ul>${toc.filter(t=>t.level<4).map(t=>`<li data-level="${t.level}"><a href="#${encodeURIComponent(t.id)}">${e(t.text)}</a></li>`).join('')}</ul></details></aside>`:''}
<div class="prose" lang="ko">${html||`<p class="notice">This post is unavailable.</p>`}</div>
<footer class="post-footer"><a href="${base}">← All posts</a></footer>
</article></main>`;
  await writeFile(f,shell({base,route:postHref(p),title:p.title,description:description(p),content:article,math}).replace(/[ \t]+$/gm, spaces=>spaces.replace(/ /g,'&#32;').replace(/\t/g,'&#9;')));
}
const sitemapUrls = [siteUrl, canonicalUrl(), canonicalUrl('about/'), ...all.map(p=>canonicalUrl(postHref(p)))];
await writeFile(path.join(root,'sitemap.xml'), `<?xml version="1.0" encoding="UTF-8"?>
<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">
${sitemapUrls.map(url=>`  <url><loc>${e(url)}</loc></url>`).join('\n')}
</urlset>
`);
const katex=path.join(root,'node_modules','katex','dist');
const katexOut=path.join(blog,'assets','katex');
await mkdir(path.join(katexOut,'fonts'),{recursive:true});
const katexCss=(await readFile(path.join(katex,'katex.min.css'),'utf8')).replace(/,url\(fonts\/[^)]+?\.(?:woff|ttf)\) format\("[^"]+"\)/g,'');
await writeFile(path.join(katexOut,'katex.min.css'),katexCss);
await cp(path.join(katex,'..','LICENSE'),path.join(katexOut,'LICENSE.txt'));
for(const f of await readdir(path.join(katex,'fonts')))if(f.endsWith('.woff2'))await cp(path.join(katex,'fonts',f),path.join(katexOut,'fonts',f));
console.log(JSON.stringify({posts:all.length,series:groups.size,tags:tags.size,rewrittenInternalLinks:quality.rewritten,unmatchedOriginalLinks:[...quality.missingInternal],localizedMedia:quality.media.size,externalVelogMedia:quality.missingMedia.size,empty:quality.empty},null,2));
if(quality.empty.length)process.exitCode=1;
