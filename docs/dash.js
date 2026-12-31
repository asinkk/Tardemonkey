(function(){'use strict';
// 儀表板（docs/live.html）的畫面。資料格式見 model()。
var $=function(i){return document.getElementById(i)},esc=function(s){return String(s==null?'':s).replace(/[&<>"']/g,function(c){return'&#'+c.charCodeAt(0)+';'})};
var num=function(v){return Math.round(v).toLocaleString('en-US')},sg=function(v){return(v<0?'−':'+')+num(Math.abs(v))},cl=function(v){return v>0?'up':v<0?'dn':''};
var col=function(v,t){return'<span class="'+cl(v)+'">'+(t||sg(v))+'</span>'},n=function(s){return parseFloat(String(s).replace(/,/g,''))};
var S=[['v3','v3 限時段','--s1'],['v3all','v3 不限時段','--s2'],['brk','30 分K 突破','--s3'],['orb','當沖','--s4']],NM={},M;
S.forEach(function(s){NM[s[0]]=s});
// ---- 資料 → 儀表板用的格式 ----
// D：{generated, last_price, session, v3, v3all, brk30, orb, options, charts}；本機版是 docs/live.json，網路版是試算表 dash.gs（sheet.js 轉成同樣格式）
function model(d){
  var b=d.brk30,o=d.orb||{trades:[]},m={price:d.last_price,session:d.session||'',updated:d.generated,v3:d.v3,v3all:d.v3all,brk:b,orb:o,opt:d.options||[],ch:d.charts||{},tr:[],pos:[],note:d.note||[]};
  var row=function(k){return function(x){return{k:k,fw:x.phase==='前測',t0:x.entry_t,t1:x.exit_t,side:x.side,entry:x.entry,exit:x.exit,R:x.r,twd:x.twd,open:x.open}}};
  ['v3','v3all'].forEach(function(k){if(!d[k])return;var c=d[k].record,p=d[k].pos;m.tr=m.tr.concat(c.backtest.concat(c.forward).map(row(k)));
    if(p)m.pos.push({k:k,side:p.side,entry:p.entry,stop:p.stop,pts:p.pts,twd:p.twd,be:p.be})});
  if(b){m.tr=m.tr.concat(b.trades.map(row('brk')));if(b.pos)m.pos.push({k:'brk',side:b.pos.side,entry:b.pos.entry,stop:b.pos.stop,target:b.pos.target,pts:b.pos.pts,twd:b.pos.twd,be:b.pos.be})}
  m.tr=m.tr.concat(o.trades.map(function(x){return{k:'orb',fw:x.date>=o.forward_start,t0:x.date+' '+x.entry_t,t1:x.date+' '+x.exit_t,side:x.side>0?'多':'空',entry:x.entry,exit:x.exit,R:null,twd:x.twd,open:false}}));
  var t=o.today;if(t&&t.state==='open')m.pos.push({k:'orb',side:t.side>0?'多':'空',entry:t.entry,stop:t.stop,target:t.target,pts:t.pts,twd:t.twd});
  m.day=t&&t.date===d.generated.slice(0,10)?'今天':t?md(t.date).trim():'今天';
  return m}
function md(s){return s.slice(5).replace('-','/')}
// 某一邊離進場最近的那條路
function near(c){
  if(c.items)return{list:c.items,name:''};
  var f=['突破','拉回'].map(function(k){return{list:c.common.concat(c[k]),name:k}});
  f.forEach(function(x){x.miss=x.list.filter(function(i){return!i.ok}).length});return f[0].miss<f[1].miss?f[0]:f[1]}
// ---- 共用畫圖：收盤線＋灰色範圍＋水平線＋進出場 ----
function full(t){var y=+M.updated.slice(0,4);return(t>M.updated.slice(5)?y-1:y)+'-'+t} // 補年份，跨年時 12 月是去年
function axis(a,b,k){var st=[5,10,20,25,50,100,200,250,500,1000,2000,5000,10000,20000,50000,100000].filter(function(s){return(b-a)/s<=k})[0]||2e5;a=Math.floor(a/st)*st;b=Math.ceil(b/st)*st;if(a===b)b+=st;var o=[];for(var v=a;v<=b;v+=st)o.push(v);return o}
function dayTicks(t){var o=[],i;for(i=1;i<t.length;i++)if(t[i].slice(0,10)!==t[i-1].slice(0,10))o.push([i,+t[i].slice(5,7)+'/'+(+t[i].slice(8,10))]);return o}
function dash(w){return'stroke-dasharray="'+(w||'6 4')+'"'}
// g：t 時間、c 收盤、slots 橫軸總格數、band [高,低]、lines [[資料,顏色,名稱]]、hs [[價位,顏色,名稱,從第幾格]]、trades [{i,j,entry,exit,side,twd}]、xt 橫軸標籤、fmt
function chart(el,g,mini){
  var N=g.c.length,T=g.slots||N,W=el.clientWidth,ph=W<500,H=mini?118:ph?290:400,L=mini?2:g.pad||50,Rr=W-(mini?62:ph?64:74),top=mini?8:10,B=H-(mini?8:26),h='',lab=[];
  var hs=mini?(g.hs||[]).filter(function(z){return z[4]}):g.hs||[],vs=g.c.concat(g.band?g.band[0].concat(g.band[1]):[],hs.map(function(z){return z[0]}));
  if(!mini)(g.lines||[]).forEach(function(l){vs=vs.concat(l[0])});if(g.zero)vs.push(0);
  var lo=Math.min.apply(0,vs),hi=Math.max.apply(0,vs),tk=axis(lo,hi,ph?5:6),a=mini?lo-(hi-lo)*.05:tk[0],b=mini?hi+(hi-lo)*.05:tk[tk.length-1];
  var x=function(i){return L+(Rr-L)*i/Math.max(1,T-1)},y=function(v){return B-(B-top)*(v-a)/(b-a)},pt=function(z){return z.map(function(v,i){return x(i).toFixed(1)+','+y(v).toFixed(1)})},f=g.fmt||num;
  if(!mini){tk.forEach(function(v){h+='<line x1="'+L+'" x2="'+Rr+'" y1="'+y(v)+'" y2="'+y(v)+'" style="stroke:var(--line)"/><text x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+num(v)+'</text>'});
    var last=-99;g.xt.forEach(function(q){if(x(q[0])-last>(ph?46:54)&&x(q[0])<Rr+4){h+='<text x="'+Math.max(x(q[0]),L+10)+'" y="'+(H-6)+'" text-anchor="middle">'+q[1]+'</text>';last=x(q[0])}})}
  if(g.band)h+='<path d="M'+pt(g.band[0]).join('L')+'L'+pt(g.band[1]).reverse().join('L')+'Z" style="fill:var(--chan)"/>';
  if(!mini)(g.lines||[]).forEach(function(l){h+='<path d="M'+pt(l[0]).join('L')+'" fill="none" style="stroke:var('+l[1]+')" stroke-width="1.75"/>'});
  hs.forEach(function(z){h+='<line x1="'+Math.min(x(z[3]||0),Rr-24)+'" x2="'+Rr+'" y1="'+y(z[0])+'" y2="'+y(z[0])+'" style="stroke:var('+z[1]+')" stroke-width="1.75" '+dash()+'/>';lab.push([y(z[0]),z[2],z[1]])});
  h+='<path d="M'+pt(g.c).join('L')+'" fill="none" style="stroke:var(--ink)" stroke-width="'+(mini?1.75:2)+'" stroke-linejoin="round"/>';
  (g.trades||[]).forEach(function(t){var u=t.side==='多',d=u?9:-9,c=t.twd<0?'--dn':'--up',X=x(t.i),Y=y(t.entry),k=mini?.75:1;
    if(!mini&&t.j!=null)h+='<line x1="'+X+'" y1="'+Y+'" x2="'+x(t.j)+'" y2="'+y(t.exit)+'" style="stroke:var('+c+')" stroke-width="1.5" '+dash('2 3')+'/><circle cx="'+x(t.j)+'" cy="'+y(t.exit)+'" r="4.5" style="fill:var(--panel);stroke:var('+c+')" stroke-width="2.5"/>';
    h+='<path d="M'+X+','+(Y-d*.7*k)+'l'+7*k+','+d*1.4*k+'h'+-14*k+'Z" style="fill:var(--'+(u?'up':'dn')+');stroke:var(--panel)" stroke-width="2"/>'});
  h+='<circle cx="'+x(N-1)+'" cy="'+y(g.c[N-1])+'" r="'+(mini?4:5)+'" style="fill:var(--ink);stroke:var(--panel)" stroke-width="2"/>';
  lab.push([y(g.c[N-1]),f(g.c[N-1]),'--ink']);lab.sort(function(p,q){return p[0]-q[0]});
  for(var k=1;k<lab.length;k++)if(lab[k][0]-lab[k-1][0]<16)lab[k][0]=lab[k-1][0]+16;
  for(var over=lab[lab.length-1][0]-(H-10),q=lab.length-1;q>=0&&over>0;q--){lab[q][0]-=over;over=q?Math.max(0,16-(lab[q][0]-lab[q-1][0])):0}
  lab.forEach(function(l){h+='<text x="'+(Rr+9)+'" y="'+(l[0]+4.5)+'" style="fill:var('+l[2]+');font-weight:600">'+l[1]+'</text>'});
  el.innerHTML='<svg height="'+H+'" role="img" aria-label="'+esc(g.name)+'，最新 '+f(g.c[N-1])+'">'+h+'<line class="cx" y1="8" y2="'+B+'" style="stroke:var(--mut)" visibility="hidden"/></svg><div class="tip" hidden></div>';
  if(!mini)hover(el,N,x,function(i){return esc(g.t[i])+'<br>'+(g.cn||'收盤')+' <b>'+f(g.c[i])+'</b>'+(g.lines||[]).map(function(l){return'<br>'+l[2]+' '+f(l[0][i])}).join('')+(g.band&&g.bn?'<br>'+g.bn+' '+f(g.band[1][i])+'–'+f(g.band[0][i]):'')})}
function hover(el,n0,xOf,txt){var s=el.firstChild,tip=el.lastChild,cx=s.querySelector('.cx');
  s.onpointermove=s.onpointerdown=function(e){var px=e.clientX-s.getBoundingClientRect().left,i=0,bd=1e9;for(var k=0;k<n0;k++){var g=Math.abs(xOf(k)-px);if(g<bd){bd=g;i=k}}
    cx.setAttribute('x1',xOf(i));cx.setAttribute('x2',xOf(i));cx.setAttribute('visibility','visible');tip.innerHTML=txt(i);tip.hidden=false;tip.style.left=Math.max(0,xOf(i)>s.clientWidth/2?xOf(i)-tip.offsetWidth-10:xOf(i)+10)+'px'};
  s.onpointerleave=function(){tip.hidden=true;cx.setAttribute('visibility','hidden')}}
function key(a){return'<div class="key">'+a.map(function(k){return'<span>'+(k[0]==='band'?'<svg width="18" height="12"><rect width="18" height="12" rx="2" style="fill:var(--track)"/></svg>':k[0]==='in'?'<i style="font-style:normal"><i class="up" style="font-style:normal">▲</i><i class="dn" style="font-style:normal">▼</i></i>':k[0]==='out'?'<svg width="12" height="12" style="width:12px"><circle cx="6" cy="6" r="4" fill="none" style="stroke:var(--mut)" stroke-width="2.5"/></svg>':'<svg width="18" height="10"><path d="M0 5h18" style="stroke:var('+k[0]+')" stroke-width="2.5" '+(k[2]?dash('5 3'):'')+'/></svg>')+k[1]+'</span>'}).join('')+'</div>'}
var IO=[['in','做多／做空進場'],['out','出場']];
function marks(k,t){var at=function(s){var i=t.length-1;while(i>=0&&t[i]>s)i--;return i};
  return M.tr.filter(function(z){return z.k===k&&z.t0>=t[0]}).map(function(z){return{i:at(z.t0),j:z.open?null:at(z.t1),entry:z.entry,exit:z.exit,side:z.side,twd:z.twd}})}
function posOf(k){return M.pos.filter(function(p){return p.k===k})[0]}
function hsOf(p,t){if(!p)return[];var tr=M.tr.filter(function(z){return z.k===p.k&&z.open})[0],i=0;if(tr)while(i<t.length-1&&t[i+1]<=tr.t0)i++;return[[p.stop,'--sl','停損',i,1]].concat(p.target?[[p.target,'--s1','停利',i,1]]:[])}
var G={
 v3:function(k){var q=M.ch.v3;if(!q)return null;return{name:'60 分K 收盤',t:q.t,c:q.c,band:[q.hi,q.lo],bn:'布林通道',lines:[[q.E20,'--s1','EMA20'],[q.E60,'--s2','EMA60']],hs:hsOf(posOf(k),q.t),trades:marks(k,q.t),xt:dayTicks(q.t)}},
 brk:function(){var q=M.brk&&M.brk.chart;if(!q)return null;var t=q.t.map(full);return{name:'30 分K 收盤',t:t,c:q.c,band:[q.hi,q.lo],bn:'前 8 小時',hs:hsOf(posOf('brk'),t),trades:marks('brk',t),xt:dayTicks(t)}},
 orb:function(){var q=M.ch.orb,t=M.orb.today||{};if(!q||!q.c.length||!t.hi)return null;var n=q.c.length,m=[];
   for(var h=0;h<5;h++)m.push([15+60*h,('0'+(9+h)).slice(-2)+':00']);
   var tr=t.entry?[{i:Math.max(0,q.t.indexOf(t.entry_t)),j:t.exit_t?q.t.indexOf(t.exit_t):null,entry:t.entry,exit:t.exit,side:t.side>0?'多':'空',twd:t.twd||0}]:[];
   return{name:M.day+' 1 分K 收盤',t:q.t,c:q.c,slots:300,band:[Array(300).fill(t.hi),Array(300).fill(t.lo)],hs:[[t.hi,'--up','區間高',0,1],[t.lo,'--dn','區間低',0,1]].concat(t.state==='open'?[[t.stop,'--sl','停損',tr[0].i],[t.target,'--s1','停利',tr[0].i]]:[]),trades:tr,xt:m}},
 opt:function(){var q=M.ch.opt,o=optLast();if(!q||!o||q.id!==o.id||q.k!==o.strike+o.cp||q.c.length<2)return null;var top=o.peak,hs=[[o.entry,'--ink','成本',0,1]];
   [3,5,10].forEach(function(m){if(m===3||top>=o.entry*m*.6)hs.push([o.entry*m,'--s1',m+' 倍',0,m===3])});
   return{name:'權利金',cn:'權利金',t:q.t.map(function(s){return s.slice(5)}),c:q.c,hs:hs,zero:1,pad:38,trades:[],xt:dayTicks(q.t).concat([[0,+q.t[0].slice(5,7)+'/'+(+q.t[0].slice(8,10))]]).sort(function(a,b){return a[0]-b[0]}),fmt:function(v){return v<100?String(Math.round(v*10)/10):num(v)}}}};
// ---- 小工具 ----
function opts(){return M.opt.filter(function(x){return(x.target||30)===30})}
function optLast(){var o=opts();return o[o.length-1]}
function optName(o){return num(o.strike)+(o.cp==='C'?' 買權':' 賣權')}
function meter(side,c){
  var x=near(c),miss=x.list.filter(function(i){return!i.ok}),ok=x.list.length-miss.length;
  return'<details class="met"><summary><div class="r"><b>做'+side+(x.name?'（'+x.name+'）':'')+'</b><span>'+ok+' / '+x.list.length+'</span></div><div class="seg" style="--c:var(--'+(side==='多'?'up':'dn')+')">'+
    x.list.slice().sort(function(a,b){return b.ok-a.ok}).map(function(i){return'<i class="'+(i.ok?'y':'')+'"></i>'}).join('')+'</div><p class="m">'+(miss.length?'還差 '+miss.length+' 項，點開看是哪些':'條件全到')+'</p></summary>'+list(x.list)+(x.name?'<h3>另一種：'+(x.name==='突破'?'拉回':'突破')+'進場</h3>'+list(c.common.concat(c[x.name==='突破'?'拉回':'突破'])):'')+
    '<p class="m" style="margin-top:8px">現在進場的話，停損約 '+num(c.stop.stop||c.stop)+(c.target?'、停利約 '+num(c.target):'')+'</p></details>'}
function list(l){return'<ul>'+l.map(function(i){return'<li class="'+(i.ok?'':'no')+'"><span>'+(i.ok?'✓':'✗')+'</span><span>'+esc(i.name)+'</span><span>'+esc(i.detail)+'</span></li>'}).join('')+'</ul>'}
function nearest(ch){var o=null;['多','空'].forEach(function(s){if(!ch[s])return;var x=near(ch[s]),q=x.list.filter(function(i){return!i.ok});if(!o||q.length<o.miss.length)o={side:s,miss:q,name:x.name}});return o}
function wait(ch){var b=nearest(ch);return!b?'':b.miss.length?'離做'+b.side+'最近，還差 '+b.miss.length+' 個條件'+(b.miss.length===1?'：'+esc(b.miss[0].name):''):'做'+b.side+'條件全到'}
function nums(a){return'<div class="nums">'+a.map(function(r){return'<div><span>'+r[0]+'</span><b>'+r[1]+'</b></div>'}).join('')+'</div>'}
function sum(k,r){var c=0,pk=0,dd=0,w=0,n=0,l=M.tr.filter(function(t){var e=(t.t1||M.updated).slice(0,10);return t.k===k&&(r?e>=r[0]&&e<=r[1]:t.fw)}).sort(function(a,b){return(a.t1||'9')<(b.t1||'9')?-1:1});
  var P=l.map(function(t){c+=t.twd;pk=Math.max(pk,c);dd=Math.min(dd,c-pk);if(!t.open){n++;if(k==='orb'?t.twd>0:t.R>.1)w++}return[new Date((t.t1||M.updated).replace(' ','T')+':00+08:00').getTime(),c,t.fw]});return{c:c,dd:dd,w:w,n:n,P:P,l:l}}
var ORBS={range:'畫區間中',wait:'等突破',none:'沒進場',closed:'已出場'};
function src(k){return k==='brk'?M.brk:M[k]}
// 訊號、待出場、上次更新後的進出場：放在最上面
function alerts(ks){
  var h='',seen={};
  ks.forEach(function(k){var z=src(k),g=z&&z.sig,p=z&&z.pos,nm=NM[k][1],w=k==='brk'?'30 分K':'60 分K',pe=p&&(k==='brk'?p.pending&&p.pending+'：下一根 K 開盤出場':p.pending_exit);if(!z)return;
    if(k==='v3all'&&ks.indexOf('v3')>=0&&JSON.stringify([z.sig,pe,z.events])===JSON.stringify(seen.v3))return;
    if(k==='v3'){seen.v3=[z.sig,pe,z.events];if(ks.indexOf('v3all')>=0&&M.v3all){var y=M.v3all,yp=y.pos&&y.pos.pending_exit;if(JSON.stringify([y.sig,yp,y.events])===JSON.stringify(seen.v3))nm='v3（兩版）'}}
    if(g)h+='<p class="al '+(z.forming?'form':'go'+(g.side==='空'?' s':''))+'">'+nm+'：做'+g.side+(z.forming?'訊號形成中，若以現價收 K 就成立（'+esc(z.bar_end)+' 收）':'訊號 '+esc(g.at)+' 成立'+(g.lag>10?'（晚了 '+num(g.lag)+' 分鐘才更新到）':''))+'。下一根 '+w+' 開盤進場，參考價 '+num(g.entry)+'、停損 '+num(g.stop)+(g.target?'、停利 '+num(g.target):'')+'</p>';
    if(pe)h+='<p class="al">'+nm+'：'+esc(pe)+(z.forming?'（以現價計，收 K 時再確認）':'')+'</p>';
    if(z.events&&z.events.length)h+='<p class="al">'+nm+'，上次更新之後：<br>'+z.events.map(esc).join('<br>')+'</p>'});
  return h?'<div>'+h+'</div>':''}
// 每個策略一句話：狀態、標題、說明
function info(k){
  var p=posOf(k),o={side:p&&p.side,pill:p?'抱'+p.side+'單':'空手'};
  if(p){o.h='抱'+p.side+'單，'+(p.pts<0?'賠 ':'賺 ')+col(p.pts,num(Math.abs(p.pts))+' 點');o.s='離停損 '+num(Math.abs(M.price-p.stop))+' 點'+(p.target?'，離停利 '+num(Math.abs(p.target-M.price))+' 點':'');return o}
  if(k==='orb'){var t=M.orb.today||{},r=t.rng/t.atr,can=r>=.5&&r<=.8?'破高做多、破低做空':r>=.3?'只等跌破區間低點做空':'區間太小，今天不做';o.pill=ORBS[t.state]||'還沒開盤';
    o.h=t.state==='wait'?(r>=.3?'等突破，'+(r>=.5&&r<=.8?'多空都可以':'今天只做空'):'今天不做'):t.state==='range'?'開盤區間還在畫':t.state==='closed'?M.day+'已出場':t.state==='none'?M.day+'沒做':'還沒開盤';
    o.s=t.state==='wait'?(r>=.3?(r>=.5&&r<=.8?'離高點 '+num(t.hi-M.price)+' 點、離低點 '+num(M.price-t.lo)+' 點':'離區間低點還有 '+num(M.price-t.lo)+' 點'):can):t.why?esc(t.why):t.state==='closed'?esc(t.reason||''):'09:45 定案後才會進場';return o}
  if(k==='opt'){var q=optLast();if(!q){o.pill='沒有部位';o.h='還沒有紀錄';o.s='';return o}var op=!q.closed;o.pill=op?'持倉中':'沒有部位';o.side=op?(q.side>0?'多':'空'):'';
    o.h=op?'持有 '+optName(q):'沒有部位';o.s=(op?'':'上一筆 '+optName(q)+'，')+'買 '+q.entry+' 點，最高到 '+q.peak+' 點（'+(q.peak/q.entry).toFixed(1)+' 倍）';return o}
  var z=src(k),g=z&&z.sig,c=z&&z.checks;if(g){o.side=z.forming?'':g.side;o.pill=z.forming?'訊號形成中':'有訊號';o.h='做'+g.side+(z.forming?'訊號形成中':'訊號成立');o.s='參考價 '+num(g.entry)+'，停損 '+num(g.stop)+(g.target?'，停利 '+num(g.target):'');return o}
  o.h='空手';o.s=c?wait(c):'沒有資料';return o}
// ---- 分頁 ----
var TABS=[['all','總覽'],['v3','v3'],['brk','30 分K'],['orb','當沖'],['opt','週選']],tab='all',vk='v3';
// 累計損益的期間：當月，或自己選的起訖（訖日空白＝到今天）。選過的存在這台裝置
var rg={on:false,a:'',b:''};try{var r0=JSON.parse(localStorage.getItem('tm-range')||'null');if(r0)rg=r0}catch(e){}
function first(){return M.tr.reduce(function(a,t){var d=(t.t1||M.updated).slice(0,10);return d<a?d:a},M.updated.slice(0,10))}
function range(){var z=M.updated.slice(0,10),f=first();if(!rg.on)return[z.slice(0,8)+'01',z];
  var a=rg.a||'2026-11-09',b=rg.b||z,t;if(a>b){t=a;a=b;b=t}a=a<f?f:a>z?z:a;b=b>z?z:b<a?a:b;return[a,b]}
function tabs(){$('tabs').innerHTML=TABS.map(function(t){var s=t[0]==='all'?'':info(t[0]).side||(t[0]==='v3'?info('v3all').side:'');return'<button role="tab" data-t="'+t[0]+'" aria-selected="'+(tab===t[0])+'">'+t[1]+(s?'<i style="background:var(--'+(s==='多'?'up':'dn')+')" title="持倉中"></i>':'')+'</button>'}).join('')}
function head(){
  $('px').textContent=num(M.price);$('asof').textContent=M.session+'・更新於 '+md(M.updated);
var q=M.ch.v3,i=q?q.t.length-2:-1;while(i>=0&&!/12:45$/.test(q.t[i]))i--;$('chg').innerHTML='';if(i>=0){var c=M.price-q.c[i];$('chg').innerHTML='<b title="比前一個日盤收盤 '+num(q.c[i])+'">'+col(c)+'（'+col(c,(c<0?'−':'+')+Math.abs(c/q.c[i]*100).toFixed(2)+'%')+'）</b>'}}
function overview(){
  var P=M.pos,h;
  if(P.length)h='<h1>'+P.map(function(p){return NM[p.k][1]+info(p.k).h}).join('<br>')+'</h1>'+(P.length<4?'<p class="m">其他期貨策略都空手</p>':'');
  else h='<h1>目前全部空手</h1>';
  var a=info('v3'),b=info('v3all');
  var card=function(k,t,i,s){return'<button class="card" data-t="'+k+'"><div class="hd"><h2>'+t+'</h2><span class="pill '+(i.side==='多'?'long':i.side==='空'?'short':'')+'">'+i.pill+'</span></div><p class="m">'+s+'</p><div class="plot" id="m-'+k+'"></div></button>'};
  var v=a.side||!b.side?a:b;
  $('main').innerHTML=M.note.map(function(x){return'<p class="al">'+esc(x)+'</p>'}).join('')+alerts(['v3','v3all','brk'])+'<div>'+h+'</div><div class="grid">'+card('v3','v3・60 分K',v,(a.side||b.side)&&a.side!==b.side?'限時段'+a.pill+'、不限時段'+b.pill:v.s)+card('brk','30 分K 突破',info('brk'),info('brk').s)+card('orb','當沖・'+M.day,info('orb'),info('orb').s)+card('opt','週選・權利金',info('opt'),info('opt').s)+'</div>'+
   '<section><div class="hd"><h2>累計損益</h2><div class="btns" id="span"><button data-v="" aria-pressed="'+!rg.on+'">當月</button><button data-v="1" aria-pressed="'+rg.on+'">指定區間</button></div></div>'+
   (rg.on?'<div class="rg"><input type="date" id="ra" aria-label="起日" min="'+first()+'" max="'+M.updated.slice(0,10)+'" value="'+range()[0]+'"><span>到</span><input type="date" id="rb" aria-label="訖日" min="'+first()+'" max="'+M.updated.slice(0,10)+'" value="'+range()[1]+'"></div>':'')+'<p class="m" id="rn"></p><div class="lg" id="lg"></div><div class="plot" id="eq"></div></section><p class="m">全部是模擬交易：1 口微台、每點 10 元。盤中約每 15 分鐘更新，不要拿這頁當下單依據。<br><a href="trades.html">成交紀錄</a>　<a href="options.html">週選試算</a>　<a href="orb.html">當沖紀錄</a>　<a href="strategy.html">v3 前測</a></p>';
  ['v3','brk','orb','opt'].forEach(function(k){draw('m-'+k,k==='v3'?G.v3(v===b?'v3all':'v3'):G[k](),true)});equity()}
function draw(id,g,mini){var e=$(id);if(!g){e.innerHTML='<p class="m">還沒有走勢資料</p>';return}chart(e,g,mini)}
function equity(){
  var r=range(),ms=function(d,t){return new Date(d+'T'+t+'+08:00').getTime()},dl=function(t){var d=new Date(t+288e5);return(d.getUTCMonth()+1)+'/'+d.getUTCDate()},Z=S.map(function(s){var z=sum(s[0],r);z.s=s;z.bt=z.l.filter(function(t){return!t.fw}).length;return z}),any=Z.some(function(z){return z.P.length}),bt=Z.some(function(z){return z.bt});
  $('rn').innerHTML=(rg.on?'':dl(ms(r[0],'12:00:00'))+'–'+dl(ms(r[1],'12:00:00'))+'，')+'依出場日計算'+(Z.some(function(z){return z.l.some(function(t){return t.open})})?'，還抱著的算到現在':'')+(bt?'，虛線是回測':'');
  $('lg').innerHTML=Z.map(function(z){return'<div><span class="m"><i class="sw" style="background:var('+z.s[2]+')"></i>'+z.s[1]+'</span><b>'+(z.l.length?col(z.c):'0')+' 元</b><span class="m">'+(z.l.length?z.l.length+' 筆'+(z.bt===z.l.length?'，都是回測':z.bt?'，'+z.bt+' 筆回測':''):'沒有成交')+'</span></div>'}).join('');
  var el=$('eq');if(!any){el.innerHTML='<p class="m">這段期間還沒有成交。</p>';return}
  var W=el.clientWidth,H=W<500?240:300,L=52,Rr=W-10,B=H-26,g='',t0=ms(r[0],'00:00:00'),t1=ms(r[1],'23:59:00'),all=[0];
  Z.forEach(function(z){z.P.forEach(function(p){all.push(p[1])})});var tk=axis(Math.min.apply(0,all),Math.max.apply(0,all),5),a=tk[0],b=tk[tk.length-1],big=Math.max(-a,b)>=1e4,x=function(t){return L+(Rr-L)*(t-t0)/(t1-t0)},y=function(v){return B-(B-10)*(v-a)/(b-a)};
  tk.forEach(function(v){g+='<line x1="'+L+'" x2="'+Rr+'" y1="'+y(v)+'" y2="'+y(v)+'" style="stroke:var('+(v?'--line':'--mut')+')"/><text x="'+(L-8)+'" y="'+(y(v)+4)+'" text-anchor="end">'+(v?(v<0?'−':'')+(big?Math.abs(v/1e4)+' 萬':num(Math.abs(v))):'0')+'</text>'});
  var n=Math.round((t1-t0)/864e5),sp=[1,2,3,7,14,21,28,56,91,182].filter(function(d){return n/d<=(W<500?4:8)})[0]||364,ds=[],i;
  for(i=1;i<=n;i++)ds.push(t0+i*864e5-6e4);
  for(i=n-1;i>=0;i-=sp)if(x(ds[i])>L+12||n===1)g+='<text x="'+Math.min(x(ds[i]),Rr-14)+'" y="'+(H-6)+'" text-anchor="middle">'+dl(ds[i])+'</text>';
  Z.slice().reverse().forEach(function(z){if(!z.P.length)return;
    var c='style="stroke:var('+z.s[2]+')" fill="none" stroke-width="2"',p='M'+L+','+y(0),X=L,Y=y(0);
    z.P.forEach(function(q,k){if(q[2]&&k&&!z.P[k-1][2]){g+='<path d="'+p+'" '+c+' '+dash('4 3')+'/>';p='M'+X+','+Y}X=x(q[0]).toFixed(1);Y=y(q[1]).toFixed(1);p+='H'+X+'V'+Y});
    g+='<path d="'+p+'H'+Rr+'" '+c+(z.bt===z.P.length?' '+dash('4 3'):'')+'/><circle cx="'+Rr+'" cy="'+y(z.c)+'" r="5" style="fill:var('+z.s[2]+');stroke:var(--panel)" stroke-width="2"/>'});
  el.innerHTML='<svg height="'+H+'" role="img" aria-label="'+dl(t0)+' 到 '+dl(t1)+' 各策略累計損益">'+g+'<line class="cx" y1="8" y2="'+B+'" style="stroke:var(--mut)" visibility="hidden"/></svg><div class="tip" hidden></div>';
  hover(el,n,function(i){return x(ds[i])},function(i){return dl(ds[i])+Z.map(function(z){var v=0;z.P.forEach(function(q){if(q[0]<=ds[i])v=q[1]});return z.P.length?'<br><i class="sw" style="background:var('+z.s[2]+')"></i>'+z.s[1]+' <b>'+(v?sg(v):0)+'</b>':''}).join('')})}
function record(k){
  var z=sum(k),l=z.l.slice().sort(function(a,b){return a.t0<b.t0?1:-1}).slice(0,8),neg=Math.max.apply(0,[1].concat(l.map(function(t){return-t.twd}))),pos=Math.max.apply(0,[1].concat(l.map(function(t){return t.twd}))),m=neg/(neg+pos)*100,st={v3:'11/9',v3all:'11/9',brk:'12/24',orb:'12/15'}[k];
  return'<section><div class="hd"><h2>模擬成績（前測 '+st+' 起）</h2><a href="'+(k==='orb'?'orb':'trades')+'.html">全部紀錄</a></div><div class="stats"><div><span class="m">損益</span><b>'+col(z.c)+' 元</b></div><div><span class="m">賺的筆數</span><b>'+z.w+' / '+z.n+'</b></div><div><span class="m">最大回落</span><b>'+(z.dd?'−'+num(-z.dd):0)+' 元</b></div><div><span class="m">平均一筆</span><b>'+(z.l.length?col(z.c/z.l.length):0)+' 元</b></div></div>'+
   l.map(function(t){var w=Math.max(.6,Math.abs(t.twd)/(neg+pos)*100);return'<div class="tr"><span>'+md(t.t0)+'</span><span>'+(t.open?'抱'+t.side+'單':'做'+t.side)+'</span><span class="bar"><i style="background:var(--'+(t.twd<0?'dn':'up')+');width:'+w+'%;'+(t.twd<0?'right:'+(100-m):'left:'+m)+'%"></i><u style="left:'+m+'%"></u></span><b>'+col(t.twd)+'</b></div>'}).join('')+'</section>'}
function page(k){
  var key0=k==='v3'?vk:k,i=info(key0),p=posOf(key0),g=G[k](key0),side='',ks,t2,rec='';
  if(k==='opt'){var o=optLast()||{};side='<h2>停利價位</h2>'+nums([['成本',o.entry+' 點']].concat([3,5,10].map(function(m){return[m+' 倍',num(o.entry*m)+' 點'+(o.fills&&o.fills[m]?'　✓':'')]}),[['最高到過',o.peak+' 點'],[o.closed?'最後':'現在',o.last+' 點']]))+'<p class="m">不設停損，最多賠掉權利金。</p><p><a href="options.html">停利方案與掛單試算</a></p>';ks=[['--ink','權利金'],['--s1','停利價位',1]];t2=(o.closed?'上一筆：':'')+optName(o)+' 權利金';
    var L=opts().slice(-10).reverse(),mx=11;rec='<section><div class="hd"><h2>每次買進後，最高漲到幾倍</h2><a href="options.html">全部紀錄</a></div><p class="m" style="margin-bottom:8px">直線是 3、5、10 倍停利價位，碰到就會賣掉一部分。超過 10 倍畫到底。</p>'+L.map(function(q){var r=q.peak/q.entry;return'<div class="tr"><span>'+md(q.id)+'</span><span>'+(q.cp==='C'?'買權':'賣權')+'</span><span class="bar"><i style="left:0;width:'+Math.min(100,r/mx*100)+'%;background:var(--'+(r>=3?'up':'mut')+');opacity:'+(r>=3?1:.45)+'"></i>'+[3,5,10].map(function(m){return'<u style="left:'+m/mx*100+'%"></u>'}).join('')+'</span><b>'+r.toFixed(1)+' 倍</b></div>'}).join('')+'</section>'}
  else{
    if(p)side='<h2>這筆部位</h2>'+nums([['進場',num(p.entry)],['停損',num(p.stop)+(p.be?'（保本）':'')]].concat(p.target?[['停利',num(p.target)]]:[],[['未實現',col(p.twd)+' 元']]))+(k==='brk'?'<div class="met"><div class="r"><b>抱單時間</b><span>'+M.brk.pos.held+' / 20 根</span></div><div class="seg" style="gap:2px;--c:var(--ink)">'+Array(21).join('0').split('').map(function(_,q){return'<i class="'+(q<M.brk.pos.held?'y':'')+'"></i>'}).join('')+'</div><p class="m">滿 20 根（10 小時）就出場</p></div>':'');
    else if(k==='orb'){var t=M.orb.today||{};side='<h2>開盤區間</h2>'+(t.rng?nums([['高點',num(t.hi)],['低點',num(t.lo)],['大小',num(t.rng)+' 點'],['日 ATR 的倍數',(t.rng/t.atr).toFixed(2)+' 倍']]):'')+'<p class="m">0.3 倍以上才做空，0.5–0.8 倍才做多；先突破不能做的那邊，當天就不做。停損停利各 1 倍日 ATR，13:44 平倉。</p>'}
    else{var c=(src(key0)||{checks:{}}).checks;var z=src(key0)||{};side='<div><h2>進場條件</h2><p class="m">'+(z.bar?'看 '+esc(z.bar.slice(-5))+' 開始的 K'+(z.forming?'，'+esc(z.bar_end)+' 才收完':'，已收完'):'')+'</p></div>'+['多','空'].map(function(s){return c[s]?meter(s,c[s]):''}).join('')}
    ks=k==='v3'?[['--ink','收盤'],['--s1','EMA20'],['--s2','EMA60'],['band','布林通道']].concat(IO):k==='brk'?[['--ink','收盤'],['band','前 8 小時高低範圍']].concat(IO):[['--ink','1 分K 收盤'],['band','開盤區間']].concat((M.orb.today||{}).entry?IO:[]);
    t2={v3:'60 分K 走勢',brk:'30 分K 走勢',orb:M.day+'的走勢'}[k];rec=record(key0)}
  $('main').innerHTML=(k==='orb'||k==='opt'?'':alerts([key0]))+'<div class="say"><div><h1>'+i.h+'</h1><p class="m">'+i.s+'</p></div>'+(k==='v3'?'<div class="btns" id="vk"><button data-v="v3" aria-pressed="'+(vk==='v3')+'">限時段</button><button data-v="v3all" aria-pressed="'+(vk==='v3all')+'">不限時段</button></div>':'')+'</div><div class="two"><section><h2>'+t2+'</h2>'+key(ks)+'<div class="plot" id="big"></div></section><section class="side">'+side+'</section></div>'+rec;
  draw('big',g)}
function show(){tabs();head();tab==='all'?overview():page(tab)}
document.addEventListener('click',function(e){var b=e.target.closest('[data-t]'),v=e.target.closest('#vk button'),s=e.target.closest('#span button');
  if(b){tab=b.dataset.t;history.replaceState(null,'','#'+tab);show();scrollTo(0,0)}else if(v){vk=v.dataset.v;show()}else if(s){rg.on=!!s.dataset.v;keep();var y=scrollY;show();scrollTo(0,y)}});
function keep(){try{localStorage.setItem('tm-range',JSON.stringify(rg))}catch(e){}}
// 選日期：只重畫圖，不重建輸入框；正在選的時候來了新資料，等選完再換上
var late=false,dating=function(){var e=document.activeElement;return e&&(e.id==='ra'||e.id==='rb')};
document.addEventListener('change',function(e){if(e.target.id!=='ra'&&e.target.id!=='rb')return;var z=M.updated.slice(0,10),v=e.target.value;
  if(e.target.id==='ra')rg.a=v;else rg.b=v>=z?'':v;keep();equity();if(matchMedia('(pointer:coarse)').matches)e.target.blur()});
document.addEventListener('focusout',function(){setTimeout(function(){if(late&&!dating()){late=false;redraw()}},0)});
var w=0;addEventListener('resize',function(){if(M&&innerWidth!==w){w=innerWidth;show()}});
var h0=location.hash.slice(1);if(TABS.some(function(t){return t[0]===h0}))tab=h0;
var drawn=false;
window.dashDraw=function(d){
  M=model(d);drawn=true;if(dating()){late=true;head();return}redraw()};
function redraw(){
  var y=scrollY,o=[].map.call(document.querySelectorAll('details'),function(e){return e.open});show();
  [].forEach.call(document.querySelectorAll('details'),function(e,i){e.open=!!o[i]});scrollTo(0,y)};
// 本機版（localhost）讀自己算的 live.json；網路版等 sheet.js 抓試算表，抓不到才用 repo 裡的舊資料
window.dashFallback=function(){return drawn?Promise.resolve():fetch('live.json?t='+Date.now(),{cache:'no-store'}).then(function(r){return r.json()}).then(function(d){
  if(drawn)return;var n=d.note=[];if((d.gap||[]).length)n.push('⚠ 資料缺口：'+d.gap.join('、')+' 開始的盤沒有資料，指標與訊號可能不準，等下一次補抓。');
  Object.keys(d.live||{}).forEach(function(k){if(d.live[k].error)n.push('⚠ '+k+'：'+d.live[k].error)});dashDraw(d);return d})};
if(/^(localhost|127\.0\.0\.1)$/.test(location.hostname))dashFallback().then(function(d){
  var m=Math.round((Date.now()-new Date(d.generated.replace(' ','T')+':00+08:00'))/6e4),e=$('stale');
  var tp=new Date(Date.now()+(new Date().getTimezoneOffset()+480)*6e4),wd=tp.getDay(),q=tp.getHours()*60+tp.getMinutes(),op=(wd>=1&&wd<=5&&(q>=525&&q<=830||q>=900))||(wd>=2&&wd<=6&&q<=300);
  if(op&&m>45){e.hidden=false;e.textContent='⚠ 這頁已經 '+(m<120?m+' 分鐘':Math.round(m/60)+' 小時')+'沒有更新（本機程式沒在跑或更新失敗），價格、停損與訊號可能過時。'}
}).catch(function(e){$('main').innerHTML='<p class="al">讀不到 live.json：'+esc(e.message)+'</p>'});
})();
