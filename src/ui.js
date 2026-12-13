import { esc, fmtSize, timeAgo, jparse } from './core.js';
import { csrfToken } from './oauth.js';

const CSS = `
:root{--bg:#0a0e18;--bg2:#0f1524;--surface:rgba(255,255,255,.045);--surface2:rgba(255,255,255,.075);--line:rgba(255,255,255,.09);--text:#e9eef9;--muted:#93a1bb;--brand:#8b7cff;--brand2:#2ad4ee;--ok:#3ddc97;--warn:#fbbf5c;--danger:#fb7185;--radius:18px;--shadow:0 18px 50px rgba(0,0,0,.35)}
body[data-theme=light]{--bg:#f4f7fd;--bg2:#eef2fb;--surface:rgba(255,255,255,.82);--surface2:rgba(255,255,255,.96);--line:rgba(20,35,70,.10);--text:#182338;--muted:#66738c;--shadow:0 16px 40px rgba(30,50,90,.12)}
*{box-sizing:border-box}html{scroll-behavior:smooth}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;min-height:100vh}
body:before{content:"";position:fixed;inset:0;z-index:-1;background:radial-gradient(900px 500px at 12% -8%,rgba(139,124,255,.22),transparent 65%),radial-gradient(800px 500px at 92% 4%,rgba(42,212,238,.14),transparent 62%),linear-gradient(180deg,var(--bg),var(--bg2));pointer-events:none}
a{color:inherit;text-decoration:none}a:hover{color:var(--brand2)}img{max-width:100%}
.topbar{position:sticky;top:0;z-index:30;backdrop-filter:blur(18px);background:rgba(10,14,24,.72);border-bottom:1px solid var(--line)}body[data-theme=light] .topbar{background:rgba(255,255,255,.78)}
.topbar .in{max-width:1180px;margin:auto;padding:12px 20px;display:flex;align-items:center;gap:18px;flex-wrap:wrap}
.logo{font-weight:800;font-size:19px;letter-spacing:.5px;display:flex;align-items:center;gap:9px;white-space:nowrap}
.logo i{width:30px;height:30px;border-radius:10px;background:linear-gradient(135deg,var(--brand),var(--brand2));box-shadow:0 6px 18px rgba(139,124,255,.45);display:inline-block}
.nav{display:flex;gap:4px;flex:1;flex-wrap:wrap}.nav a{padding:7px 13px;border-radius:10px;color:var(--muted);font-size:14px;font-weight:600}.nav a:hover,.nav a.on{background:var(--surface2);color:var(--text)}
.topright{display:flex;align-items:center;gap:9px}.avatar{border-radius:50%;object-fit:cover;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:700;flex:none}
.wrap{max-width:1180px;margin:0 auto;padding:28px 20px 70px}
.hero{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:24px;padding:38px;margin-bottom:26px;background:linear-gradient(125deg,rgba(139,124,255,.22),rgba(42,212,238,.10) 55%,transparent),var(--surface);box-shadow:var(--shadow)}
.hero:after{content:"";position:absolute;width:340px;height:340px;right:-90px;top:-150px;border-radius:50%;background:radial-gradient(circle,rgba(139,124,255,.4),transparent 70%);filter:blur(20px)}
.hero h1{margin:0 0 10px;font-size:34px;letter-spacing:.5px}.hero p{margin:0 0 20px;color:var(--muted);max-width:660px;position:relative;z-index:1}
.gradient-text{background:linear-gradient(100deg,#b9aaff,#63e6ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.section{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:30px 0 16px;flex-wrap:wrap}.section h2{font-size:20px;margin:0}.section .sub{color:var(--muted);font-size:13px}
.grid{display:grid;gap:16px}.g2{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:18px;transition:.2s;overflow:hidden}.card:hover{transform:translateY(-3px);border-color:rgba(139,124,255,.5);box-shadow:var(--shadow)}
.card h3{margin:0 0 8px;font-size:16px}.card p{color:var(--muted);margin:0 0 12px;font-size:13.5px}
.thumb{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:var(--surface2);margin-bottom:12px}
.skinthumb{width:100%;aspect-ratio:1/1;object-fit:contain;image-rendering:pixelated;border-radius:12px;background:linear-gradient(160deg,rgba(139,124,255,.14),rgba(42,212,238,.08));margin-bottom:12px}
.row{display:flex;align-items:center;gap:10px;flex-wrap:wrap}.between{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.muted{color:var(--muted)}.small{font-size:12.5px}.tiny{font-size:12px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--line);background:var(--surface2);color:var(--text);padding:9px 16px;border-radius:11px;font-size:14px;font-weight:600;cursor:pointer;transition:.18s;white-space:nowrap}
.btn:hover{transform:translateY(-1px);border-color:rgba(139,124,255,.6)}.btn-primary{background:linear-gradient(120deg,var(--brand),#6a8cff);border-color:transparent;color:#fff;box-shadow:0 8px 22px rgba(122,110,255,.3)}.btn-cyan{background:linear-gradient(120deg,#1fb6d8,var(--brand2));border-color:transparent;color:#04222a}.btn-ghost{background:transparent}.btn-sm{padding:6px 11px;font-size:12.5px;border-radius:9px}.btn-danger{color:var(--danger);border-color:rgba(251,113,133,.35)}
input,select,textarea{width:100%;background:var(--surface2);border:1px solid var(--line);border-radius:11px;color:var(--text);padding:10px 12px;font:inherit;font-size:14px;outline:none}input:focus,select:focus,textarea:focus{border-color:var(--brand);box-shadow:0 0 0 3px rgba(139,124,255,.16)}textarea{min-height:120px;resize:vertical}label{display:block;font-size:13px;font-weight:600;margin:0 0 7px;color:var(--muted)}
.field{margin-bottom:16px}.hint{font-size:12px;color:var(--muted);margin-top:5px}
.chip{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:600;background:var(--surface2);border:1px solid var(--line);color:var(--muted)}
.chip.b{border-color:rgba(139,124,255,.5);color:#b9aaff}.chip.c{border-color:rgba(42,212,238,.45);color:#63e6ff}.chip.g{border-color:rgba(61,220,151,.45);color:var(--ok)}.chip.w{border-color:rgba(251,191,92,.45);color:var(--warn)}.chip.r{border-color:rgba(251,113,133,.45);color:var(--danger)}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:22px;box-shadow:var(--shadow)}
.notice{background:linear-gradient(100deg,rgba(139,124,255,.15),rgba(42,212,238,.08));border:1px solid rgba(139,124,255,.3);border-radius:14px;padding:14px 18px;margin-bottom:20px}
.list{display:flex;flex-direction:column;gap:10px}.item{display:flex;gap:14px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:15px 17px;transition:.18s}.item:hover{border-color:rgba(139,124,255,.45)}
.item .body{flex:1;min-width:0}.item h3{margin:0 0 5px;font-size:15.5px}.item p{margin:0;color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
table{width:100%;border-collapse:collapse;font-size:13.5px}th,td{padding:11px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}th{color:var(--muted);font-weight:600;font-size:12.5px}tr:last-child td{border-bottom:0}.tablewrap{overflow-x:auto}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:18px}.tabs a{padding:7px 14px;border-radius:10px;background:var(--surface);border:1px solid var(--line);font-size:13.5px;color:var(--muted)}.tabs a.on{background:linear-gradient(120deg,rgba(139,124,255,.3),rgba(42,212,238,.15));color:var(--text);border-color:rgba(139,124,255,.55)}
.pager{display:flex;gap:7px;justify-content:center;margin:26px 0;flex-wrap:wrap}.pager a,.pager span{padding:7px 13px;border-radius:10px;background:var(--surface);border:1px solid var(--line);font-size:13px}.pager .on{background:var(--brand);border-color:transparent;color:#fff}
.filters{display:grid;grid-template-columns:2fr 1fr 1fr 1fr auto;gap:10px;align-items:end;margin-bottom:20px}.modfilters{grid-template-columns:1.6fr repeat(6,minmax(110px,1fr)) auto}.modfilters .btn{height:40px}
.mdcontent{line-height:1.85}.mdcontent h2,.mdcontent h3,.mdcontent h4{margin:22px 0 10px}.mdcontent p{margin:0 0 12px}.mdcontent pre{background:rgba(0,0,0,.3);padding:14px;border-radius:12px;overflow:auto}.mdcontent code{font-family:ui-monospace,Menlo,monospace;font-size:13px;background:var(--surface2);padding:2px 6px;border-radius:6px}.mdcontent pre code{background:none;padding:0}.mdcontent a{color:#79c8ff;text-decoration:underline}.mdcontent blockquote{border-left:3px solid var(--brand);margin:12px 0;padding:4px 14px;color:var(--muted)}.mdcontent ul{padding-left:22px}
.admin{display:grid;grid-template-columns:210px 1fr;gap:22px}.sidebar{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:14px;height:max-content;position:sticky;top:76px}.sidebar a{display:block;padding:9px 13px;border-radius:10px;color:var(--muted);font-size:14px;font-weight:600}.sidebar a:hover,.sidebar a.on{background:var(--surface2);color:var(--text)}
.stat{font-size:26px;font-weight:800;letter-spacing:.5px}.statgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:14px;margin-bottom:22px}
.empty{text-align:center;color:var(--muted);padding:44px 16px;border:1px dashed var(--line);border-radius:var(--radius)}
.toast{position:fixed;right:20px;bottom:20px;z-index:60;background:linear-gradient(120deg,var(--brand),#5f7cff);color:#fff;padding:12px 18px;border-radius:12px;box-shadow:var(--shadow);font-size:14px;display:none;max-width:340px}
.split{display:grid;grid-template-columns:1fr 300px;gap:20px}.sidebox{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:18px;height:max-content}
.progress{height:7px;border-radius:99px;background:var(--surface2);overflow:hidden;margin-top:10px}.progress i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--brand),var(--brand2));transition:.2s}
footer{border-top:1px solid var(--line);padding:22px 20px;color:var(--muted);font-size:13px;text-align:center}
@media(max-width:1100px){.modfilters{grid-template-columns:repeat(4,1fr)}}
@media(max-width:900px){.admin{grid-template-columns:1fr}.sidebar{position:static;display:flex;overflow:auto;gap:4px}.sidebar a{white-space:nowrap}.split{grid-template-columns:1fr}.g4,.g3,.statgrid{grid-template-columns:repeat(2,1fr)}.filters,.modfilters{grid-template-columns:1fr 1fr}.hero h1{font-size:27px}}
@media(max-width:560px){.g2,.g3,.g4,.statgrid{grid-template-columns:1fr}.filters,.modfilters{grid-template-columns:1fr}.wrap{padding:20px 14px 60px}.hero{padding:24px}.topbar .in{padding:10px 14px;gap:10px}}
`;

const JS = `
(function(){
var d=document, t=localStorage.getItem('prism-theme');
if(t) d.body.setAttribute('data-theme',t);
var tg=d.querySelector('[data-theme-toggle]');
if(tg) tg.onclick=function(){var n=d.body.getAttribute('data-theme')==='light'?'dark':'light';d.body.setAttribute('data-theme',n);localStorage.setItem('prism-theme',n);};
var csrf=(d.querySelector('meta[name=csrf]')||{}).content||'';
function toast(m){var e=d.querySelector('.toast');if(!e)return;e.textContent=m;e.style.display='block';setTimeout(function(){e.style.display='none'},2800);}
d.addEventListener('click',function(ev){
var c=ev.target.closest('[data-copy]');
if(c){var v=c.getAttribute('data-copy');if(navigator.clipboard)navigator.clipboard.writeText(v);toast('已复制链接');}
var f=ev.target.closest('[data-confirm]');
if(f&&!confirm(f.getAttribute('data-confirm')||'确定继续？'))ev.preventDefault();
});
var up=d.querySelector('[data-upload]');
if(up){
var input=up.querySelector('input[type=file]'),bucket=up.querySelector('[name=bucket_id]'),status=up.querySelector('[data-upload-status]'),bar=up.querySelector('.progress i'),kind=up.getAttribute('data-upload');
var put=function(name,val){var e=d.querySelector('[name='+name+']');if(e)e.value=val;};
if(input) input.addEventListener('change',async function(){
var f=input.files&&input.files[0];if(!f)return;
status.textContent='正在申请上传地址…';bar.style.width='8%';
try{
var r=await fetch('/api/uploads/presign',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify({kind:kind,filename:f.name,size:f.size,contentType:f.type,bucket_id:bucket?bucket.value:''})});
var j=await r.json();if(!j.ok)throw new Error(j.error||'申请失败');
status.textContent='正在直传存储桶…';bar.style.width='30%';
var u=await fetch(j.uploadUrl,{method:'PUT',headers:{'content-type':f.type||'application/octet-stream'},body:f});
if(!u.ok)throw new Error('上传失败 '+u.status);
bar.style.width='100%';
var buf=await f.arrayBuffer(),h=await crypto.subtle.digest('SHA-512',buf);
var sha=Array.from(new Uint8Array(h)).map(function(x){return x.toString(16).padStart(2,'0')}).join('');
put('object_key',j.key);put('bucket_id_hidden',j.bucketId);put('direct_url',j.directUrl);put('file_name',f.name);put('file_size',f.size);put('sha512',sha);put('hash',sha.slice(0,32));
status.textContent='已上传：'+f.name;toast('上传完成，可提交发布');
}catch(e){status.textContent='上传失败：'+e.message;bar.style.width='0';toast(e.message);}
});
}
d.querySelectorAll('[data-json-form]').forEach(function(form){
form.addEventListener('submit',async function(ev){
ev.preventDefault();var btn=form.querySelector('[type=submit]');if(btn)btn.disabled=true;
var o={};new FormData(form).forEach(function(v,k){o[k]=v});
try{
var r=await fetch(form.action,{method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf},body:JSON.stringify(o)});
var j=await r.json();
if(!j.ok){toast(j.error||'提交失败');if(btn)btn.disabled=false;return;}
toast('发布成功');location.href=j.url||'/me';
}catch(e){toast(e.message);if(btn)btn.disabled=false;}
});
});
})();
`;

export async function layout(ctx, o = {}) {
  const s = o.settings || {};
  const csrf = await csrfToken(ctx);
  const user = ctx.user;
  const nav = [
    ['/', '首页', o.active === 'home'],
    ['/forum', '社区', o.active === 'forum'],
    ['/mods', '模组', o.active === 'mods'],
    ['/skins', '皮肤', o.active === 'skins'],
  ];
  const navHtml = nav.map(([h, t, on]) => `<a href="${h}" class="${on ? 'on' : ''}">${t}</a>`).join('');
  const account = user
    ? `<a href="/me" class="row" style="gap:7px"><span class="avatar" style="width:30px;height:30px;font-size:12px">${user.avatar ? `<img class="avatar" src="${esc(user.avatar)}" width="30" height="30" alt="">` : esc(String(user.username || 'U').slice(0, 1).toUpperCase())}</span><span class="small">${esc(user.username)}</span></a>${user.role === 'admin' ? '<a class="btn btn-sm btn-ghost" href="/admin">后台</a>' : ''}<form method="post" action="/auth/logout" style="margin:0"><button class="btn btn-sm btn-ghost" type="submit">退出</button></form>`
    : `<a class="btn btn-sm btn-primary" href="/login">登录</a>`;
  return `<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf" content="${csrf}"><title>${esc(o.title || s.site_name || 'Prism MC')}</title><style>${CSS}</style></head><body data-theme="dark">
<header class="topbar"><div class="in"><a class="logo" href="/"><i></i><span>${esc(s.site_name || 'Prism MC')}</span></a><nav class="nav">${navHtml}</nav><div class="topright"><button class="btn btn-sm btn-ghost" data-theme-toggle>◐</button>${account}</div></div></header>
<main class="wrap">${o.body || ''}</main>
<footer>${esc(s.footer || 'Powered by Prism')} · ${esc(s.site_tagline || '')}</footer><div class="toast"></div><script>${JS}</script></body></html>`;
}

export function badge(text, tone = '') {
  return `<span class="chip ${tone}">${esc(text)}</span>`;
}

export function empty(text) {
  return `<div class="empty">${esc(text)}</div>`;
}

export function sectionHead(title, sub, action = '') {
  return `<div class="section"><div><h2>${esc(title)}</h2>${sub ? `<div class="sub">${esc(sub)}</div>` : ''}</div>${action}</div>`;
}

export function pageNav(url, info) {
  if (info.pages <= 1) return '';
  const mk = p => {
    const u = new URL(url, 'https://x.invalid');
    u.searchParams.set('page', p);
    return u.pathname + u.search;
  };
  let out = '<div class="pager">';
  if (info.page > 1) out += `<a href="${esc(mk(info.page - 1))}">上一页</a>`;
  for (let p = Math.max(1, info.page - 2); p <= Math.min(info.pages, info.page + 2); p++) {
    out += p === info.page ? `<span class="on">${p}</span>` : `<a href="${esc(mk(p))}">${p}</a>`;
  }
  if (info.page < info.pages) out += `<a href="${esc(mk(info.page + 1))}">下一页</a>`;
  return out + '</div>';
}

export function field(o) {
  const v = o.value ?? '';
  let ctrl;
  if (o.textarea) ctrl = `<textarea name="${esc(o.name)}" ${o.required ? 'required' : ''} placeholder="${esc(o.placeholder || '')}">${esc(v)}</textarea>`;
  else if (o.options) ctrl = `<select name="${esc(o.name)}">${o.options.map(([val, label]) => `<option value="${esc(val)}" ${String(val) === String(v) ? 'selected' : ''}>${esc(label)}</option>`).join('')}</select>`;
  else ctrl = `<input type="${o.type || 'text'}" name="${esc(o.name)}" value="${esc(v)}" ${o.required ? 'required' : ''} ${o.readonly ? 'readonly' : ''} placeholder="${esc(o.placeholder || '')}">`;
  return `<div class="field"><label>${esc(o.label)}</label>${ctrl}${o.hint ? `<div class="hint">${esc(o.hint)}</div>` : ''}</div>`;
}

export const adminSections = [
  ['overview', '概览'], ['users', '用户'], ['categories', '分类'], ['posts', '帖子'],
  ['mods', '模组'], ['skins', '皮肤'], ['buckets', '存储桶'], ['settings', '站点设置'], ['logs', '审计日志'],
];

export async function adminLayout(ctx, active, body, s) {
  const side = adminSections.map(([k, t]) => `<a href="/admin/${k}" class="${active === k ? 'on' : ''}">${t}</a>`).join('');
  return await layout(ctx, {
    title: `后台 · ${s.site_name || 'Prism MC'}`,
    active: 'admin', settings: s,
    body: `<div class="admin"><aside class="sidebar">${side}</aside><div>${body}</div></div>`,
  });
}

export function statusChip(v) {
  const map = { approved: ['已发布', 'g'], pending: ['待审核', 'w'], rejected: ['已拒绝', 'r'], hidden: ['隐藏', 'r'], published: ['正常', 'g'], active: ['正常', 'g'], banned: ['封禁', 'r'] };
  const [t, c] = map[v] || [v, ''];
  return badge(t, c);
}

export function statCard(label, value, sub = '') {
  return `<div class="card"><div class="muted small">${esc(label)}</div><div class="stat">${esc(value)}</div><div class="tiny muted">${esc(sub)}</div></div>`;
}

export { fmtSize, timeAgo, jparse };
