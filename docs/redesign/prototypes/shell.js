// Shared prototype shell: icon sprite, sidebar, top bar.
const ICONS={
home:'<path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z"/>',
film:'<rect x="3" y="3" width="18" height="18" rx="2"/><path d="M7 3v18M17 3v18M3 8h4M17 8h4M3 16h4M17 16h4M3 12h18"/>',
music:'<path d="M9 18V5l12-2v13"/><circle cx="6" cy="18" r="3"/><circle cx="18" cy="16" r="3"/>',
book:'<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
cal:'<rect x="3" y="4" width="18" height="18" rx="2"/><path d="M16 2v4M8 2v4M3 10h18"/>',
req:'<path d="M12 8v4l3 2"/><circle cx="12" cy="12" r="9"/>',
room:'<rect x="3" y="4" width="18" height="12" rx="2"/><path d="M8 20h8M12 16v4"/>',
inbox:'<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13l3.5 7v6a2 2 0 0 1-2 2H4a2 2 0 0 1-2-2v-6z"/>',
db:'<ellipse cx="12" cy="5" rx="9" ry="3"/><path d="M3 5v14c0 1.7 4 3 9 3s9-1.3 9-3V5M3 12c0 1.7 4 3 9 3s9-1.3 9-3"/>',
server:'<rect x="2" y="3" width="20" height="8" rx="2"/><rect x="2" y="13" width="20" height="8" rx="2"/><path d="M6 7h.01M6 17h.01"/>',
search:'<circle cx="11" cy="11" r="7"/><path d="m21 21-4.3-4.3"/>',
tag:'<path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z"/><path d="M7.5 7.5h.01"/>',
users:'<path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"/><circle cx="9" cy="7" r="4"/><path d="M22 21v-2a4 4 0 0 0-3-3.9M16 3.1a4 4 0 0 1 0 7.8"/>',
back:'<path d="m15 18-6-6 6-6"/>',
play:'<path class="fill" d="M7 4.5v15a1 1 0 0 0 1.5.86l12.5-7.5a1 1 0 0 0 0-1.72L8.5 3.64A1 1 0 0 0 7 4.5z"/>',
pause:'<path class="fill" d="M6 4h4v16H6zM14 4h4v16h-4z"/>',
plus:'<path d="M12 5v14M5 12h14"/>',check:'<path d="M20 6 9 17l-5-5"/>',
trailer:'<rect x="2" y="5" width="15" height="14" rx="2"/><path d="m17 10 5-3v10l-5-3"/>',
more:'<circle cx="5" cy="12" r="1"/><circle cx="12" cy="12" r="1"/><circle cx="19" cy="12" r="1"/>',
down:'<path d="M12 4v12M6 10l6 6 6-6M5 20h14"/>',clock:'<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>',
audio:'<path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
cc:'<rect x="2" y="5" width="20" height="14" rx="2"/><path d="M10 10.5a2 2 0 1 0 0 3M17 10.5a2 2 0 1 0 0 3"/>',
star:'<path class="fill" d="m12 2 3.1 6.3 6.9 1-5 4.9 1.2 6.8L12 17.8 5.8 21l1.2-6.8-5-4.9 6.9-1z"/>',
cloud:'<path d="M7 18a5 5 0 1 1 .9-9.9A6 6 0 0 1 19 9a4.5 4.5 0 0 1-.5 9z"/>',
ext:'<path d="M15 3h6v6M10 14 21 3M18 13v6a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V8a2 2 0 0 1 2-2h6"/>',
copy:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
tvs:'<rect x="2" y="7" width="20" height="14" rx="2"/><path d="m17 2-5 5-5-5"/>',
bell:'<path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
bellf:'<path class="fill" d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9"/><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0"/>',
x:'<path d="M18 6 6 18M6 6l12 12"/>',
retry:'<path d="M3 12a9 9 0 0 1 15-6.7L21 8"/><path d="M21 3v5h-5"/><path d="M21 12a9 9 0 0 1-15 6.7L3 16"/><path d="M3 21v-5h5"/>',
alert:'<circle cx="12" cy="12" r="9"/><path d="M12 8v4M12 16h.01"/>',
chev:'<path d="m9 18 6-6-6-6"/>',
bookmark:'<path d="M19 21 12 16 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
bookmarkf:'<path class="fill" d="M19 21 12 16 5 21V5a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2z"/>',
checkf:'<circle class="fill" cx="12" cy="12" r="10"/><path d="m8 12 3 3 5-6" stroke="var(--ground)" stroke-width="2.4"/>',
checkc:'<circle cx="12" cy="12" r="9"/><path d="m8 12 3 3 5-6"/>',
info:'<circle cx="12" cy="12" r="9"/><path d="M12 16v-4M12 8h.01"/>',
globe:'<circle cx="12" cy="12" r="9"/><path d="M3 12h18M12 3a14 14 0 0 1 0 18M12 3a14 14 0 0 0 0 18"/>',
trash:'<path d="M3 6h18M8 6V4h8v2M6 6l1 14h10l1-14"/>',
eye:'<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12z"/><circle cx="12" cy="12" r="3"/>',chevd:'<path d="m6 9 6 6 6-6"/>',
skip:'<path d="m5 4 10 8-10 8z"/><path d="M19 5v14"/>',
r10:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',f10:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
vol:'<path d="M11 5 6 9H2v6h4l5 4zM15.5 8.5a5 5 0 0 1 0 7M19 5a10 10 0 0 1 0 14"/>',
full:'<path d="M8 3H5a2 2 0 0 0-2 2v3M21 8V5a2 2 0 0 0-2-2h-3M3 16v3a2 2 0 0 0 2 2h3M16 21h3a2 2 0 0 0 2-2v-3"/>',
pip:'<rect x="2" y="4" width="20" height="16" rx="2"/><rect x="12" y="11" width="7" height="6" rx="1"/>',
next:'<path d="m5 4 10 8-10 8z"/><path d="M19 5v14"/>',
list:'<path d="M8 6h13M8 12h13M8 18h13M3 6h.01M3 12h.01M3 18h.01"/>',
gear:'<circle cx="12" cy="12" r="3"/><path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06A1.65 1.65 0 0 0 4.68 15a1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06A1.65 1.65 0 0 0 9 4.68a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06A1.65 1.65 0 0 0 19.4 9a1.65 1.65 0 0 0 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1z"/>',
};
window.ico=(id,cls='')=>`<svg viewBox="0 0 24 24" class="${cls}">${ICONS[id]||''}</svg>`;
window.img=(p,size='w342')=>p?`https://image.tmdb.org/t/p/${size}${p}`:'';
window.T=id=>DATA.titles.find(t=>t.id===id);
// prototype routing: series open the series page (the one sample series), films the title page; Succession is the not-in-library sample
window.href=t=>t.type==='tv'?(t.id===76331?'get.html':'series.html'):'title.html';
function shell(active,{solid=false,back=false,lead=''}={}){
  const a=k=>k===active?' aria-current="page"':'';
  document.body.insertAdjacentHTML('afterbegin',`
<nav class="rail" aria-label="主导航">
  <div class="brand"><svg viewBox="0 0 28 28"><rect x="1" y="1" width="26" height="26" rx="7" fill="var(--brand)"/><path d="M8 9.5 20 14 8 18.5z" fill="var(--brand-ink)"/></svg>Airkino</div>
  <div class="nav">
    <a href="home.html"${a('home')}>${ico('home')}<span>首页</span></a>
    <a href="library.html"${a('video')}>${ico('film')}<span>影视</span></a>
    <a href="#"${a('music')}>${ico('music')}<span>音乐</span></a>
    <a href="#"${a('books')}>${ico('book')}<span>书</span></a>
    <div class="group mine">我的</div>
    <a href="#" class="mine sm">${ico('cal')}<span>日历</span></a>
    <a href="#" class="mine sm">${ico('req')}<span>我的请求</span></a>
    <div class="group admin">管理</div>
    <a href="#" class="admin sm">${ico('room')}<span>总览</span></a>
    <a href="#" class="admin sm">${ico('inbox')}<span>请求审批</span><em class="count num">3</em></a>
    <a href="#" class="admin sm">${ico('db')}<span>存储</span></a>
    <a href="#" class="admin sm">${ico('server')}<span>下载节点</span></a>
    <a href="#" class="admin sm">${ico('search')}<span>索引器</span></a>
    <a href="#" class="admin sm">${ico('tag')}<span>元数据源</span></a>
    <a href="#" class="admin sm">${ico('users')}<span>用户</span></a>
  </div>
  <div class="me"><b>S</b>saltbo</div>
</nav>
<header class="top${solid?' solid':''}">
  ${back?`<a class="round" href="javascript:history.back()" aria-label="返回">${ico('back')}</a>`:''}${lead}
  <div class="pill search">${ico('search')}<span>搜索影视、音乐、书、影人</span><kbd>⌘K</kbd></div>
  <button class="pill activity" id="actb" aria-label="活动：1 个下载中" aria-expanded="false"><span class="dot"></span>1 个下载中</button>
</header>
<div class="actpanel" id="actp" hidden></div>`);
  const ap=document.getElementById('actp'),ab=document.getElementById('actb')
  const row=(id,t,sub,right,bar)=>{const x=T(id);return `<a class="arow" href="${href(x)}"><img src="${img(x.poster,'w92')}" alt=""><div><b>${x.title}${t?` <span>${t}</span>`:''}</b><small>${sub}</small>${bar!=null?`<div class="abar"><i style="width:${bar}%"></i></div>`:''}</div>${right}</a>`}
  ap.innerHTML=`<div class="ah">活动</div>
   ${row(872585,'','正在入库 · 62% · 约 9 分钟',`<span class="abtn">${ico('play')}立即播放</span>`,62)}
   ${row(95396,'第 2 季 · 第 7–10 集','排队中 · 前面还有 1 个','',null)}
   <div class="ah sm">需要处理</div>
   ${row(467244,'','没有找到合适的资源 · 会每天自动再找',`<span class="abtn q">${ico('retry')}现在重试</span>`,null)}
   <a class="afoot" href="activity.html">查看全部活动</a>`
  ab.onclick=()=>{ap.hidden=!ap.hidden;ab.setAttribute('aria-expanded',!ap.hidden)}
  if(new URLSearchParams(location.search).get('activity'))ap.hidden=false
}
window.shell=shell;
