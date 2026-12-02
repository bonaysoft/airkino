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
layers:'<path d="m12 2 10 5-10 5L2 7z"/><path d="m2 17 10 5 10-5M2 12l10 5 10-5"/>',
sparkle:'<path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z"/>',
grip:'<circle cx="9" cy="6" r="1"/><circle cx="15" cy="6" r="1"/><circle cx="9" cy="12" r="1"/><circle cx="15" cy="12" r="1"/><circle cx="9" cy="18" r="1"/><circle cx="15" cy="18" r="1"/>',
shuffle:'<path d="M16 3h5v5M4 20 21 3M21 16v5h-5M15 15l6 6M4 4l5 5"/>',
listplus:'<path d="M11 12H3M16 6H3M16 18H3M18 9v6M21 12h-6"/>',
copy2:'<rect x="9" y="9" width="13" height="13" rx="2"/><path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1"/>',
key:'<circle cx="7.5" cy="15.5" r="5.5"/><path d="m21 2-9.6 9.6M15.5 7.5l3 3L22 7l-3-3"/>',
user:'<circle cx="12" cy="8" r="4"/><path d="M4 21a8 8 0 0 1 16 0"/>',
import:'<path d="M12 3v12M6 9l6 6 6-6M5 21h14"/>',
link:'<path d="M10 13a5 5 0 0 0 7.5.5l3-3a5 5 0 0 0-7-7l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.5-.5l-3 3a5 5 0 0 0 7 7l1.7-1.7"/>',
grid4:'<rect x="3" y="3" width="7" height="7" rx="1.5"/><rect x="14" y="3" width="7" height="7" rx="1.5"/><rect x="3" y="14" width="7" height="7" rx="1.5"/><rect x="14" y="14" width="7" height="7" rx="1.5"/>',
heart:'<path d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>',
heartf:'<path class="fill" d="M19 14c1.5-1.5 3-3.2 3-5.5A5.5 5.5 0 0 0 16.5 3c-1.8 0-3 .5-4.5 2-1.5-1.5-2.7-2-4.5-2A5.5 5.5 0 0 0 2 8.5c0 2.3 1.5 4 3 5.5l7 7z"/>',
prev:'<path d="m19 20-10-8 10-8z"/><path d="M5 19V5"/>',
queue:'<path d="M3 6h13M3 12h13M3 18h9M17 15v6l5-3z"/>',
bookopen:'<path d="M2 4h6a4 4 0 0 1 4 4v13a3 3 0 0 0-3-3H2zM22 4h-6a4 4 0 0 0-4 4v13a3 3 0 0 1 3-3h7z"/>',
headphones:'<path d="M3 18v-6a9 9 0 0 1 18 0v6"/><path d="M21 19a2 2 0 0 1-2 2h-1v-6h3zM3 19a2 2 0 0 0 2 2h1v-6H3z"/>',
back15:'<path d="M3 12a9 9 0 1 0 3-6.7L3 8"/><path d="M3 3v5h5"/>',
fwd30:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
moon:'<path d="M21 12.8A9 9 0 1 1 11.2 3a7 7 0 0 0 9.8 9.8z"/>',
refresh:'<path d="M21 12a9 9 0 1 1-3-6.7L21 8"/><path d="M21 3v5h-5"/>',
edit:'<path d="M12 20h9"/><path d="M16.5 3.5a2.1 2.1 0 0 1 3 3L7 19l-4 1 1-4z"/>',
terminal:'<path d="m4 17 6-6-6-6M12 19h8"/>',
file:'<path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><path d="M14 2v6h6"/>',
gdrive:'<path d="M8 3h8l6 11-4 7H6l-4-7z"/><path d="M8 3l6 11M16 3 10 14M2 14h20"/>',
onedrive:'<path d="M7 18a5 5 0 0 1-.7-9.95A6 6 0 0 1 17.6 7 4.5 4.5 0 0 1 18 18z"/>',
bucket:'<path d="M4 6h16l-2 14H6z"/><ellipse cx="12" cy="6" rx="8" ry="2.5"/>',
box:'<path d="M21 8 12 3 3 8v8l9 5 9-5z"/><path d="m3 8 9 5 9-5M12 13v8"/>',
cpu:'<rect x="5" y="5" width="14" height="14" rx="2"/><rect x="9" y="9" width="6" height="6"/><path d="M9 2v3M15 2v3M9 19v3M15 19v3M2 9h3M2 15h3M19 9h3M19 15h3"/>',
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
// library state of a title in the sample data, and a poster with its state tag and hover action
window.STATE=Object.assign({},...[976893,693134,792307,915935,758866,496243,843,144,11779,95396,136315,126308,87108,209867,85937,129,372058].map(i=>({[i]:'in'})),{655:'dl',872585:'dl',265297:'req',467244:'req',94605:'req'})
// save marks: want to watch / watched (watched implies saved)
window.COL=id=>DATA.collections.find(c=>c.id===id)
// library state of collection parts in the sample (Dune 2 in library, Dune 3 unreleased)
Object.assign(window,{PART:{438631:'none',693134:'in',1170608:'soon'}})
window.cover=(mbid,s=500)=>`https://coverartarchive.org/release-group/${mbid}/front-${s}`
window.bcover=(id,s='L')=>`https://covers.openlibrary.org/b/id/${id}-${s}.jpg`
// persistent mini player for music pages
window.nowPlaying=()=>{const a=DATA.albums[0],tr=DATA.okc_tracks[1];document.body.insertAdjacentHTML('beforeend',`<div class="mini"><img src="${cover(a.id,250)}" alt=""><div class="mt"><b>${tr.title}</b><small>${a.artist} · ${a.title}</small></div><div class="mc"><button aria-label="上一首">${ico('prev')}</button><button class="pp" aria-label="暂停">${ico('pause')}</button><button aria-label="下一首">${ico('next')}</button></div><div class="ms"><span class="num">2:14</span><div class="mbar"><i style="width:35%"></i></div><span class="num">6:23</span></div><div class="mr"><button aria-label="喜欢">${ico('heartf')}</button><button aria-label="播放队列">${ico('queue')}</button><button aria-label="音量">${ico('vol')}</button></div></div>`);document.body.classList.add('has-mini')}
// audiobook mini player
window.nowListening=()=>{const b=DATA.books[0];document.body.insertAdjacentHTML('beforeend',`<div class="mini"><img src="${bcover(b.cover,'M')}" alt="" style="width:40px;height:56px;border-radius:5px"><div class="mt"><b>第 12 章 · 红岸之一</b><small>${b.title} · 有声书 · 剩 9 小时 12 分</small></div><div class="mc"><button aria-label="后退 15 秒">${ico('back15')}</button><button class="pp" aria-label="暂停">${ico('pause')}</button><button aria-label="前进 30 秒">${ico('fwd30')}</button></div><div class="ms"><span class="num">12:40</span><div class="mbar"><i style="width:38%"></i></div><span class="num">33:05</span></div><div class="mr"><button aria-label="播放速度" style="width:auto;padding:0 10px;font-weight:700;font-size:13px">1.25×</button><button aria-label="定时关闭">${ico('moon')}</button><button aria-label="章节">${ico('list')}</button></div></div>`);document.body.classList.add('has-mini')}
// admin page header with in-page tabs
window.adminLead=(title,tabs,cur)=>`<div class="lead"><h1>${title}</h1><nav class="tabs">${tabs.map(([k,n])=>`<a href="?tab=${k}"${k===cur?' aria-current="page"':''}>${n}</a>`).join('')}</nav></div>`
// shown only when an action hits a Community limit
window.needPro=(title,body)=>{document.getElementById('npro')?.remove();document.body.insertAdjacentHTML('beforeend',`<div class="dlg2-scrim" id="npro" role="dialog" aria-modal="true" aria-labelledby="npro-t"><div class="dlg2" style="width:460px"><div style="padding:24px 24px 4px;display:flex;flex-direction:column;gap:10px"><span class="pg">${ico('key')}</span><h3 id="npro-t" style="font-size:18px;margin-top:6px">${title}</h3><p style="font-size:14px;color:var(--ink-2);line-height:1.65">${body}</p></div><footer><button class="btn" onclick="document.getElementById('npro').remove()">取消</button><a class="btn light" href="admin-license.html">了解 Pro</a></footer></div></div>`)}
window.MARK=Object.assign({},...[872585,467244,666277,265297,94605,792307,758866,508883,693134].map(i=>({[i]:'want'})),...[496243,843,144,76331,129,1429,87108].map(i=>({[i]:'seen'})))
// a poster shows the art, its library state, and one control: the save mark
window.posterHTML=(t,o={})=>{if(typeof o==='string')o={sub:o}
 const s=STATE[t.id],m=MARK[t.id]
 const tag=''
 const mk=`<button class="mk${m?' set':''}" data-id="${t.id}" aria-label="${m==='seen'?'已看':m==='want'?'想看':'收藏'}" aria-haspopup="menu">${ico(m==='seen'?'checkf':m==='want'?'bookmarkf':'bookmark')}</button>`
 const vote=t.vote?`<span class="vt">${ico('star')}${t.vote}</span>`:''
 return `<a class="poster" href="${o.link||href(t)}"><div class="art"><img src="${img(t.poster)}" alt="" loading="lazy">${tag}${t.vote?`<span class="rate num">${ico('star')}${t.vote}</span>`:''}${mk}${o.prog?`<div class="prog"><i style="width:${o.prog}%"></i></div>`:''}</div><b>${t.title}</b><span class="sub num">${o.sub??t.year}</span></a>`}
document.addEventListener('click',e=>{
 const b=e.target.closest('.mk');const old=document.getElementById('pmenu')
 if(e.target.closest('#pmenu a')){e.preventDefault();const a=e.target.closest('#pmenu a'),id=+old.dataset.id,v=a.dataset.v;if(v==='none')delete MARK[id];else MARK[id]=v;const btn=document.querySelector(`.mk[data-id="${id}"]`);if(btn){btn.classList.toggle('set',v!=='none');btn.innerHTML=ico(v==='seen'?'checkf':v==='want'?'bookmarkf':'bookmark')}old.remove();return}
 if(old)old.remove()
 if(!b)return
 e.preventDefault();e.stopPropagation()
 const id=+b.dataset.id,m=MARK[id],r=b.getBoundingClientRect()
 document.body.insertAdjacentHTML('beforeend',`<div class="menu pmenu" id="pmenu" data-id="${id}" style="position:fixed;top:${r.bottom+6}px;left:${Math.min(r.right-180,innerWidth-200)}px;width:180px">${[['want','想看','bookmark'],['seen','已看','checkc']].map(([k,v,i])=>`<a href="#" data-v="${k}" aria-checked="${m===k}">${ico(i)}${v}${m===k?`<small>${ico('check')}</small>`:''}</a>`).join('')}${m?`<hr><a href="#" data-v="none">${ico('x')}取消收藏</a>`:''}</div>`)
},true)
function shell(active,{solid=false,back=false,lead=''}={}){
  const a=k=>k===active?' aria-current="page"':'';
  document.body.insertAdjacentHTML('afterbegin',`
<nav class="rail" aria-label="主导航">
  <div class="brand"><svg viewBox="0 0 28 28"><rect x="1" y="1" width="26" height="26" rx="7" fill="var(--brand)"/><path d="M8 9.5 20 14 8 18.5z" fill="var(--brand-ink)"/></svg>Airkino</div>
  <div class="nav">
    <a href="home.html"${a('home')}>${ico('home')}<span>首页</span></a>
    <a href="library.html"${a('video')}>${ico('film')}<span>影视</span></a>
    <a href="music.html"${a('music')}>${ico('music')}<span>音乐</span></a>
    <a href="books.html"${a('books')}>${ico('book')}<span>书</span></a>
    <div class="group mine">我的</div>
    <a href="playlists.html" class="mine sm"${a('playlists')}>${ico('list')}<span>播放列表</span></a>
    <a href="calendar.html" class="mine sm"${a('calendar')}>${ico('cal')}<span>日历</span></a>
    <a href="requests.html" class="mine sm"${a('requests')}>${ico('req')}<span>我的请求</span></a>
    <div class="group admin">管理</div>
    <a href="admin-overview.html" class="admin sm"${a('a-overview')}>${ico('room')}<span>总览</span></a>
    <a href="admin-requests.html" class="admin sm"${a('a-requests')}>${ico('inbox')}<span>请求审批</span><em class="count num">3</em></a>
    <a href="admin-storages.html" class="admin sm"${a('a-storages')}>${ico('db')}<span>存储</span></a>
    <a href="admin-nodes.html" class="admin sm"${a('a-nodes')}>${ico('server')}<span>下载</span></a>
    <a href="admin-indexers.html" class="admin sm"${a('a-indexers')}>${ico('search')}<span>索引</span></a>
    <a href="admin-sources.html" class="admin sm"${a('a-sources')}>${ico('tag')}<span>元数据</span></a>
    <a href="admin-users.html" class="admin sm"${a('a-users')}>${ico('users')}<span>用户</span></a>
    <a href="admin-notify.html" class="admin sm"${a('a-notify')}>${ico('bell')}<span>通知</span></a>
    <a href="admin-license.html" class="admin sm"${a('a-license')}>${ico('key')}<span>授权</span></a>
  </div>
  <a class="me" href="settings.html"><b>S</b>saltbo<span style="margin-left:auto">${ico('gear')}</span></a>
</nav>
<header class="top${solid?' solid':''}">
  ${back?`<a class="round" href="javascript:history.back()" aria-label="返回">${ico('back')}</a>`:''}${lead}
  <button class="pill search" id="srch">${ico('search')}<span>搜索影视、音乐、书、影人</span><kbd>⌘K</kbd></button>
  <button class="pill activity" id="actb" aria-label="活动：1 个下载中" aria-expanded="false"><span class="dot"></span>1 个下载中</button>
</header>
<div class="actpanel" id="actp" hidden></div>
<div class="pal-scrim" id="pal" hidden></div>`);
  // search palette
  const pal=document.getElementById('pal')
  const stTag=(c,l)=>`<span class="st"><i style="background:${c}"></i>${l}</span>`
  function renderPal(q){
    const recent=!q
    const sd=DATA.search,d2=T(693134)
    pal.innerHTML=`<div class="pal" role="dialog" aria-label="搜索"><div class="in">${ico('search')}<input id="pq" value="${q}" placeholder="搜索影视、音乐、书、影人" autofocus><kbd>esc</kbd></div><div class="res">${recent?`
      <h5>最近搜索</h5>
      <a class="pr" href="series.html"><img src="${img(T(95396).poster,'w92')}" alt=""><div><b>人生切割术</b><small>剧集 · 2022</small></div>${stTag('var(--ready)','在库里')}</a>
      <a class="pr" href="person.html"><img class="rd" src="${img(DATA.person.profile,'w185')}" alt=""><div><b>${DATA.person.name}</b><small>导演</small></div></a>
      <h5>跳转</h5>
      <a class="pr" href="activity.html"><span class="ph sq" style="display:grid;place-items:center">${ico('down')}</span><div><b>活动</b><small>下载和需要处理的事</small></div></a>
      <a class="pr" href="#"><span class="ph sq" style="display:grid;place-items:center">${ico('req')}</span><div><b>我的请求</b></div></a>`:`
      <h5>影视</h5>
      <a class="pr on" href="title.html"><img src="${img(d2.poster,'w92')}" alt=""><div><b>${d2.title}</b><small>电影 · 2024 · 丹尼斯·维伦纽瓦</small></div>${stTag('var(--ready)','在库里')}</a>
      <a class="pr" href="title.html"><img src="${img(sd.dune1.poster,'w92')}" alt=""><div><b>${sd.dune1.title}</b><small>电影 · ${sd.dune1.year}</small></div>${stTag('var(--ink-3)','不在库里')}</a>
      <h5>影人</h5>
      ${sd.people.map(p=>`<a class="pr" href="person.html"><img class="rd" src="${img(p.profile,'w185')}" alt=""><div><b>${p.name}</b><small>${p.known}</small></div></a>`).join('')}
      <h5>音乐</h5>
      <a class="pr" href="#"><img class="sq" src="https://coverartarchive.org/release-group/${sd.album?sd.album.mbid:''}/front-250" alt="" onerror="this.replaceWith(Object.assign(document.createElement('span'),{className:'ph sq'}))"><div><b>${sd.album?sd.album.title:'Dune'}</b><small>专辑 · Hans Zimmer</small></div></a>
      <h5>书</h5>
      <a class="pr" href="#"><img src="https://covers.openlibrary.org/b/isbn/9780441013593-M.jpg" alt=""><div><b>沙丘</b><small>书 · 弗兰克·赫伯特 · 1965</small></div>${stTag('var(--ready)','在库里')}</a>`}
    </div><div class="ft"><span><kbd>↑↓</kbd>选择</span><span><kbd>↵</kbd>打开</span><span><kbd>esc</kbd>关闭</span></div></div>`
    const i=document.getElementById('pq');i.focus();i.setSelectionRange(q.length,q.length);i.oninput=()=>renderPal(i.value)
  }
  const openPal=q=>{pal.hidden=false;renderPal(q||'')}
  document.getElementById('srch').onclick=()=>openPal('')
  pal.onclick=e=>{if(e.target===pal)pal.hidden=true}
  document.addEventListener('keydown',e=>{if((e.metaKey||e.ctrlKey)&&e.key==='k'){e.preventDefault();openPal('')}if(e.key==='Escape')pal.hidden=true})
  const sq=new URLSearchParams(location.search).get('search');if(sq!==null)openPal(sq)
  const ap=document.getElementById('actp'),ab=document.getElementById('actb')
  const row=(id,t,sub,right,bar)=>{const x=T(id);return `<a class="arow" href="${href(x)}"><img src="${img(x.poster,'w92')}" alt=""><div><b>${x.title}${t?` <span>${t}</span>`:''}</b><small>${sub}</small>${bar!=null?`<div class="abar"><i style="width:${bar}%"></i></div>`:''}</div>${right}</a>`}
  ap.innerHTML=`<div class="ah">活动</div>
   ${row(872585,'','正在入库 · 62% · 约 9 分钟',`<span class="abtn">${ico('play')}立即播放</span>`,62)}
   ${row(95396,'第 2 季 · 第 7–10 集','排队中 · 前面还有 1 个','',null)}
   <div class="ah sm">需要处理</div>
   ${row(467244,'','没有找到合适的资源 · 会每天自动再找',`<span class="abtn q">${ico('retry')}现在重试</span>`,null)}
   <a class="afoot" href="requests.html">查看我的请求</a>`
  ab.onclick=()=>{ap.hidden=!ap.hidden;ab.setAttribute('aria-expanded',!ap.hidden)}
  if(new URLSearchParams(location.search).get('activity'))ap.hidden=false
}
window.shell=shell;
