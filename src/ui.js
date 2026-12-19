import { esc, fmtSize, timeAgo, jparse } from './core.js';
import { csrfToken, isAdmin, isOwner } from './oauth.js';
import { LOGO } from './logo.js';

const CSS = `
:root{--bar1:rgba(139,124,255,.10);--bar2:rgba(42,212,238,.06);--side1:rgba(139,124,255,.08);--side2:rgba(42,212,238,.05);--bg:#0a0e18;--bg2:#0f1524;--glow1:rgba(139,124,255,.18);--glow2:rgba(42,212,238,.11);--particle:#9a8cff;--brand-soft:rgba(122,110,255,.3);--surface:rgba(255,255,255,.045);--surface2:rgba(255,255,255,.075);--line:rgba(255,255,255,.09);--text:#e9eef9;--muted:#93a1bb;--brand:#8b7cff;--brand2:#2ad4ee;--ok:#3ddc97;--warn:#fbbf5c;--danger:#fb7185;--radius:18px;--shadow:0 18px 50px rgba(0,0,0,.35);--glass:rgba(10,14,24,.62);--side:232px}
:root[data-theme=light]{--bar1:rgba(139,124,255,.09);--bar2:rgba(42,212,238,.06);--side1:rgba(139,124,255,.07);--side2:rgba(42,212,238,.05);--bg:#f4f7fd;--bg2:#eef2fb;--surface:rgba(255,255,255,.82);--surface2:rgba(255,255,255,.96);--line:rgba(20,35,70,.10);--text:#182338;--muted:#66738c;--shadow:0 16px 40px rgba(30,50,90,.12);--glass:rgba(255,255,255,.74)}
:root[data-palette=sakura]{--glass:rgba(38,16,30,.72);--bar1:rgba(255,122,184,.10);--bar2:rgba(176,108,255,.07);--side1:rgba(255,122,184,.09);--side2:rgba(176,108,255,.05);--bg:#1b1018;--bg2:#251420;--brand:#b06cff;--brand2:#ff7ab8;--glow1:rgba(255,122,184,.20);--glow2:rgba(176,108,255,.16);--particle:#ffc2dc;--brand-soft:rgba(255,122,184,.32);--line:rgba(255,190,220,.12);--surface:rgba(255,225,240,.05);--surface2:rgba(255,225,240,.09)}
:root[data-theme=light][data-palette=sakura]{--glass:rgba(255,245,250,.82);--bar1:rgba(255,122,184,.12);--bar2:rgba(176,108,255,.07);--side1:rgba(255,122,184,.10);--side2:rgba(176,108,255,.06);--bg:#fff5fa;--bg2:#ffeef6;--glow1:rgba(255,122,184,.16);--glow2:rgba(176,108,255,.10)}
:root[data-palette=stone]{--glass:rgba(12,30,32,.72);--bar1:rgba(47,143,157,.12);--bar2:rgba(143,216,200,.07);--side1:rgba(47,143,157,.10);--side2:rgba(143,216,200,.06);--bg:#0b1718;--bg2:#102224;--brand:#2f8f9d;--brand2:#8fd8c8;--glow1:rgba(47,143,157,.20);--glow2:rgba(143,216,200,.12);--particle:#a8e6da;--brand-soft:rgba(47,143,157,.30);--line:rgba(160,230,220,.12);--surface:rgba(220,255,250,.05);--surface2:rgba(220,255,250,.09)}
:root[data-theme=light][data-palette=stone]{--glass:rgba(240,250,248,.82);--bar1:rgba(47,143,157,.11);--bar2:rgba(143,216,200,.08);--side1:rgba(47,143,157,.10);--side2:rgba(143,216,200,.06);--bg:#f0faf8;--bg2:#e6f5f1;--glow1:rgba(47,143,157,.14);--glow2:rgba(143,216,200,.12)}
:root[data-palette=peach]{--glass:rgba(38,18,24,.72);--bar1:rgba(255,107,139,.12);--bar2:rgba(255,158,125,.07);--side1:rgba(255,107,139,.10);--side2:rgba(255,158,125,.06);--bg:#1b1015;--bg2:#261419;--brand:#ff6b8b;--brand2:#ff9e7d;--glow1:rgba(255,107,139,.20);--glow2:rgba(255,158,125,.13);--particle:#ffc0ae;--brand-soft:rgba(255,107,139,.30);--line:rgba(255,200,190,.12);--surface:rgba(255,235,230,.05);--surface2:rgba(255,235,230,.09)}
:root[data-theme=light][data-palette=peach]{--glass:rgba(255,246,243,.82);--bar1:rgba(255,107,139,.11);--bar2:rgba(255,158,125,.08);--side1:rgba(255,107,139,.10);--side2:rgba(255,158,125,.06);--bg:#fff6f3;--bg2:#ffeee9;--glow1:rgba(255,107,139,.15);--glow2:rgba(255,158,125,.11)}

*{box-sizing:border-box}html{scroll-behavior:smooth;max-width:100%;overflow-x:clip}body{margin:0;background:var(--bg);color:var(--text);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","PingFang SC","Microsoft YaHei",sans-serif;min-height:100vh;max-width:100%;overflow-x:clip;overscroll-behavior-x:none}
#prism-bg{position:fixed;inset:0;z-index:0;pointer-events:none}
body:before{content:"";position:fixed;inset:0;z-index:0;pointer-events:none;background:radial-gradient(900px 500px at 12% -8%,var(--glow1),transparent 65%),radial-gradient(800px 500px at 92% 4%,var(--glow2),transparent 62%),linear-gradient(180deg,var(--bg),var(--bg2))}
a{color:inherit;text-decoration:none}a:hover{color:var(--brand2)}img{max-width:100%}
.sidebar{position:fixed;left:0;top:0;bottom:0;width:var(--side);z-index:45;padding:18px 13px;display:flex;flex-direction:column;gap:5px;overflow:auto;transform:translateX(-100%);transition:transform .28s cubic-bezier(.22,.8,.3,1);backdrop-filter:blur(18px);background:linear-gradient(160deg,var(--side1),transparent 55%),linear-gradient(0deg,var(--side2),transparent 45%),var(--glass);border-right:1px solid var(--line)}
:root[data-drawer=open] .sidebar{transform:none}
.drawer-scrim{position:fixed;inset:0;z-index:35;background:rgba(0,0,0,.5);opacity:0;pointer-events:none;transition:opacity .28s}
.sidebar .logo{font-weight:800;font-size:17px;letter-spacing:.5px;display:flex;align-items:center;gap:9px;padding:4px 8px 16px;white-space:nowrap}
.logoimg{width:30px;height:30px;border-radius:9px;flex:none;box-shadow:0 5px 16px var(--brand-soft)}
.sidebar .group{font-size:11px;color:var(--muted);padding:14px 12px 5px;letter-spacing:1px}
.sidebar a.sn{display:flex;align-items:center;gap:11px;padding:10px 13px;border-radius:12px;color:var(--muted);font-size:14px;font-weight:600;transition:.18s}
.sidebar a.sn:hover,.sidebar a.sn.on{background:var(--surface2);color:var(--text)}
.sidebar a.sn .ico{width:20px;height:20px;text-align:center;flex:none;position:relative}.sidebar a.sn .ico:before{content:'';position:absolute;left:7px;top:7px;width:6px;height:6px;border-radius:50%;background:var(--muted);opacity:.6}.sidebar a.sn.on .ico:before{background:var(--brand2);opacity:1}
.sidebar .drawer-status{font-size:11.5px;color:var(--muted);padding:8px 12px;opacity:0;transition:.18s}
:root[data-loading=1] .sidebar .drawer-status{opacity:1;color:var(--brand2)}
.sidebar .foot{margin-top:auto;padding:14px 12px 4px;font-size:11.5px;color:var(--muted);border:0;border-top:1px solid var(--line);background:none;width:100%;text-align:left;font-family:inherit;cursor:pointer;transition:color .16s}
.sidebar .foot:hover,.sidebar .foot:active{color:var(--brand2)}
.main{position:relative;z-index:1;min-height:100vh;margin-left:0;transition:margin-left .28s cubic-bezier(.22,.8,.3,1);display:flex;flex-direction:column;width:100%;max-width:100%;min-width:0;overflow-x:clip}
:root[data-drawer=open] .main{margin-left:var(--side);max-width:calc(100% - var(--side))}
.topbar{position:sticky;top:0;z-index:20;display:grid;grid-template-columns:1fr auto 1fr;align-items:center;padding:11px 22px;backdrop-filter:blur(18px);background:linear-gradient(100deg,var(--bar1),transparent 45%),linear-gradient(260deg,var(--bar2),transparent 50%),var(--glass);border-bottom:1px solid var(--line);width:100%;max-width:100%;min-width:0}
.topbar>*{min-width:0}
.topbar .lead{justify-self:start;display:flex;align-items:center;gap:9px}
.topbar .crumb{font-size:16px;font-weight:750;letter-spacing:.3px;text-align:center;white-space:nowrap}
.topbar .crumb small{font-weight:500;color:var(--muted);margin-left:8px;font-size:12px}
.topbar .actions{display:flex;align-items:center;justify-content:flex-end;gap:10px}
.avatar{border-radius:50%;object-fit:cover;background:linear-gradient(135deg,var(--brand),var(--brand2));color:#fff;display:inline-flex;align-items:center;justify-content:center;font-weight:700;flex:none;overflow:hidden}
.view{padding:26px 24px 80px;width:100%;max-width:1260px;min-width:0;margin:0 auto;overflow-x:clip}
.grid>*,.split>*,.admin>*,.row>*,.between>*,.tabs>*{min-width:0}
.split>*,.view-in{min-width:0;max-width:100%}
.mono,.mdcontent,.mdcontent pre,.hint,.item h3,.item p{overflow-wrap:anywhere}
.hero{position:relative;overflow:hidden;border:1px solid var(--line);border-radius:24px;padding:32px 34px;margin-bottom:22px;background:linear-gradient(125deg,rgba(139,124,255,.20),rgba(42,212,238,.09) 55%,transparent),var(--surface);box-shadow:var(--shadow)}
.hero:after{content:"";position:absolute;width:320px;height:320px;right:-90px;top:-150px;border-radius:50%;background:radial-gradient(circle,rgba(139,124,255,.35),transparent 70%);filter:blur(20px)}
.hero h1{margin:0 0 8px;font-size:30px;letter-spacing:.5px}.hero p{margin:0;color:var(--muted);max-width:640px;position:relative;z-index:1}
.gradient-text{background:linear-gradient(100deg,#b9aaff,#63e6ff);-webkit-background-clip:text;background-clip:text;color:transparent}
.section{display:flex;align-items:center;justify-content:space-between;gap:12px;margin:28px 0 14px;flex-wrap:wrap}.section h2{font-size:19px;margin:0}.section .sub{color:var(--muted);font-size:13px}
.grid{display:grid;gap:14px}.g2{grid-template-columns:repeat(2,1fr)}.g3{grid-template-columns:repeat(3,1fr)}.g4{grid-template-columns:repeat(4,1fr)}
.card{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:16px;transition:.2s;overflow:hidden}.card:hover{transform:translateY(-2px);border-color:rgba(139,124,255,.5);box-shadow:var(--shadow)}
.card h3{margin:0 0 7px;font-size:15px}.card p{color:var(--muted);margin:0 0 10px;font-size:13px}
.thumb{width:100%;aspect-ratio:16/9;object-fit:cover;border-radius:12px;background:var(--surface2);margin-bottom:10px}
.skinthumb{width:100%;aspect-ratio:1/1;object-fit:contain;image-rendering:pixelated;border-radius:12px;background:linear-gradient(160deg,rgba(139,124,255,.14),rgba(42,212,238,.08));margin-bottom:10px}
.skingrid{grid-template-columns:repeat(2,1fr);gap:11px}
.skincard{padding:11px}
.skincard h3{font-size:13.5px;margin-bottom:6px}
.skincard .btn-sm{padding:5px 9px;font-size:12px}
.skin3d{position:relative;display:block;width:100%;max-width:100%;aspect-ratio:1/1;border-radius:13px;overflow:hidden;background:radial-gradient(circle at 50% 40%,rgba(139,124,255,.20),rgba(42,212,238,.06) 60%,transparent 75%),var(--surface2);margin-bottom:10px;touch-action:pan-y}
.skin3dimg,.skinthumb3d{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;image-rendering:pixelated;transition:opacity .25s}
.skin3dimg{position:absolute;inset:0;width:100%;height:100%;object-fit:contain;display:block;z-index:1;image-rendering:auto}
.skin3dcanvas{position:absolute;inset:0;width:100%;height:100%;display:block;opacity:0;transition:opacity .3s;z-index:2}
.skin3dmsg{position:absolute;inset:0;display:flex;align-items:center;justify-content:center;text-align:center;padding:14px;font-size:12.5px;color:var(--muted);z-index:1;line-height:1.6}
.skin3dmsg[hidden]{display:none}
.backtog.on{border-color:var(--brand2);color:var(--brand2);box-shadow:0 0 0 1px var(--brand2) inset,0 0 14px rgba(139,124,255,.32)}
.skin3dmsg[data-skin-retry]{cursor:pointer;color:var(--brand2);font-weight:700}
.skin3dbadge{position:absolute;top:7px;right:7px;z-index:2;font-size:10px;font-weight:800;letter-spacing:.5px;color:#fff;background:rgba(139,124,255,.85);padding:2px 7px;border-radius:999px;pointer-events:none}
.skin3dlg{width:100%;min-width:200px;max-width:280px;margin:0 auto;aspect-ratio:1/1}
.filterfold{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);margin-bottom:16px;overflow:hidden}
.filterfold>summary{cursor:pointer;display:flex;align-items:center;justify-content:space-between;gap:10px;padding:9px 14px;font-size:13px;font-weight:650;list-style:none}
.filterfold>summary::-webkit-details-marker{display:none}
.filterfold>summary:after{content:'⌄';color:var(--muted);margin-left:2px}
.filterfold[open]>summary:after{content:'⌃'}
.filterfold .filters{margin:0;padding:2px 12px 12px;gap:8px}
.filterfold .filters>div>label{margin-bottom:3px;font-size:11.5px}
.filterfold input,.filterfold select,.filterfold textarea{padding:8px 10px;font-size:13px;border-radius:9px}
.filterfold .btn{padding:8px 12px;font-size:13px;height:34px}
.row{display:flex;align-items:center;gap:9px;flex-wrap:wrap}.between{display:flex;align-items:center;justify-content:space-between;gap:10px;flex-wrap:wrap}
.muted{color:var(--muted)}.small{font-size:12.5px}.tiny{font-size:12px}.mono{font-family:ui-monospace,SFMono-Regular,Menlo,monospace}
.btn{display:inline-flex;align-items:center;justify-content:center;gap:7px;border:1px solid var(--line);background:var(--surface2);color:var(--text);padding:9px 15px;border-radius:11px;font-size:14px;font-weight:600;cursor:pointer;transition:.18s;white-space:nowrap}
.btn:hover{transform:translateY(-1px);border-color:rgba(139,124,255,.6)}.btn-primary{background:linear-gradient(120deg,var(--brand),#6a8cff);border-color:transparent;color:#fff;box-shadow:0 8px 22px var(--brand-soft)}.btn-cyan{background:linear-gradient(120deg,#1fb6d8,var(--brand2));border-color:transparent;color:#04222a}.btn-ghost{background:transparent}.btn-sm{padding:6px 11px;font-size:12.5px;border-radius:9px}
.navicon i,.navicon i:before,.navicon i:after{display:block;width:16px;height:2px;border-radius:2px;background:currentColor;position:relative}.navicon i:before,.navicon i:after{content:'';position:absolute;left:0}.navicon i:before{top:-5px}.navicon i:after{top:5px}
.themeicon i{display:block;width:15px;height:15px;border-radius:50%;border:2px solid currentColor;background:linear-gradient(90deg,currentColor 50%,transparent 50%)}.btn-danger{color:var(--danger);border-color:rgba(251,113,133,.35)}
input,select,textarea{width:100%;background:var(--surface2);border:1px solid var(--line);border-radius:11px;color:var(--text);padding:10px 12px;font:inherit;font-size:14px;outline:none}input:focus,select:focus,textarea:focus{border-color:var(--brand);box-shadow:0 0 0 3px rgba(139,124,255,.16)}textarea{min-height:120px;resize:vertical}label{display:block;font-size:13px;font-weight:600;margin:0 0 7px;color:var(--muted)}
.field{margin-bottom:16px}.hint{font-size:12px;color:var(--muted);margin-top:5px}
.chip{display:inline-flex;align-items:center;gap:4px;padding:3px 9px;border-radius:999px;font-size:11.5px;font-weight:600;background:var(--surface2);border:1px solid var(--line);color:var(--muted)}
.chip.b{border-color:rgba(139,124,255,.5);color:#b9aaff}.chip.c{border-color:rgba(42,212,238,.45);color:#63e6ff}.chip.g{border-color:rgba(61,220,151,.45);color:var(--ok)}.chip.w{border-color:rgba(251,191,92,.45);color:var(--warn)}.chip.r{border-color:rgba(251,113,133,.45);color:var(--danger)}
.panel{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:20px;box-shadow:var(--shadow)}
.notice{background:linear-gradient(100deg,rgba(139,124,255,.15),rgba(42,212,238,.08));border:1px solid rgba(139,124,255,.3);border-radius:14px;padding:13px 17px;margin-bottom:18px}
.list{display:flex;flex-direction:column;gap:9px}.item{display:flex;gap:13px;align-items:flex-start;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:13px 16px;transition:.18s}.item:hover{border-color:rgba(139,124,255,.45)}
.item .body{flex:1;min-width:0}.item h3{margin:0 0 4px;font-size:15px}.item p{margin:0;color:var(--muted);font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.postcard{background:var(--surface);border:1px solid var(--line);border-radius:15px;padding:15px 16px;display:flex;flex-direction:column;gap:8px;min-height:118px;transition:.18s}.postcard:hover{border-color:rgba(139,124,255,.55);transform:translateY(-2px)}
.postcard h3{margin:0;font-size:14.5px;line-height:1.45}.postcard p{margin:0;color:var(--muted);font-size:12.5px;flex:1;overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.modrow{display:flex;align-items:center;gap:13px;background:var(--surface);border:1px solid var(--line);border-radius:13px;padding:8px 13px;min-height:60px;transition:.18s}
.modrow:hover{border-color:rgba(139,124,255,.55);background:var(--surface2)}
.modrow .mi{width:44px;height:44px;border-radius:10px;object-fit:cover;background:var(--surface2);flex:none}
.modrow .mt{min-width:0;flex:1}.modrow .mt b{display:block;font-size:14px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}.modrow .mt span{display:block;color:var(--muted);font-size:12.5px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.modrow .mr{display:flex;align-items:center;gap:7px;flex:none}
table{width:100%;min-width:820px;border-collapse:collapse;font-size:13.5px}th,td{padding:10px 12px;border-bottom:1px solid var(--line);text-align:left;vertical-align:middle}th{color:var(--muted);font-weight:600;font-size:12.5px}tr:last-child td{border-bottom:0}.tablewrap{overflow-x:auto;-webkit-overflow-scrolling:touch;max-width:100%}.tablewrap .mono{white-space:nowrap;overflow-wrap:normal}.tablewrap td .row{flex-wrap:nowrap}
.tabs{display:flex;gap:6px;flex-wrap:wrap;margin-bottom:16px}.tabs a{padding:7px 13px;border-radius:10px;background:var(--surface);border:1px solid var(--line);font-size:13.5px;color:var(--muted)}.tabs a.on{background:linear-gradient(120deg,rgba(139,124,255,.3),rgba(42,212,238,.15));color:var(--text);border-color:rgba(139,124,255,.55)}
.pager{display:flex;gap:7px;justify-content:center;margin:22px 0;flex-wrap:wrap}.pager a,.pager span{padding:7px 13px;border-radius:10px;background:var(--surface);border:1px solid var(--line);font-size:13px}.pager .on{background:var(--brand);border-color:transparent;color:#fff}
.filters{display:grid;grid-template-columns:2fr 1fr 1fr 1fr auto;gap:8px;align-items:end;margin-bottom:14px}.modfilters{grid-template-columns:1.6fr repeat(6,minmax(105px,1fr)) auto}.modfilters .btn{height:34px}
.skinfilters{grid-template-columns:1fr auto;gap:8px}
.searchbar{display:flex;align-items:center;gap:8px;margin-bottom:11px}.searchbar input{flex:1;min-width:0;padding:9px 12px;font-size:13.5px;border-radius:11px}.searchbar .btn{height:38px;padding:8px 15px}
.sortbar{display:flex;align-items:center;gap:7px;flex-wrap:wrap;margin-bottom:16px}.sortbar a{padding:6px 13px;border-radius:999px;background:var(--surface);border:1px solid var(--line);font-size:12.5px;color:var(--muted)}.sortbar a.on{background:linear-gradient(120deg,var(--brand),#6a8cff);color:#fff;border-color:transparent}
.mdcontent{line-height:1.85}.mdcontent h2,.mdcontent h3,.mdcontent h4{margin:20px 0 9px}.mdcontent p{margin:0 0 12px}.mdcontent pre{background:rgba(0,0,0,.3);padding:13px;border-radius:12px;overflow:auto}.mdcontent code{font-family:ui-monospace,Menlo,monospace;font-size:13px;background:var(--surface2);padding:2px 6px;border-radius:6px}.mdcontent pre code{background:none;padding:0}.mdcontent a{color:#79c8ff;text-decoration:underline}.mdcontent blockquote{border-left:3px solid var(--brand);margin:12px 0;padding:4px 14px;color:var(--muted)}.mdcontent ul{padding-left:22px}
.admin{display:grid;grid-template-columns:200px 1fr;gap:20px}.subnav{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px;height:max-content;position:sticky;top:74px}.subnav a{display:block;padding:9px 12px;border-radius:10px;color:var(--muted);font-size:13.5px;font-weight:600}.subnav a:hover,.subnav a.on{background:var(--surface2);color:var(--text)}
.stat{font-size:25px;font-weight:800;letter-spacing:.5px}.statgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:13px;margin-bottom:20px}
.empty{text-align:center;color:var(--muted);padding:40px 16px;border:1px dashed var(--line);border-radius:var(--radius)}
.toast{position:fixed;left:50%;bottom:32px;transform:translate(-50%,0) scale(.94);z-index:80;background:linear-gradient(120deg,var(--brand),#5f7cff);color:#fff;padding:15px 24px;border-radius:14px;box-shadow:var(--shadow);font-size:14px;display:none;max-width:min(340px,86vw);text-align:center;opacity:0;overflow:hidden}
.toast.show{display:block;animation:toastin .26s cubic-bezier(.16,.9,.28,1) forwards}
.toast.hide{animation:toastout .3s ease-in forwards}
.toast .tbar{position:absolute;left:0;right:0;bottom:0;height:3px;background:rgba(255,255,255,.9);transform-origin:center;animation:toastbar 2.8s linear forwards}
@keyframes toastin{from{opacity:0;transform:translate(-50%,14px) scale(.9)}to{opacity:1;transform:translate(-50%,0) scale(1)}}
@keyframes toastout{from{opacity:1;transform:translate(-50%,0) scale(1)}to{opacity:0;transform:translate(-50%,14px) scale(.94)}}
@keyframes toastbar{from{transform:scaleX(1)}to{transform:scaleX(0)}}
.split{display:grid;grid-template-columns:1fr 290px;gap:18px}.sidebox{background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:17px;height:max-content}
.progress{height:7px;border-radius:99px;background:var(--surface2);overflow:hidden;margin-top:10px}.progress i{display:block;height:100%;width:0;background:linear-gradient(90deg,var(--brand),var(--brand2));transition:.2s}
details.fold{background:var(--surface);border:1px solid var(--line);border-radius:13px;margin-bottom:9px;overflow:hidden}details.fold>summary{cursor:pointer;padding:12px 16px;font-weight:650;font-size:14px;display:flex;align-items:center;gap:9px;list-style:none}details.fold>summary::-webkit-details-marker{display:none}details.fold>summary:after{content:'⌄';margin-left:auto;color:var(--muted)}details.fold[open]>summary:after{content:'⌃'}details.fold .foldbody{padding:0 16px 15px}
.vfoldlist{display:flex;flex-direction:column;gap:9px}
.vfold{background:linear-gradient(110deg,rgba(139,124,255,.10),rgba(42,212,238,.05)),var(--surface);border-radius:14px;backdrop-filter:blur(10px)}
.vfold>summary{padding:13px 16px;font-size:15px;gap:10px;flex-wrap:wrap}
.vfold[open]{border-color:rgba(139,124,255,.48);box-shadow:0 10px 28px rgba(60,50,140,.14)}
.vfmc{font-size:17px;font-weight:750;letter-spacing:.4px;min-width:62px}
.vfold .foldbody{padding:0 12px 12px}
.vfold .list{gap:7px}
.vfile{background:var(--surface2);border:1px solid var(--line);border-radius:11px;padding:10px 12px;display:flex;flex-direction:column;align-items:stretch}
.vfile h3{font-size:13.5px;line-height:1.5}
.vfile h3.vname{white-space:nowrap;overflow-x:auto;overflow-y:hidden;overflow-wrap:normal;word-break:normal;scrollbar-width:thin;-webkit-overflow-scrolling:touch;touch-action:pan-x;padding-bottom:5px}
.vfile h3.vname::-webkit-scrollbar{height:4px}.vfile h3.vname::-webkit-scrollbar-thumb{background:rgba(139,124,255,.55);border-radius:9px}
.vver{color:#ff9d4d;font-weight:800;background:rgba(255,157,77,.14);padding:0 3px;border-radius:5px}
.vfile p{font-size:12px;margin-top:3px}
.vfileacts{display:flex;justify-content:flex-end;gap:8px;margin-top:9px;flex-wrap:wrap}
.posttime{margin-left:auto;white-space:nowrap}
.mdimg{max-width:100%;border-radius:12px;display:block;margin:10px 0;border:1px solid var(--line)}
.mdvideo,.mdaudio{display:block;width:100%;max-width:100%;border-radius:12px;margin:10px 0;background:rgba(0,0,0,.22)}
.mdaudio{height:54px}
.mediaurl,.mediafile{flex:1;min-width:0}.mediabox{margin-bottom:16px}
@keyframes folddown{from{opacity:0;transform:translateY(-12px)}to{opacity:1;transform:none}}
@media(prefers-reduced-motion:reduce){.view-in{animation:none}}
.navicon{border:0;background:transparent;box-shadow:none;padding:9px 8px;color:var(--text)}
input[type=file]{font-size:12.5px;padding:7px 9px;cursor:pointer}
input[type=file]::file-selector-button{border:1px solid rgba(139,124,255,.55);background:linear-gradient(120deg,rgba(139,124,255,.22),rgba(42,212,238,.14));color:var(--text);font:600 12.5px inherit;border-radius:9px;padding:7px 11px;margin-right:10px;cursor:pointer;transition:.18s}
input[type=file]::file-selector-button:hover{transform:translateY(-1px);border-color:var(--brand)}
.dltools .dlselects{margin-left:auto;display:flex;gap:7px;flex-wrap:wrap}
.dltools .dlselects select{width:auto;min-width:96px;padding:7px 9px;font-size:12.5px;border-radius:9px}
.replybox{margin:0 0 14px;animation:folddown .34s cubic-bezier(.16,.9,.28,1) both}.replybox[hidden]{display:none}.replybox textarea{min-height:90px}
@media(prefers-reduced-motion:reduce){.replybox{animation:none}}
@media(max-width:560px){.dltools .dlselects{margin-left:0;width:100%;display:grid;grid-template-columns:1fr 1fr 1fr;gap:6px}.dltools .dlselects select{min-width:0;width:100%;padding:6px 4px;font-size:12px}.navicon{padding:8px 6px}}
@media(max-width:560px){.vfold>summary{gap:7px;padding:11px 12px}.vfmc{font-size:15px;min-width:52px}.vfile{padding:9px 10px}.vfold .foldbody{padding:0 8px 10px}}
.view-in{animation:fadein .25s ease}@keyframes fadein{from{opacity:.35;transform:translateY(6px)}to{opacity:1;transform:none}}
.loader{position:fixed;inset:0;z-index:30;display:flex;align-items:center;justify-content:center;pointer-events:none;opacity:0;transition:opacity .18s}
:root[data-loading=1] .loader{opacity:1}
.spin{width:56px;height:56px;border-radius:50%;border:3px solid rgba(139,124,255,.18);border-top-color:var(--brand2);border-right-color:var(--brand);animation:spin .85s linear infinite;box-shadow:0 0 30px rgba(139,124,255,.25)}
@keyframes spin{to{transform:rotate(360deg)}}
@supports not (overflow-x:clip){html,body{overflow-x:hidden}}
.dlarea{min-width:0}.dltools{display:flex;align-items:center;gap:10px;flex-wrap:wrap;margin-bottom:13px}.dltools .dlcheck{display:flex;align-items:center;gap:7px;margin:0;font-size:13px;color:var(--muted);cursor:pointer;font-weight:600}.dlcheck input{width:auto;accent-color:var(--brand)}.dltools .dlsearch{max-width:220px;margin-left:auto}
@media(max-width:560px){.dltools .dlsearch{max-width:none;width:100%;margin-left:0}}
@media(min-width:1200px){.skingrid{grid-template-columns:repeat(4,1fr);gap:14px}.skincard{padding:16px}}
@media(max-width:1100px){.modfilters{grid-template-columns:repeat(4,1fr)}:root[data-drawer=open] .main{margin-left:0;max-width:100%}:root[data-drawer=open] .drawer-scrim{opacity:1;pointer-events:auto}}
@media(max-width:900px){:root[data-drawer=open] .drawer-scrim{opacity:1;pointer-events:auto}:root[data-drawer=open] .main{margin-left:0}.admin{grid-template-columns:1fr}.subnav{position:static;display:flex;overflow:auto;gap:4px}.subnav a{white-space:nowrap}.split{grid-template-columns:1fr}.g4,.g3,.statgrid{grid-template-columns:repeat(2,1fr)}.filters,.modfilters{grid-template-columns:1fr 1fr}.hero h1{font-size:26px}}
@media(max-width:560px){.g2,.g3,.g4,.statgrid{grid-template-columns:1fr}.filters,.modfilters,.skinfilters{grid-template-columns:1fr 1fr;gap:7px}.view{padding:14px 13px 50px}.hero{padding:20px}.topbar{padding:9px 13px}.topbar .crumb small{display:none}.modrow .mr .chip{display:none}.filterfold{margin-bottom:11px}.filterfold .filters{padding:2px 9px 10px;gap:7px}.filterfold input,.filterfold select{padding:7px 9px;font-size:12.5px}.tabs{gap:5px;margin-bottom:11px}.tabs a{padding:6px 10px;font-size:12.5px}.sortbar{margin-bottom:11px}}

.utitle{--title-ink:#93a1bb;display:inline-flex;align-items:center;gap:5px;position:relative;overflow:hidden;padding:3px 9px;border-radius:999px;font-size:11px;font-weight:800;letter-spacing:.4px;background:linear-gradient(100deg,#9aa8c4,#d6def0);-webkit-background-clip:text;background-clip:text;color:transparent;border:1px solid var(--line);filter:drop-shadow(0 0 5px rgba(255,255,255,.08))}
.utitle svg{width:12px;height:12px;flex:none;fill:none;stroke:var(--title-ink);stroke-width:2;stroke-linecap:round;stroke-linejoin:round}
.utitle:after{content:'';position:absolute;inset:0;background:linear-gradient(100deg,transparent 32%,rgba(255,255,255,.85) 50%,transparent 68%);transform:translateX(-130%);animation:titlesweep 2s linear infinite;pointer-events:none}
@keyframes titlesweep{0%{transform:translateX(-130%)}100%{transform:translateX(130%)}}
@keyframes ownerEdge{0%{border-color:#8b7cff}33%{border-color:#2ad4ee}66%{border-color:#ff7ab8}100%{border-color:#8b7cff}}
@keyframes titleflow{0%{background-position:0% 0}100%{background-position:300% 0}}
.utitle.t-owner{--title-ink:#a99cff;background:linear-gradient(100deg,#8b7cff,#2ad4ee,#b06cff);-webkit-background-clip:text;background-clip:text;animation:ownerEdge 3s linear infinite}
.utitle.t-admin{--title-ink:#6aa6ff;background:linear-gradient(100deg,#4d8cff,#2ad4ee,#ffd66b,#4d8cff);background-size:300% 100%;-webkit-background-clip:text;background-clip:text;animation:titleflow 3s linear infinite}
.utitle.t-explorer{--title-ink:#3ddc97;background:linear-gradient(100deg,#22d3c5,#8ff5e4,#3ddc97);-webkit-background-clip:text;background-clip:text}
.utitle.t-member{--title-ink:#93a1bb;background:linear-gradient(100deg,#93a1bb,#d7e0f2);-webkit-background-clip:text;background-clip:text}
.utitle.t-member:after{animation:none;display:none}
@media(prefers-reduced-motion:reduce){.utitle:after,.utitle.t-owner,.utitle.t-admin{animation:none}}
.palgrid{display:grid;grid-template-columns:repeat(4,1fr);gap:13px;margin-bottom:22px;min-width:0;max-width:100%}
.palcard{display:flex;flex-direction:column;align-items:flex-start;gap:6px;text-align:left;background:var(--surface);border:1px solid var(--line);border-radius:var(--radius);padding:12px;color:var(--text);cursor:pointer;transition:.18s;width:100%;box-sizing:border-box;min-width:0;overflow:hidden}
.palcard.on{border-color:var(--brand);transform:translateY(-2px);box-shadow:0 8px 24px var(--brand-soft)}
.palsw{display:block;width:100%;height:52px;border-radius:10px;margin-bottom:4px;flex:none}
.tgrid{display:flex;flex-wrap:wrap;gap:11px;margin-bottom:18px}
.tcard{display:flex;align-items:center;gap:9px;background:var(--surface);border:1px solid var(--line);border-radius:14px;padding:10px 14px;color:var(--text);cursor:pointer;transition:.18s}
@media(hover:hover){.tcard:not(.on):hover,.palcard:not(.on):hover{border-color:var(--line)}}
.tcard.on{border-color:var(--brand);box-shadow:0 6px 18px var(--brand-soft)}
.palcard.on,button[aria-pressed=true].palcard{border-color:var(--brand);box-shadow:0 6px 18px var(--brand-soft)}
button[aria-pressed=true].tcard{border-color:var(--brand)}
.savebar{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-top:20px;padding:12px 14px;border:1px solid var(--line);border-radius:var(--radius);background:var(--surface)}
.authbox{max-width:520px;margin:20px auto}.authform{margin-top:12px}.authform .field{margin-bottom:12px}
.authtabs{margin-bottom:0}.authtabs a{flex:1;text-align:center}.authtabs2{gap:8px;flex-wrap:nowrap}
.oauthbtn{display:block;width:100%;box-sizing:border-box;text-align:center;margin-top:10px;padding:11px 16px;font-size:14px;border-color:transparent;color:#fff;box-shadow:0 8px 20px var(--brand-soft)}
.oauth-a{background:linear-gradient(120deg,#8b7cff,#2ad4ee)}
.oauth-l{background:linear-gradient(120deg,#ff7ab8,#ffb86b)}
.mailitem.read{opacity:.66}.mailitem .body p{white-space:normal;overflow:visible}
.mailicon{position:relative}.mailicon svg{display:block;width:19px;height:19px}
.mailicon .dot{position:absolute;right:-3px;top:-3px;width:8px;height:8px;border-radius:50%;background:#fb7185;box-shadow:0 0 8px rgba(251,113,133,.8)}
.mailwrap{position:relative}
.mailpop{position:fixed;top:64px;right:14px;width:min(328px,86vw);max-height:min(420px,70vh);overflow:auto;background:var(--surface2);border:1px solid var(--line);border-radius:16px;box-shadow:var(--shadow);backdrop-filter:blur(20px);z-index:60;padding:8px;animation:folddown .24s cubic-bezier(.16,.9,.28,1) both}
@media(max-width:700px){.mailpop{position:fixed;top:auto;bottom:24px;left:12px;right:12px;width:auto;max-width:none;max-height:64vh;animation:popin .26s cubic-bezier(.16,.9,.28,1) both}}
@keyframes popin{from{opacity:0;transform:translateY(14px) scale(.97)}to{opacity:1;transform:none}}
.mailpop[hidden]{display:none}
.mailpop-h{display:flex;align-items:center;justify-content:space-between;padding:7px 9px 10px;font-size:13px;font-weight:750}
.mailpop-h span{font-size:11px;font-weight:600;color:var(--muted)}
.mailpop-item{display:block;width:100%;text-align:left;background:transparent;border:1px solid transparent;border-radius:11px;color:var(--text);font-family:inherit;padding:9px 10px;cursor:pointer;transition:.16s}
.mailpop-item:hover{background:var(--surface);border-color:var(--line)}
.mailpop-item.unread{border-left:2px solid var(--brand2)}
.mailpop-item b{display:block;font-size:13px;font-weight:700}
.mailpop-item p{margin:3px 0 0;font-size:11.5px;line-height:1.5;color:var(--muted);overflow:hidden;display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical}
.mailpop-item time{display:block;font-size:10.5px;color:var(--muted);margin-top:5px;opacity:.8}
.mailpop-empty{padding:24px 10px;text-align:center;font-size:12px;color:var(--muted)}
.mailpop-foot{display:block;width:100%;margin-top:6px;padding:9px;border:1px solid var(--line);border-top:0;border-radius:0 0 11px 11px;background:var(--surface);color:var(--brand2);font-family:inherit;font-size:12px;font-weight:700;cursor:pointer}
.mailpop-foot:hover{background:var(--surface2)}
@media(max-width:900px){.palgrid{grid-template-columns:repeat(2,1fr)}}

.repdone{background:rgba(128,136,152,.06);color:var(--muted);border-color:rgba(128,136,152,.16)}
.repdone>summary{font-weight:550;color:var(--muted)}
.repdone .chip{background:rgba(128,136,152,.14);color:var(--muted)}
.rreasonchip.on,.dlenv .btn.on{background:var(--brand-soft);border-color:var(--brand);color:var(--text)}
.rcheck{display:inline-block;width:13px;height:13px;border:1.5px solid var(--muted);border-radius:50%;flex:none;position:relative}
.rreasonchip.on .rcheck{border-color:var(--brand2);background:var(--brand2)}
.rreasonchip.on .rcheck:after{content:'';position:absolute;left:3.5px;top:1px;width:3px;height:6px;border:solid #0b1020;border-width:0 2px 2px 0;transform:rotate(42deg)}
.btnspin{display:inline-block;width:15px;height:15px;border:2px solid rgba(255,255,255,.35);border-top-color:#fff;border-radius:50%;flex:none;animation:spin .7s linear infinite}
@keyframes spin{to{transform:rotate(360deg)}}
.dlenv .btn{padding:5px 9px;font-size:11.5px}
.mdimg,.mdvideo{cursor:zoom-in}
#prism-lb{position:fixed;inset:0;z-index:100;background:rgba(4,6,14,.94);display:flex;align-items:center;justify-content:center;overflow:hidden;touch-action:none;animation:lbin .24s cubic-bezier(.16,.9,.28,1) both}
@keyframes lbin{from{opacity:0}to{opacity:1}}
#prism-lb[hidden]{display:none}
#prism-lb .lbmedia{max-width:100vw;max-height:100vh;transform-origin:center;will-change:transform;user-select:none;-webkit-user-select:none}
#prism-lb .lbclose{position:fixed;top:14px;right:16px;z-index:101;width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.25);background:rgba(255,255,255,.12);color:#fff;font-size:20px;cursor:pointer}
.skin3dimg{opacity:1}.skin3d.has3d .skin3dimg{opacity:0}
.rreason{color:var(--muted);font-weight:500;font-size:13px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;max-width:46vw}
.rreason.struck{text-decoration:line-through;text-decoration-color:var(--danger);text-decoration-thickness:2px;opacity:.62}
.repcard>summary{font-weight:650}.reptitle{font-weight:750}
.repacts{display:flex;flex-direction:column;gap:8px;margin-top:12px}
.repacts form{margin:0;width:100%;flex-wrap:nowrap}
.repacts form>button{flex:1;min-width:0;font-size:12.5px}
.repacts form.banform input,.repacts form.banform select{flex:none}
.repacts form.banform>button{white-space:normal;line-height:1.3}
.repbtnrow{display:flex;flex-wrap:wrap;gap:8px;margin-top:12px}

`;

const HEAD_INIT = `
(function(){var r=document.documentElement;
var t=localStorage.getItem('prism-theme');if(t)r.setAttribute('data-theme',t);
var d=localStorage.getItem('prism-drawer');if(innerWidth<=1100)r.setAttribute('data-drawer','closed');else if(d)r.setAttribute('data-drawer',d);
})();`;

const JS = `
(function(){
var d=document,r=document.documentElement,view=d.getElementById('view'),crumb=d.querySelector('.crumb');
function csrf(){return (d.querySelector('meta[name=csrf]')||{}).content||'';}
var toastTimer=0;
var ERRMAP={bad_response:'响应异常，正在重试',login_required:'请先登录',csrf_invalid:'请先登录',permission_denied:'响应异常，请重试',already_handled:'该举报已被其他管理处理',already_reported:'您已举报过该内容',title_locked:'头衔未解锁',cooldown:'发送过于频繁',target_not_found:'目标不存在',not_found:'内容不存在',missing_fields:'信息不完整',forbidden:'响应异常，请重试'};
function errmsg(j){return (j&&j.message)||ERRMAP[j&&j.error]||(j&&j.error)||'操作未完成';}
function toast(m){var e=d.querySelector('.toast');if(!e)return;clearTimeout(toastTimer);
e.textContent=String(m||'');var bar=d.createElement('i');bar.className='tbar';e.appendChild(bar);
e.className='toast';void e.offsetWidth;e.className='toast show';
toastTimer=setTimeout(function(){e.className='toast hide';setTimeout(function(){if(e.className==='toast hide')e.className='toast';},320);},2800);}
function dispatch(n){d.dispatchEvent(new Event(n));}
function setDrawer(v){r.setAttribute('data-drawer',v);localStorage.setItem('prism-drawer',v);}
var dt=d.querySelector('[data-theme-toggle]');
if(dt)dt.onclick=function(){var n=r.getAttribute('data-theme')==='light'?'dark':'light';r.setAttribute('data-theme',n);localStorage.setItem('prism-theme',n);};
var db=d.querySelector('[data-drawer-toggle]'),scrim=d.querySelector('.drawer-scrim');
if(db)db.onclick=function(){setDrawer(r.getAttribute('data-drawer')==='open'?'closed':'open');};
if(scrim)scrim.onclick=function(){setDrawer('closed');};
function setActive(url){
var p=url.split('?')[0];
d.querySelectorAll('.sidebar a.sn').forEach(function(a){
var h=a.getAttribute('href')||'';
a.classList.toggle('on',p==='/'?h==='/':(h!=='/'&&p.indexOf(h)===0));
});
}
var busy=false;
function nav(url,push){
if(busy)return;busy=true;
unmountSkins();view.innerHTML='';r.setAttribute('data-loading','1');dispatch('prism-load-start');
if(innerWidth<=1100)setDrawer('closed');
fetch(url,{headers:{'x-prism-frag':'1'}}).then(function(res){return res.text().then(function(t){return{res:res,t:t}});}).then(function(o){
view.innerHTML=o.t;observeSkins();requestAnimationFrame(observeSkins);
var ti=o.res.headers.get('x-prism-title');if(ti&&crumb)crumb.innerHTML=decodeURIComponent(ti);
var tc=o.res.headers.get('x-prism-csrf');if(tc){var mt=d.querySelector('meta[name=csrf]');if(mt)mt.content=tc;}
if(push!==false)history.pushState({},'',url);
setActive(url);scrollTo({top:0,behavior:'auto'});
}).catch(function(){location.href=url;}).then(function(){
busy=false;r.setAttribute('data-loading','0');dispatch('prism-load-end');
});
}
d.addEventListener('click',function(ev){
var bt=ev.target.closest('[data-3d-back]');
if(bt){ev.preventDefault();ev.stopPropagation();switchBack(bt.getAttribute('data-3d-back'));return;}
var z0=ev.target.closest('[data-zoom]');
if(z0){var s0=z0.getAttribute('src')||'';if(s0){ev.preventDefault();ev.stopPropagation();lbOpen(s0,z0.tagName==='VIDEO');return;}}
var sr=ev.target.closest('[data-skin-retry]');
if(sr){ev.preventDefault();ev.stopPropagation();skinFallback=false;skinReady=false;
d.querySelectorAll('.skin3d').forEach(function(el){delete el.dataset.mounted;var m=el.querySelector('.skin3dmsg');if(m){m.removeAttribute('data-skin-retry');m.hidden=true;}});
loadSkinLib(0);return;}
var a=ev.target.closest('a[href]');
if(a){
var h=a.getAttribute('href');
if(a.hasAttribute('data-no-spa')||a.target==='_blank'||a.hasAttribute('data-confirm')||a.hasAttribute('data-copy'))return;
if(h&&(h.toLowerCase().indexOf('http://')===0||h.toLowerCase().indexOf('https://')===0)){var hu;try{hu=new URL(h).hostname.toLowerCase();}catch(e){return;}
var wls=String(r.getAttribute('data-whitelist')||'').split(',').map(function(w){return w.trim().toLowerCase();}).filter(Boolean),ok=false;
if(hu)ok=wls.some(function(w){return hu===w||hu.slice(-(w.length+1))==='.'+w;});
if(!ok&&!a.hasAttribute('download')){ev.preventDefault();nav('/go?u='+encodeURIComponent(h));return;}return;}
if(h&&h.charAt(0)==='/'&&!h.startsWith('//')&&!/^\\/(d|auth|api|textures|raw|skin|cape|csl)\\//.test(h)){
ev.preventDefault();nav(h);return;
}
}
var mi=ev.target.closest('[data-media-insert]');
if(mi){var mb=mi.closest('[data-media-box]');if(mb)insertTag(mi.getAttribute('data-media-insert'),mb);return;}
var c=ev.target.closest('[data-copy]');
if(c){var v=c.getAttribute('data-copy');if(navigator.clipboard)navigator.clipboard.writeText(v);toast('已复制链接');}
var f=ev.target.closest('[data-confirm]');
if(f&&!confirm(f.getAttribute('data-confirm')||'确定继续？'))ev.preventDefault();
});
addEventListener('popstate',function(){nav(location.pathname+location.search,false);});
function insertTag(kind,box){
var url=String((box.querySelector('[data-media-url]')||{}).value||'').trim();
var attrs=String((box.querySelector('[data-media-attrs]')||{}).value||'').trim();
var ta=box.closest('form').querySelector('textarea[name=content]');if(!ta)return;
var tag='';
if(kind==='image')tag=url?'![]('+url+')':'';
else if(kind==='video'||kind==='audio')tag=url?'<'+kind+' src="'+url+'"'+(attrs?' '+attrs:'')+'></'+kind+'>':'';
else {var bt=String.fromCharCode(96);tag=bt+bt+bt+'\\n'+attrs+'\\n'+bt+bt+bt;}
if(!tag)return;
ta.value=(ta.value.trimEnd()?ta.value.trimEnd()+'\\n\\n':'')+tag+'\\n';
ta.focus();ta.setSelectionRange(ta.value.length,ta.value.length);
}
function dlHidden(box){
var off=(box.querySelector('[data-dl-official]')||{}).checked||false;
var gv=function(k){return String((box.querySelector('[data-dl-'+k+']')||{}).value||'').trim().toLowerCase();};
var ver=gv('version'),ld=gv('loader'),env=gv('env');
box.querySelectorAll('.vfold').forEach(function(f){
var mc=String((f.querySelector('.vfmc')||{}).textContent||'').toLowerCase();
var fld=String((f.querySelector('.vfloader')||{}).textContent||'').toLowerCase();
var rows=[...f.querySelectorAll('.vfile')];
rows.forEach(function(r){
var ok=true;
if(off&&r.textContent.indexOf('正式版')<0)ok=false;
if(ver&&String(r.dataset.ver||'').toLowerCase().indexOf(ver)<0)ok=false;
if(ld&&String(r.dataset.loader||'').toLowerCase().indexOf(ld)<0)ok=false;
if(env==='client'&&String(r.dataset.env||'').toLowerCase()!=='client'&&String(r.dataset.env||'').toLowerCase()!=='both')ok=false;
if(env==='server'&&String(r.dataset.env||'').toLowerCase()!=='server'&&String(r.dataset.env||'').toLowerCase()!=='both')ok=false;
r.hidden=!ok;
});
f.hidden=(!!ver&&mc.indexOf(ver)<0)||(!!ld&&fld.indexOf(ld)<0)||!rows.some(function(r){return !r.hidden;});
});
}
d.addEventListener('input',function(ev){
var t=ev.target;if(!t.matches||!t.matches('[data-dl-version],[data-dl-loader],[data-dl-env]'))return;
var box=t.closest('.dlarea');if(box)dlHidden(box);
});
d.addEventListener('change',function(ev){
var t=ev.target;
if(t.matches&&t.matches('[data-dl-version],[data-dl-loader],[data-dl-env]')){var bx=t.closest('.dlarea');if(bx)dlHidden(bx);}
});
d.addEventListener('click',function(ev){
var rb=ev.target.closest('[data-reply-open]');
if(rb){ev.preventDefault();var box=d.querySelector('[data-reply-box]');if(box){box.hidden=!box.hidden;if(!box.hidden){var ta=box.querySelector('textarea');if(ta)setTimeout(function(){ta.focus()},80);}}return;}
});
d.addEventListener('change',function(ev){
var o=ev.target;
if(o.matches&&o.matches('[data-skin-type]')){syncSkinType();return;}
if(o.matches&&o.matches('[data-dl-official]')){var box=o.closest('.dlarea');if(box)dlHidden(box);return;}
var input=ev.target;
if(!input.matches||!input.matches('input[type=file]'))return;
var up=input.closest('[data-upload]');if(!up)return;
var bucket=up.querySelector('[name=bucket_id]'),status=up.querySelector('[data-upload-status]'),bar=up.querySelector('.progress i'),kind=up.getAttribute('data-upload');
var put=function(n,v){var e=up.querySelector('[name='+n+']')||d.querySelector('[name='+n+']');if(e)e.value=v;};
var f=input.files&&input.files[0];if(!f)return;
status.textContent='正在申请上传地址…';bar.style.width='8%';
fetch('/api/uploads/presign',{method:'POST',headers:{'content-type':'application/json','x-csrf-token':csrf()},body:JSON.stringify({kind:kind,filename:f.name,size:f.size,contentType:f.type,bucket_id:bucket?bucket.value:''})})
.then(function(x){return x.json();}).then(function(j){
if(!j.ok)throw new Error(j.error||'申请失败');
status.textContent='正在签名上传…';bar.style.width='30%';
return fetch('/api/uploads/put',{method:'POST',credentials:'same-origin',headers:{'content-type':f.type||'application/octet-stream','accept':'application/json','x-prism-api':'1','x-prism-upload-key':j.key,'x-prism-upload-bucket':String(j.bucketId)},body:f})
.then(function(u){return u.text().then(function(t){try{return JSON.parse(t);}catch(e){return{ok:false};}});}).then(function(a){
if(a.ok)return{j:j,sha:a.sha512};
// 同源签名通道异常时才尝试跨域预签名 PUT
return fetch(j.uploadUrl,{method:'PUT',headers:{'content-type':f.type||'application/octet-stream'},body:f}).then(function(u){if(!u.ok)throw new Error('上传失败 '+u.status);return j;}).then(function(jj){
return f.arrayBuffer().then(function(buf){return crypto.subtle.digest('SHA-512',buf).then(function(h){return{j:jj,sha:Array.from(new Uint8Array(h)).map(function(x){return x.toString(16).padStart(2,'0')}).join('')};});});
});
});
}).then(function(o){
bar.style.width='100%';
if(o.j.png){var pwa=up.querySelector('[name=png_width]')||d.querySelector('[name=png_width]'),pha=up.querySelector('[name=png_height]')||d.querySelector('[name=png_height]');if(pwa)pwa.value=o.j.png.width||'';if(pha)pha.value=o.j.png.height||'';}
if(kind==='skin'&&o.j.png){
var st=d.querySelector('[data-skin-type]');
if(st&&o.j.png.width&&o.j.png.height&&Math.abs(o.j.png.width/o.j.png.height-2)<0.02){st.value='cape';syncSkinType();}
}
if(kind==='avatar'){
status.textContent='正在保存头像…';
return fetch('/api/me/avatar',{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','accept':'application/json','x-prism-api':'1'},body:JSON.stringify({url:o.j.directUrl,key:o.j.key})}).then(function(x){return x.json();}).then(function(j){if(!j.ok)throw new Error(errmsg(j));status.textContent='头像已更新';nav('/me');});
}
put('object_key',o.j.key);put('bucket_id_hidden',o.j.bucketId);put('direct_url',o.j.directUrl);put('file_name',f.name);put('file_size',f.size);put('sha512',o.sha);put('hash',o.sha.slice(0,32));
status.textContent='已上传：'+f.name;toast('上传完成，可提交发布');
}).catch(function(e){status.textContent='上传失败：'+e.message;bar.style.width='0';toast(e.message);});
});

d.addEventListener('submit',function(ev){
var gf=ev.target.closest('form[data-spa-form]');
if(gf){ev.preventDefault();var qp=new URLSearchParams();new FormData(gf).forEach(function(v,k){if(String(v).trim()!=='')qp.set(k,String(v));});var act=gf.getAttribute('action')||location.pathname;nav(act+(qp.toString()?'?'+qp.toString():''));return;}
var form=ev.target.closest('[data-json-form]');if(!form)return;
ev.preventDefault();
var btn=form.querySelector('[type=submit]');
if(btn&&btn.disabled)return;
var o={};new FormData(form).forEach(function(v,k){o[k]=v;});
var done=spinOn(btn);
var isHandle=String(form.action||'').indexOf('/api/reports/')>=0&&String(form.action||'').indexOf('/handle')>=0;
var isReport=String(form.action||'').indexOf('/api/reports')>=0;
var handleBack=String(location.pathname).indexOf('/admin')===0?'/admin/reports':(String(location.pathname).indexOf('/manage')===0?'/manage/reports':(location.pathname+location.search));
function ignoreHandle(){done();nav(handleBack);}
fetch(form.action,{method:'POST',redirect:'manual',credentials:'same-origin',headers:{'content-type':'application/json','accept':'application/json','x-prism-api':'1','x-csrf-token':csrf()},body:JSON.stringify(o)})
.then(function(x){
if(x.type==='opaqueredirect'||x.status===0||(x.status>=300&&x.status<400)||(x.redirected&&String(x.url||'').indexOf('/login')>=0)){toast('会话已过期，请重新登录');setTimeout(function(){location.href='/login?next='+encodeURIComponent(location.pathname);},900);done();return null;}
return x.text().then(function(t){try{return JSON.parse(t);}catch(e){return {ok:false,error:x.status===401?'login_required':(x.status>=500?'server_error':'permission_denied'),silent:true};}});})
.then(function(j){
if(!j){return;}
if(!j.ok){
if(j.silent){ignoreHandle();return;}
if(j.error==='server_error'&&j.detail){toast('服务器内部错误：'+j.detail);done();return;}
if(j.error==='login_required'){toast('请先登录');done();setTimeout(function(){location.href='/login?next='+encodeURIComponent(location.pathname);},800);return;}
if(!form.hasAttribute('data-native-retry')&&(j.error==='bad_response'||j.error==='permission_denied'||j.error==='forbidden'||j.error==='csrf_invalid'||j.error==='server_error')){
done();toast('响应异常，正在重试');form.setAttribute('data-native-retry','1');
setTimeout(function(){try{HTMLFormElement.prototype.submit.call(form);}catch(e){toast(errmsg(j));}},420);return;}
toast(errmsg(j));done();if(!form.hasAttribute('data-json-stay'))nav(handleBack);return;}
if(isHandle){toast('已处理：'+(j.label||'驳回'));done();nav(handleBack);return;}
else if(String(form.action||'').indexOf('/api/reports')>=0){toast('举报已提交');}
else if(form.hasAttribute('data-json-stay')){toast('已提交');}
if(form.hasAttribute('data-json-stay')){done();return;}
nav(j.url||'/me');
}).catch(function(e){if(isReport){ignoreHandle();return;}toast('网络异常，请重试');done();});
});
var SKIN_CDNS=[
'/assets/skinview3d.js',
'https://cdn.jsdelivr.net/npm/skinview3d@3.4.1/bundles/skinview3d.bundle.js',
'https://fastly.jsdelivr.net/npm/skinview3d@3.4.1/bundles/skinview3d.bundle.js',
'https://unpkg.com/skinview3d@3.4.1/bundles/skinview3d.bundle.js'
];
var skinIO=null,skinViewers=[],SKIN_MAX=6,skinReady=false,skinFallback=false,skinRetry=0,skinTried=0;
function loadSkinLib(i){
if(window.skinview3d&&window.skinview3d.SkinViewer){skinReady=true;observeSkins();return;}
if(i>=SKIN_CDNS.length){if(skinTried<1){skinTried++;skinRetry=setTimeout(function(){skinFallback=false;loadSkinLib(0);},1600);}else fallbackSkins();return;}
var s=d.createElement('script');s.src=SKIN_CDNS[i];s.async=true;
s.onload=function(){if(window.skinview3d&&window.skinview3d.SkinViewer){skinReady=true;observeSkins();}else loadSkinLib(i+1);};
s.onerror=function(){try{s.remove();}catch(e){}loadSkinLib(i+1);};
d.head.appendChild(s);
}
function fallbackSkins(){
skinFallback=true;
d.querySelectorAll('.skin3d').forEach(function(el){
var c=el.querySelector('canvas');if(c)c.remove();
el.classList.remove('has3d');
var m=el.querySelector('.skin3dmsg');if(m){m.hidden=true;m.removeAttribute('data-skin-retry');}
delete el.dataset.mounted;
});
}
function texSources(el){
try{var a=JSON.parse(el.dataset.srcs||'[]');if(a.length)return a;}catch(e){}
return el.dataset.tex?[el.dataset.tex]:[];
}
function baseSources(el){
var a=(el.dataset.baseSkin||'https://assets.mojang.com/SkinTemplates/steve.png');
return [a,'/tex/steve/1','/tex/default/1'].filter(Boolean);
}
function fetchTex(srcs,i){
if(i>=srcs.length)return Promise.reject(new Error('tex_exhausted'));
return fetch(srcs[i],{mode:'cors',credentials:'omit',cache:'force-cache'}).then(function(r){
if(!r.ok)throw new Error('bad_status');return r.arrayBuffer();
}).then(function(buf){
var u=new Uint8Array(buf);
if(u.length<8||u[0]!==137||u[1]!==80||u[2]!==78||u[3]!==71)throw new Error('not_png');
return URL.createObjectURL(new Blob([buf],{type:'image/png'}));
}).catch(function(){return fetchTex(srcs,i+1);});
}
function unmountSkins(){
skinViewers.forEach(function(o){try{o.v.dispose();}catch(e){}try{o.cv.remove();}catch(e){}(o.blobs||[o.blob]).forEach(function(u){if(u)try{URL.revokeObjectURL(u);}catch(e){}});});
skinViewers=[];
if(skinIO){skinIO.disconnect();skinIO=null;}
}
function dropSkin(el){
var i=skinViewers.findIndex(function(o){return o.el===el;});
if(i<0)return;
var o=skinViewers[i];try{o.v.dispose();}catch(e){}try{o.cv.remove();}catch(e){}
(o.blobs||[o.blob]).forEach(function(u){if(u)try{URL.revokeObjectURL(u);}catch(e){}});
skinViewers.splice(i,1);delete el.dataset.mounted;
var m=el.querySelector('.skin3dmsg');if(m)m.hidden=true;
el.classList.remove('has3d');
}
function mountSkin(el){
if(el.dataset.mounted||skinViewers.length>=SKIN_MAX||!skinReady||skinFallback)return;
var S=window.skinview3d;
el.dataset.mounted='1';
var rect=el.getBoundingClientRect(),w=Math.round(el.clientWidth||rect.width||220),h=Math.round(el.clientHeight||rect.height||w);
var cv=d.createElement('canvas');
cv.className='skin3dcanvas';cv.width=w;cv.height=h;el.insertBefore(cv,el.firstChild);
var msg=el.querySelector('.skin3dmsg');
try{
var v=new S.SkinViewer({canvas:cv,width:w,height:h,model:'auto-detect',fov:50,zoom:.9,enableControls:true});
if(v.controls){v.controls.enableZoom=false;v.controls.enablePan=false;v.controls.enableRotate=true;v.controls.enableDamping=true;}
v.autoRotate=true;v.autoRotateSpeed=.6;
if(v.globalLight)v.globalLight.intensity=3;
if(v.cameraLight)v.cameraLight.intensity=.6;
if(S.WalkingAnimation)try{v.animation=new S.WalkingAnimation();}catch(e){}
var rec={el:el,cv:cv,v:v,blobs:[],cape:null,base:null};
skinViewers.push(rec);
var capeMode=el.dataset.skinKind==='cape';
var finish=function(){if(!el.isConnected)return dropSkin(el);cv.style.opacity='1';el.classList.add('has3d');if(msg)msg.hidden=true;};
var tex=fetchTex(texSources(el),0);
var base=capeMode?fetchTex(baseSources(el),0):null;
Promise.all([base,tex]).then(function(a){
if(!el.isConnected){a.forEach(function(u){if(u)URL.revokeObjectURL(u);});return dropSkin(el);}
var skinUrl=a[0],capeUrl=a[1];
if(skinUrl)rec.blobs.push(skinUrl);
if(capeUrl)rec.blobs.push(capeUrl);
if(capeMode){rec.base=skinUrl;rec.cape=capeUrl;}
if(capeMode){
var lp;try{lp=v.loadSkin(skinUrl,{model:'auto-detect'});}catch(e){lp=v.loadSkin(skinUrl);}
return Promise.resolve(lp).then(function(){
var eq=el.dataset.backEquipment==='elytra'?'elytra':'cape';
try{v.loadCape(capeUrl,{backEquipment:eq});}catch(e){try{v.loadCape(capeUrl);}catch(x){}}
finish();
});
}
var lp2;try{lp2=v.loadSkin(capeUrl,{model:'auto-detect'});}catch(e){lp2=v.loadSkin(capeUrl);}
return Promise.resolve(lp2).then(finish);
}).catch(function(){dropSkin(el);showSkinRetry(el);});
}catch(e){try{cv.remove();}catch(x){}delete el.dataset.mounted;showSkinRetry(el);}
}
function showSkinRetry(el){
if(el.dataset.retried)return;
el.dataset.retried='1';
setTimeout(function(){if(el.isConnected){delete el.dataset.mounted;delete el.dataset.retried;if(el.classList.contains('has3d'))return;mountSkin(el);}},1400);
}
function switchBack(eq){
var el=d.querySelector('.skin3d[data-skin-kind="cape"]');
if(!el)return;
eq=eq==='elytra'?'elytra':'cape';
el.dataset.backEquipment=eq;
d.querySelectorAll('[data-3d-back]').forEach(function(b){var on=b.getAttribute('data-3d-back')===eq;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on?'true':'false');});
var rec=skinViewers.find(function(o){return o.el===el;});
if(rec&&rec.v&&rec.cape){
try{rec.v.loadCape(rec.cape,{backEquipment:eq});}catch(e){try{rec.v.loadCape(rec.cape);}catch(x){}}
return;
}
dropSkin(el);mountSkin(el);
}
function observeSkins(){
if(skinFallback){fallbackSkins();return;}
if(!skinReady||!window.IntersectionObserver)return;
if(!skinIO)skinIO=new IntersectionObserver(function(es){
es.forEach(function(e){if(e.isIntersecting)mountSkin(e.target);else dropSkin(e.target);});
},{rootMargin:'100px'});
d.querySelectorAll('.skin3d').forEach(function(el){skinIO.observe(el);});
}
addEventListener('resize',function(){
skinViewers.forEach(function(o){
var w=o.el.clientWidth||160,h=o.el.clientHeight||160;
try{o.v.setSize(w,h);}catch(e){}
});
});
loadSkinLib(0);addEventListener('load',function(){if(skinReady)observeSkins();});

function syncSkinType(){
var st=d.querySelector('[data-skin-type]');
if(!st)return;
var cape=st.value==='cape';
var eb=d.querySelector('[data-elytra-box]');if(eb)eb.hidden=!cape;
var lb=d.querySelector('[data-skin-upload-label]');if(lb)lb.textContent=cape?'披风 PNG（64×32 / 128×64，自动解析）':'皮肤 PNG（64×64 / 128×128）';
var vf=d.querySelector('[name=variant]');if(vf)vf.disabled=cape;
}
syncSkinType();

function spinOn(btn){if(!btn)return function(){};var old=btn.innerHTML;btn.disabled=true;btn.innerHTML='<i class="btnspin"></i>';return function(text){btn.disabled=false;btn.innerHTML=text===undefined?old:String(text);};}
function apiPost(url,data){return fetch(url,{method:'POST',credentials:'same-origin',headers:{'content-type':'application/json','accept':'application/json','x-prism-api':'1','x-csrf-token':csrf()},body:JSON.stringify(data||{})}).then(function(x){return x.text().then(function(t){try{return JSON.parse(t);}catch(e){return {ok:false};}});});}
var mailBtn=d.querySelector('[data-mail-toggle]'),mailPop=d.getElementById('mailpop');
function ago(t){var s=Math.max(0,Math.floor(Date.now()/1000)-Number(t||0));if(s<60)return s+' 秒前';if(s<3600)return Math.floor(s/60)+' 分钟前';if(s<86400)return Math.floor(s/3600)+' 小时前';if(s<2592000)return Math.floor(s/86400)+' 天前';return Math.floor(s/2592000)+' 个月前';}
function closeMail(){if(mailPop)mailPop.hidden=true;}
function renderMail(j){
var list=d.getElementById('mailpop-list');if(!list)return;
list.textContent='';
if(!j.ok||!j.items||!j.items.length){var e=d.createElement('div');e.className='mailpop-empty';e.textContent='暂无邮件';list.appendChild(e);}
else j.items.forEach(function(n){
var b=d.createElement('button');b.type='button';b.className='mailpop-item'+(n.read_at?'':' unread');b.setAttribute('data-mail-open','');b.setAttribute('data-id',String(n.id));
var t=d.createElement('b');t.textContent=n.title||'通知';
var p=d.createElement('p');p.textContent=String(n.body||'').replace(/\\s+/g,' ').slice(0,80);
var tm=d.createElement('time');tm.textContent=ago(n.created_at);
b.appendChild(t);b.appendChild(p);b.appendChild(tm);list.appendChild(b);
});
var c=d.querySelector('[data-mail-count]');if(c)c.textContent=j.unread?j.unread+' 条未读':'已读完';
var dot=mailBtn?mailBtn.querySelector('.dot'):null;
if(j.unread&&!dot&&mailBtn){var i=d.createElement('i');i.className='dot';mailBtn.appendChild(i);}
else if(!j.unread&&dot)dot.remove();
}
d.addEventListener('click',function(ev){if(mailPop&&!mailPop.hidden&&!ev.target.closest('.mailwrap'))closeMail();});
d.addEventListener('click',function(ev){
var mt=ev.target.closest('[data-mail-toggle]');
if(mt){ev.stopPropagation();if(mailPop){mailPop.hidden=!mailPop.hidden;if(!mailPop.hidden)fetch('/api/notifications').then(function(x){return x.json();}).then(renderMail).catch(function(){});}return;}
var mo=ev.target.closest('[data-mail-open]');
if(mo){ev.stopPropagation();var id=Number(mo.getAttribute('data-id')||0);var mdone=spinOn(mo);closeMail();apiPost('/api/mail/read',{id:id}).then(function(){mdone();nav('/mail');}).catch(mdone);return;}
var ma=ev.target.closest('[data-mail-all]');
if(ma){ev.stopPropagation();closeMail();nav('/mail');return;}
var rc=ev.target.closest('[data-report-reason]');
if(rc){var f=rc.closest('form');f.querySelectorAll('[data-report-reason]').forEach(function(e){e.classList.toggle('on',e===rc);e.setAttribute('aria-pressed',e===rc?'true':'false');});
var v=rc.getAttribute('data-report-reason'),h=f.querySelector('[name=reason]'),o=f.querySelector('[data-report-other]');
if(h)h.value=v==='其他'?'':v;if(o){o.hidden=v!=='其他';o.required=v==='其他';}return;}
function pick(sel,el,label){
d.querySelectorAll(sel).forEach(function(e){var on=e===el;e.classList.toggle('on',on);e.setAttribute('aria-pressed',on?'true':'false');var c=e.querySelector('.chip');if(c)c.remove();if(on){var q=d.createElement('span');q.className='chip b';q.textContent=label;e.appendChild(q);}});
var st=d.querySelector('[data-save-state]');if(st)st.textContent='有未保存的修改';
}
var pc=ev.target.closest('button[data-palette]');
if(pc){pick('.palcard',pc,'待保存');return;}
var tc=ev.target.closest('button[data-title]');
if(tc){pick('.tcard',tc,'待保存');return;}
var sv=ev.target.closest('[data-appearance-save]');
if(sv){var p=d.querySelector('.palcard.on'),t=d.querySelector('.tcard.on');
if(!p||!t){toast('请先选择主题和头衔');return;}
var sdone=spinOn(sv);apiPost('/api/appearance/save',{palette:p.getAttribute('data-palette'),title:t.getAttribute('data-title')}).then(function(j){
sdone();if(!j.ok){toast(errmsg(j)||'保存失败');return;}
r.setAttribute('data-palette',j.palette);localStorage.setItem('prism-palette',j.palette);if(window.prismParticle)prismParticle();
var tmp=d.createElement('div');tmp.innerHTML=j.badge||'';var nb=tmp.firstElementChild;
if(nb)d.querySelectorAll('.utitle').forEach(function(e){e.className=nb.className;e.innerHTML=nb.innerHTML;});
toast('已保存：'+j.name);nav('/appearance');}).catch(function(){sdone();toast('保存失败');});return;}
var lm=ev.target.closest('[data-login-mode]');
if(lm){var m=lm.getAttribute('data-login-mode'),f=lm.closest('form');if(!f)return;
f.querySelectorAll('[data-login-mode]').forEach(function(b){b.classList.toggle('btn-primary',b===lm);b.classList.toggle('on',b===lm);});
f.querySelector('[name=mode]').value=m;
var pw=f.querySelector('[data-pw-field]'),cd=f.querySelector('[data-code-field]');
if(pw)pw.hidden=m!=='password';if(cd)cd.hidden=m!=='code';return;}
var sc=ev.target.closest('[data-send-code]');
if(sc){var purpose=sc.getAttribute('data-send-code'),fo=sc.closest('form'),box=sc.closest('[data-code-field],.field')||fo;
var acc=(purpose==='register'||purpose==='email')?((fo.querySelector('[name=email]')||{}).value||''):((fo.querySelector('[name=account]')||{}).value||'');
var scdone=spinOn(sc);apiPost('/api/auth/code',{account:acc,purpose:purpose}).then(function(j){
if(!j.ok){scdone();if(j.error!=='cooldown')toast(errmsg(j));return;}
var left=60,iv=setInterval(function(){left--;sc.disabled=left>0;sc.textContent=left>0?left+'s':'获取验证码';if(left<=0)clearInterval(iv);},1000);scdone('60s');sc.disabled=true;}).catch(function(){scdone();});return;}
var eb=ev.target.closest('[data-egg-btn]');
if(eb){var et=Date.now();
if(!window.__eggT||et-window.__eggT>8000)window.__eggN=0;
window.__eggT=et;window.__eggN=(window.__eggN||0)+1;
if(window.__eggN>=5){window.__eggN=0;var ebdone=spinOn(eb);
apiPost('/api/appearance/egg',{}).then(function(j){ebdone();if(j.ok&&j.unlocked&&location.pathname==='/appearance')nav('/appearance');}).catch(function(){ebdone();});}
return;}
var ma=ev.target.closest('[data-mail-check-all]');
if(ma){var ck=d.querySelectorAll('[data-mail-check]');for(var i=0;i<ck.length;i++)ck[i].checked=ma.checked;return;}
var md=ev.target.closest('[data-mail-del]');
if(md){var ids=[];var cc=d.querySelectorAll('[data-mail-check]');for(var q=0;q<cc.length;q++)if(cc[q].checked)ids.push(Number(cc[q].value));
if(!ids.length){toast('请先选择邮件');return;}
var mddone=spinOn(md);apiPost('/api/mail/delete',{ids:ids}).then(function(j){mddone();if(j.ok){nav('/mail');}else toast(errmsg(j));}).catch(function(e){mddone();});return;}
var mc=ev.target.closest('[data-mail-clear]');
if(mc){var mcdone=spinOn(mc);apiPost('/api/mail/delete',{all:true}).then(function(j){mcdone();if(j.ok)nav('/mail');else toast(errmsg(j));}).catch(function(){mcdone();});return;}
var mr=ev.target.closest('[data-mail-read]');
if(mr){var id=Number(mr.getAttribute('data-id')||0);var mrdone=spinOn(mr);apiPost('/api/mail/read',{id:id}).then(function(j){mrdone();if(j.ok)nav('/mail');}).catch(mrdone);return;}
});
d.addEventListener('submit',function(ev){
var f=ev.target.closest('form[data-json-form]');if(!f)return;
var o=f.querySelector('[data-report-other]'),h=f.querySelector('[name=reason]');
if(o&&!o.hidden&&h&&String(h.value||'')==='')h.value=o.value;
},true);
var lb=null,lbScale=1,lbX=0,lbY=0,lbPinch=0,lbLastX=0,lbLastY=0;
function lbApply(){if(!lb)return;var m=lb.querySelector('.lbmedia');if(m)m.style.transform='translate('+lbX+'px,'+lbY+'px) scale('+lbScale+')';}
function lbClose(){if(lb){lb.remove();lb=null;lbScale=1;lbX=0;lbY=0;}}
function lbOpen(src,isVideo){
lbClose();lb=d.createElement('div');lb.id='prism-lb';
var close=d.createElement('button');close.className='lbclose';close.type='button';close.textContent='×';close.onclick=lbClose;lb.appendChild(close);
var m=d.createElement(isVideo?'video':'img');m.className='lbmedia';m.src=src;if(isVideo){m.controls=true;m.autoplay=true;m.playsInline=true;}
lb.appendChild(m);d.body.appendChild(lb);
lb.addEventListener('click',function(e){if(e.target===lb)lbClose();});
lb.addEventListener('dblclick',function(){lbScale=lbScale>1?1:2.5;lbApply();});
lb.addEventListener('touchstart',function(e){
if(e.touches.length===2){var a=e.touches[0],b=e.touches[1];lbPinch=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);}
else if(e.touches.length===1){lbLastX=e.touches[0].clientX;lbLastY=e.touches[0].clientY;}
},{passive:true});
lb.addEventListener('touchmove',function(e){
if(e.touches.length===2&&lbPinch){var a=e.touches[0],b=e.touches[1],v=Math.hypot(a.clientX-b.clientX,a.clientY-b.clientY);
lbScale=Math.max(.5,Math.min(6,lbScale*v/lbPinch));lbPinch=v;lbApply();e.preventDefault();}
else if(e.touches.length===1&&lbScale>1){lbX+=e.touches[0].clientX-lbLastX;lbY+=e.touches[0].clientY-lbLastY;lbLastX=e.touches[0].clientX;lbLastY=e.touches[0].clientY;lbApply();e.preventDefault();}
},{passive:false});
lb.addEventListener('touchend',function(){lbPinch=0;});
}
d.addEventListener('click',function(ev){var z=ev.target.closest('[data-zoom]');if(!z)return;
var src=z.getAttribute('src')||'';if(!src)return;ev.preventDefault();ev.stopPropagation();lbOpen(src,z.tagName==='VIDEO');});
addEventListener('keydown',function(e){if(e.key==='Escape')lbClose();});
d.addEventListener('click',function(ev){
var sum=ev.target.closest('summary');if(!sum)return;
var det=sum.parentElement;if(!det||det.tagName!=='DETAILS'||det.getAttribute('data-animating')==='1')return;
if(r.getAttribute('data-reduce-motion')==='1')return;
var body=det.querySelector('.foldbody,.filters,.replyform')||det.lastElementChild;
if(!body||!body.animate){return;}
ev.preventDefault();
det.setAttribute('data-animating','1');
var clean=function(){body.style.overflow='';body.style.height='';det.removeAttribute('data-animating');};
var E='cubic-bezier(.16,.9,.28,1)';
if(det.open){
var h1=body.scrollHeight;body.style.overflow='hidden';
var a1=body.animate([{height:h1+'px',opacity:1,transform:'none'},{height:'0px',opacity:0,transform:'translateY(-10px)'}],{duration:300,easing:E});
a1.onfinish=function(){det.open=false;clean();};a1.oncancel=clean;
}else{
det.open=true;var h2=body.scrollHeight;body.style.overflow='hidden';
var a2=body.animate([{height:'0px',opacity:0,transform:'translateY(-12px)'},{height:h2+'px',opacity:1,transform:'none'}],{duration:340,easing:E});
a2.onfinish=clean;a2.oncancel=clean;
}
},true);
window.prismNav=nav;
})();
`;

const THREE_INIT = `
(function(){
var canvas=document.getElementById('prism-bg'),T=window.THREE;
if(!canvas||!T){canvas&&(canvas.style.display='none');return;}
var renderer,scene,cam,pts,geo,mat,base,pos,tex,N=320,i,k=0;
try{renderer=new T.WebGLRenderer({canvas:canvas,alpha:true,antialias:false});}catch(e){canvas.style.display='none';return;}
renderer.setPixelRatio(Math.min(devicePixelRatio||1,1.6));renderer.setSize(innerWidth,innerHeight);
var cv=document.createElement('canvas');cv.width=cv.height=64;
var c=cv.getContext('2d'),g=c.createRadialGradient(32,32,0,32,32,32);
g.addColorStop(0,'rgba(255,255,255,1)');g.addColorStop(.55,'rgba(255,255,255,.9)');g.addColorStop(1,'rgba(255,255,255,0)');
c.fillStyle=g;c.fillRect(0,0,64,64);
tex=new T.CanvasTexture(cv);
scene=new T.Scene();cam=new T.PerspectiveCamera(60,innerWidth/innerHeight,1,1600);cam.position.z=470;
pos=new Float32Array(N*3);base=new Float32Array(N*3);
for(i=0;i<N;i++){
var a=Math.random()*Math.PI*2,r2=120+Math.random()*520;
base[i*3]=Math.cos(a)*r2*1.35;base[i*3+1]=Math.sin(a)*r2*.72;base[i*3+2]=(Math.random()-.5)*420;
pos[i*3]=base[i*3];pos[i*3+1]=base[i*3+1];pos[i*3+2]=base[i*3+2];
}
geo=new T.BufferGeometry();geo.setAttribute('position',new T.BufferAttribute(pos,3));
var pc=(getComputedStyle(document.documentElement).getPropertyValue('--particle')||'#9a8cff').trim()||'#9a8cff';
mat=new T.PointsMaterial({color:pc,size:6,map:tex,transparent:true,opacity:.66,sizeAttenuation:true,depthWrite:false,blending:T.AdditiveBlending});
pts=new T.Points(geo,mat);scene.add(pts);
window.prismParticle=function(){try{mat.color.set((getComputedStyle(document.documentElement).getPropertyValue('--particle')||'#9a8cff').trim()||'#9a8cff');}catch(e){}};
var focus=0;
document.addEventListener('prism-load-start',function(){focus=1;});
document.addEventListener('prism-load-end',function(){focus=0;});
addEventListener('resize',function(){cam.aspect=innerWidth/innerHeight;cam.updateProjectionMatrix();renderer.setSize(innerWidth,innerHeight);});
var tick=0,vw=0;
function metrics(){vw=2*470*Math.tan(Math.PI/6)*(innerWidth/innerHeight);}
metrics();addEventListener('resize',metrics);
(function loop(){
requestAnimationFrame(loop);tick+=.016;k+=((focus?1:0)-k)*.075;
var side=(document.documentElement.getAttribute('data-drawer')==='open'&&innerWidth>1100)?232:0;
var shift=(side/2)/innerWidth*vw;
for(i=0;i<N;i++){
var j=i*3,ang=(i/N)*Math.PI*2*3+tick*2.4,R=58+(i%9)*4.2;
var cx=Math.cos(ang)*R+shift*k,cy=Math.sin(ang)*R,cz=Math.sin(ang*1.7)*16;
var bx=base[j]+Math.sin(tick*.55+i*.13)*7,by=base[j+1]+Math.cos(tick*.44+i*.13)*7,bz=base[j+2];
var tx=bx+(cx-bx)*k,ty=by+(cy-by)*k,tz=bz+(cz-bz)*k;
pos[j]+=(tx-pos[j])*.085;pos[j+1]+=(ty-pos[j+1])*.085;pos[j+2]+=(tz-pos[j+2])*.085;
}
geo.attributes.position.needsUpdate=true;
pts.rotation.y+=.0006+k*.004;
mat.opacity=.66+k*.28;mat.size=6+k*2.2;
renderer.render(scene,cam);
})();
})();
`;

export const NAV = [
  ['/', '首页', ''], ['/mods', '模组', ''], ['/skins', '皮肤', ''], ['/me', '个人中心', ''], ['/appearance', '个性化', ''],
];

export async function layout(ctx, o = {}) {
  const s = o.settings || {};
  const csrf = await csrfToken(ctx);
  const user = ctx.user;
  const activePath = o.activePath || ctx.url.pathname;
  const navHtml = NAV.map(([h, t, ico]) => {
    const on = activePath === '/' ? h === '/' : (h !== '/' && activePath.startsWith(h));
    return `<a class="sn ${on ? 'on' : ''}" href="${h}"><span class="ico">${ico}</span>${t}</a>`;
  }).join('');
  const staffNav = isOwner(ctx)
    ? `<div class="group">管理</div><a class="sn ${activePath.startsWith('/admin') ? 'on' : ''}" href="/admin"><span class="ico"></span>后台</a>`
    : isAdmin(ctx) ? `<a class="sn ${activePath.startsWith('/manage') ? 'on' : ''}" href="/manage"><span class="ico"></span>管理权</a>` : '';
  const crumb = o.crumb || o.title || s.site_name || '首页';
  const account = user
    ? `<a href="/me" title="个人中心"><span class="avatar" style="width:34px;height:34px;font-size:13px">${user.avatar ? `<img class="avatar" src="${esc(user.avatar)}" width="34" height="34" alt="">` : esc(String(user.username || 'U').slice(0, 1).toUpperCase())}</span></a>`
    : `<a class="btn btn-sm btn-primary" href="/login">登录</a>`;
  const body = o.body || '';
  const pal = user && ['sakura','stone','peach'].includes(user.palette) ? user.palette : 'ink';
  const palAttr = ` data-palette="${esc(pal)}"`;
  let unread = 0, notes = [];
  if (user) {
    const ur = await ctx.database.get('SELECT COUNT(*) AS n FROM notifications WHERE user_id=? AND read_at IS NULL', [user.id]);
    unread = Number(ur?.n || 0);
    notes = await ctx.database.all('SELECT id,title,body,read_at,created_at FROM notifications WHERE user_id=? ORDER BY id DESC LIMIT 8', [user.id]);
  }
  let wl = String(s.link_whitelist || '');
  try { wl += ',' + new URL(ctx.env.BASE_URL || 'https://localhost').hostname; } catch {}
  const mailSvg = `<svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="m22 7-8.991 5.727a2 2 0 0 1-2.009 0L2 7"/><rect x="2" y="4" width="20" height="16" rx="2"/></svg>`;
  const mailItems = notes.length ? notes.map(n => `<button class="mailpop-item ${n.read_at ? '' : 'unread'}" type="button" data-mail-open data-id="${n.id}"><b>${esc(n.title)}</b><p>${esc(String(n.body || '').replace(/\s+/g, ' ').slice(0, 80))}</p><time>${timeAgo(n.created_at)}</time></button>`).join('') : `<div class="mailpop-empty">${user ? '暂无邮件' : '登录后查看站内邮件'}</div>`;
  const mail = `<div class="mailwrap"><button class="btn btn-sm btn-ghost mailicon" type="button" data-mail-toggle title="站内邮件" aria-label="站内邮件">${mailSvg}${unread ? '<i class="dot"></i>' : ''}</button></div>`;
  const mailPop = `<div class="mailpop" id="mailpop" hidden><div class="mailpop-h">站内邮件<span data-mail-count>${unread ? unread + ' 条未读' : '已读完'}</span></div><div class="mailpop-list" id="mailpop-list">${mailItems}</div>${user ? '<button class="mailpop-foot" type="button" data-mail-all>查看全部邮件</button>' : ''}</div>`;
  if (ctx.frag) {
    ctx.headers.set('x-prism-title', encodeURIComponent(crumb));
    if (ctx.user) { ctx.headers.set('x-prism-csrf', await csrfToken(ctx)); }
    return `<div class="view-in">${body}</div>`;
  }
  return `<!doctype html><html lang="zh-CN" data-theme="dark" data-drawer="open"${palAttr} data-whitelist="${esc(wl)}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="csrf" content="${csrf}"><meta name="prism-ver" content="37"><link rel="icon" href="${LOGO}"><title>${esc(o.title || s.site_name || 'xfan mc')}</title><style>${CSS}</style><script>${HEAD_INIT}</script></head><body>
<canvas id="prism-bg"></canvas><div class="drawer-scrim"></div>
<aside class="sidebar"><a class="logo" href="/"><img class="logoimg" src="${LOGO}" alt=""><span>${esc(s.site_name || 'xfan mc')}</span></a><div class="group">导航</div>${navHtml}${staffNav}<div class="drawer-status">正在切换页面…</div><button class="foot" type="button" data-egg-btn>by xfan</button></aside>
<div class="main"><header class="topbar"><div class="lead"><button class="btn btn-sm btn-ghost navicon" data-drawer-toggle title="展开/收起侧栏"><i></i></button></div><div class="crumb">${esc(crumb)}</div><div class="actions">${mail}<button class="btn btn-sm btn-ghost themeicon" data-theme-toggle title="切换亮暗色"><i></i></button>${account}</div></header>
<div class="view" id="view"><div class="view-in">${body}</div></div></div>
<div class="loader"><div class="spin"></div></div><div class="toast"></div>${mailPop}<script>${JS}</script><script src="https://cdnjs.cloudflare.com/ajax/libs/three.js/r128/three.min.js"></script><script>${THREE_INIT}</script></body></html>`;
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

export function groupNav(url, group, groups) {
  if (groups <= 1) return '';
  return `<div class="pager"><span class="tiny muted">共 ${groups} 组</span>${group > 1 ? `<a href="${esc(url)}&group=${group - 1}">← 上一组</a>` : ''}<span class="on">${group} / ${groups}</span>${group < groups ? `<a href="${esc(url)}&group=${group + 1}">下一组 →</a>` : ''}</div>`;
}

export function sortBar(url, cur, opts) {
  return `<div class="sortbar"><span class="tiny muted" style="margin-right:4px">排序</span>${opts.map(([v, l]) => {
    const u = new URL(url, 'https://x.invalid');
    u.searchParams.set('sort', v);
    u.searchParams.delete('group');
    return `<a href="${esc(u.pathname + u.search)}" class="${cur === v ? 'on' : ''}">${esc(l)}</a>`;
  }).join('')}</div>`;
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

export async function adminLayout(ctx, active, body, s, sections = adminSections) {
  const side = sections.map(([k, t]) => `<a href="/admin/${k}" class="${active === k ? 'on' : ''}">${t}</a>`).join('');
  return await layout(ctx, {
    title: `后台 · ${s.site_name || 'xfan mc'}`, crumb: '后台',
    activePath: '/admin', settings: s,
    body: `<div class="admin"><aside class="subnav">${side}</aside><div>${body}</div></div>`,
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
