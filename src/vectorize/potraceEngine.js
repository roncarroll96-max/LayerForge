// Tracing engine from the user's Image Vectorizer project (unchanged), loaded into a worker as
// plain script text. It includes a JavaScript port of Potrace (curve fitting), which is
// licensed under the GNU General Public License version 2: see LICENSE and THIRD-PARTY.md.
// Tracing engine. Runs in the page (for drawing/editing helpers) and, as a copy, inside the background worker.
(()=>{var ir=(r,t)=>()=>(t||r((t={exports:{}}).exports,t),t.exports);var Or=ir((kt,Dr)=>{Dr.exports={}});var xr=ir((Ut,Nr)=>{"use strict";function Pr(r,t){this.x=r||0,this.y=t||0}Pr.prototype={copy:function(){return new Pr(this.x,this.y)}};Nr.exports=Pr});var _r=ir((qt,Hr)=>{"use strict";var Lr=xr(),pr={};function ft(r){return pr[r]||(pr[r]=new RegExp(" "+r+'="((?:\\\\(?=")"|[^"])+)"',"i")),pr[r]}function ht(r,t,i){var n=" "+t+'="'+i+'"';return r.indexOf(" "+t+'="')===-1?r=r.replace(/<[a-z]+/i,function(u){return u+n}):r=r.replace(ft(t),n),r}function ar(r){return r.toFixed(3).replace(".000","")}function yt(r,t){return r>=t?r%t:r>=0?r:t-1-(-1-r)%t}function dt(r,t){return r.x*t.y-r.y*t.x}function ct(r,t,i){return r<=i?r<=t&&t<i:r<=t||t<i}function Rr(r){return r>0?1:r<0?-1:0}function xt(r,t){var i=new Array(3),n,u,m;for(i[0]=t.x,i[1]=t.y,i[2]=1,m=0,n=0;n<3;n++)for(u=0;u<3;u++)m+=i[n]*r.at(n,u)*i[u];return m}function lt(r,t,i){var n=new Lr;return n.x=t.x+r*(i.x-t.x),n.y=t.y+r*(i.y-t.y),n}function Vr(r,t){var i=new Lr;return i.y=Rr(t.x-r.x),i.x=-Rr(t.y-r.y),i}function mt(r,t){var i=Vr(r,t);return i.y*(t.x-r.x)-i.x*(t.y-r.y)}function pt(r,t,i){var n,u,m,y;return n=t.x-r.x,u=t.y-r.y,m=i.x-r.x,y=i.y-r.y,n*y-m*u}function vr(r,t,i,n){var u,m,y,A;return u=t.x-r.x,m=t.y-r.y,y=n.x-i.x,A=n.y-i.y,u*A-y*m}function vt(r,t,i){var n,u,m,y;return n=t.x-r.x,u=t.y-r.y,m=i.x-r.x,y=i.y-r.y,n*m+u*y}function _t(r,t,i,n){var u,m,y,A;return u=t.x-r.x,m=t.y-r.y,y=n.x-i.x,A=n.y-i.y,u*y+m*A}function wt(r,t){return Math.sqrt((r.x-t.x)*(r.x-t.x)+(r.y-t.y)*(r.y-t.y))}Hr.exports={luminance:function(r,t,i){return Math.round(.2126*r+.7153*t+.0721*i)},between:function(r,t,i){return r>=t&&r<=i},clamp:function(r,t,i){return Math.min(i,Math.max(t,r))},isNumber:function(r){return typeof r=="number"},setHtmlAttr:ht,renderCurve:function(r,t){t=t||{x:1,y:1};var i=r.c[(r.n-1)*3+2],n=["M "+ar(i.x*t.x)+" "+ar(i.y*t.y)];return r.tag.forEach(function(u,m){var y=m*3,A=r.c[y],q=r.c[y+1],U=r.c[y+2];u==="CURVE"?n.push("C "+ar(A.x*t.x)+" "+ar(A.y*t.y)+", "+ar(q.x*t.x)+" "+ar(q.y*t.y)+", "+ar(U.x*t.x)+" "+ar(U.y*t.y)):u==="CORNER"&&n.push("L "+ar(q.x*t.x)+" "+ar(q.y*t.y)+" "+ar(U.x*t.x)+" "+ar(U.y*t.y))}),n.join(" ")},bezier:function(t,i,n,u,m){var y=1-t,A=new Lr;return A.x=y*y*y*i.x+3*(y*y*t)*n.x+3*(t*t*y)*u.x+t*t*t*m.x,A.y=y*y*y*i.y+3*(y*y*t)*n.y+3*(t*t*y)*u.y+t*t*t*m.y,A},tangent:function(t,i,n,u,m,y){var A,q,U,f,h,e,a,o,v,l;return A=vr(t,i,m,y),q=vr(i,n,m,y),U=vr(n,u,m,y),f=A-2*q+U,h=-2*A+2*q,e=A,a=h*h-4*f*e,f===0||a<0?-1:(o=Math.sqrt(a),v=(-h+o)/(2*f),l=(-h-o)/(2*f),v>=0&&v<=1?v:l>=0&&l<=1?l:-1)},mod:yt,xprod:dt,cyclic:ct,sign:Rr,quadform:xt,interval:lt,dorth_infty:Vr,ddenom:mt,dpara:pt,cprod:vr,iprod:vt,iprod1:_t,ddist:wt}});var Er=ir((Yt,Br)=>{"use strict";var gr=_r(),Cr=null;try{Cr=Or()}catch{}var gt=Ar(),X=256,wr=X-1;function nr(r,t){return X*r+t}function Ir(r,t){if(r=typeof r=="number"?gr.clamp(Math.round(r),0,wr):0,t=typeof t=="number"?gr.clamp(Math.round(t),0,wr):wr,r>t)throw new Error('Invalid range "'+r+"..."+t+'"');return[r,t]}function sr(r,t){if(this.data=null,this.pixels=0,this._sortedIndexes=null,this._cachedStats={},this._lookupTableH=null,typeof r=="number")this._createArray(r);else if(r instanceof gt)this._collectValuesBitmap(r);else if(Cr&&r instanceof Cr)this._collectValuesJimp(r,t);else throw new Error("Unsupported image source")}sr.MODE_LUMINANCE="luminance";sr.MODE_R="r";sr.MODE_G="g";sr.MODE_B="b";sr.prototype={_createArray:function(r){var t=r<=Math.pow(2,8)?Uint8Array:r<=Math.pow(2,16)?Uint16Array:Uint32Array;return this.pixels=r,this.data=new t(X)},_collectValuesJimp:function(r,t){var i=r.bitmap.data,n=this._createArray(r.bitmap.width*r.bitmap.height);r.scan(0,0,r.bitmap.width,r.bitmap.height,function(u,m,y){var A=t===sr.MODE_R?i[y]:t===sr.MODE_G?i[y+1]:t===sr.MODE_B?i[y+2]:gr.luminance(i[y],i[y+1],i[y+2]);n[A]++})},_collectValuesBitmap:function(r){for(var t=this._createArray(r.size),i=r.data.length,n,u=0;u<i;u++)n=r.data[u],t[n]++},_getSortedIndexes:function(r){if(!r&&this._sortedIndexes)return this._sortedIndexes;var t=this.data,i=new Array(X),n=0;for(n;n<X;n++)i[n]=n;return i.sort(function(u,m){return t[u]>t[m]?1:t[u]<t[m]?-1:0}),this._sortedIndexes=i,i},_thresholdingBuildLookupTable:function(){var r=new Float64Array(X*X),t=new Float64Array(X*X),i=new Float64Array(X*X),n=this.pixels,u,m,y,A;for(u=1;u<X;++u)y=nr(u,u),A=this.data[u]/n,r[y]=A,t[y]=u*A;for(u=1;u<X-1;++u)A=this.data[u+1]/n,y=nr(1,u),r[y+1]=r[y]+A,t[y+1]=t[y]+(u+1)*A;for(u=2;u<X;u++)for(m=u+1;m<X;m++)r[nr(u,m)]=r[nr(1,m)]-r[nr(1,u-1)],t[nr(u,m)]=t[nr(1,m)]-t[nr(1,u-1)];for(u=1;u<X;++u)for(m=u+1;m<X;m++)y=nr(u,m),i[y]=r[y]!==0?t[y]*t[y]/r[y]:0;return this._lookupTableH=i},multilevelThresholding:function(r,t,i){if(t=Ir(t,i),i=t[1],t=t[0],r=Math.min(i-t-2,~~r),r<1)return[];this._lookupTableH||this._thresholdingBuildLookupTable();var n=this._lookupTableH,u=null,m=0;r>4&&console.log("[Warning]: Threshold computation for more than 5 levels may take a long time");function y(A,q,U,f){A=(A||0)+1,q=q||0,U=U||new Array(r),f=f||0;for(var h=f+1,e,a=A;a<i-r+f;a++)e=q+n[nr(A,a)],U[h-1]=a,h+1<r+1?y(a,e,U,h):(e+=n[nr(a+1,i)],m<e&&(m=e,u=U.slice()))}return y(t||0),u||[]},autoThreshold:function(r,t){var i=this.multilevelThresholding(1,r,t);return i.length?i[0]:null},getDominantColor:function(r,t,i){r=Ir(r,t),t=r[1],r=r[0],i=i||1;var n=this.data,u=-1,m=-1,y,A,q;if(r===t)return n[r]?r:-1;for(y=r;y<=t;y++){for(q=0,A=~~(i/-2);A<i;A++)q+=gr.between(y+A,0,wr)?n[y+A]:0;var U=q>m,f=m===q&&(u<0||n[y]>n[u]);(U||f)&&(u=y,m=q)}return m<=0?-1:u},getStats:function(r,t,i){if(r=Ir(r,t),t=r[1],r=r[0],!i&&this._cachedStats[r+"-"+t])return this._cachedStats[r+"-"+t];var n=this.data,u=this._getSortedIndexes(),m=0,y=null,A,q,U,f,h=0,e=0,a=0,o,v,l,g=0,p=0;for(o=r;o<=t;o++)m+=n[o],a+=n[o]*o,g+=n[o]===0?0:1,p<n[o]&&(p=n[o]);for(A=a/m,U=m/(t-r),f=m/g,q=Math.floor(m/2),o=0;o<X;o++)l=u[o],v=n[l],!(l<r||l>t)&&(e+=v,h+=Math.pow(l-A,2)*v,y===null&&e>=q&&(y=l));return this._cachedStats[r+"-"+t]={levels:{mean:A,median:y,stdDev:Math.sqrt(h/m),unique:g},pixelsPerLevel:{mean:U,median:f,peak:p},pixels:m}}};Br.exports=sr});var Ar=ir((Dt,zr)=>{"use strict";var Sr=xr(),kr=_r(),At;function Ur(r,t){this._histogram=null,this.width=r,this.height=t,this.size=r*t,this.arrayBuffer=new ArrayBuffer(this.size),this.data=new Uint8Array(this.arrayBuffer)}zr.exports=Ur;At=Er();Ur.prototype={getValueAt:function(r,t){var i=typeof r=="number"&&typeof t!="number"?r:this.pointToIndex(r,t);return this.data[i]},indexToPoint:function(r){var t=new Sr;return kr.between(r,0,this.size)?(t.y=Math.floor(r/this.width),t.x=r-t.y*this.width):(t.x=-1,t.y=-1),t},pointToIndex:function(r,t){var i=r,n=t;return r instanceof Sr&&(i=r.x,n=r.y),!kr.between(i,0,this.width)||!kr.between(n,0,this.height)?-1:this.width*n+i},copy:function(r){var t=new Ur(this.width,this.height),i=typeof r=="function",n;for(n=0;n<this.size;n++)t.data[n]=i?r(this.data[n],n):this.data[n];return t},histogram:function(){var r=Er();return this._histogram?this._histogram:(this._histogram=new r(this),this._histogram)}}});var Fr=ir((Nt,Wr)=>{"use strict";function bt(r){this.n=r,this.tag=new Array(r),this.c=new Array(r*3),this.alphaCurve=0,this.vertex=new Array(r),this.alpha=new Array(r),this.alpha0=new Array(r),this.beta=new Array(r)}Wr.exports=bt});var Jr=ir((Vt,Gr)=>{"use strict";function Tt(){this.area=0,this.len=0,this.curve={},this.pt=[],this.minX=1e5,this.minY=1e5,this.maxX=-1,this.maxY=-1}Gr.exports=Tt});var Qr=ir((Ht,Xr)=>{"use strict";function Mr(){this.data=[0,0,0,0,0,0,0,0,0]}Mr.prototype.at=function(r,t){return this.data[r*3+t]};Xr.exports=Mr});var Zr=ir((Bt,Kr)=>{"use strict";function Ot(r,t,i,n,u){this.x=r,this.y=t,this.xy=i,this.x2=n,this.y2=u}Kr.exports=Ot});var rt=ir((St,jr)=>{"use strict";var $r=xr();function Pt(){this.pen=0,this.c=[new $r,new $r],this.t=0,this.s=0,this.alpha=0}jr.exports=Pt});var ut=ir((zt,st)=>{"use strict";var tt=Or(),Rt=Ar(),et=Fr(),er=xr(),Lt=Jr(),at=Qr(),it=Zr(),nt=rt(),s=_r();function N(r){this._luminanceData=null,this._pathlist=[],this._imageLoadingIdentifier=null,this._imageLoaded=!1,this._processed=!1,this._params={turnPolicy:N.TURNPOLICY_MINORITY,turdSize:2,alphaMax:1,optCurve:!0,optTolerance:.2,threshold:N.THRESHOLD_AUTO,blackOnWhite:!0,color:N.COLOR_AUTO,background:N.COLOR_TRANSPARENT,width:null,height:null},r&&this.setParameters(r)}N.COLOR_AUTO="auto";N.COLOR_TRANSPARENT="transparent";N.THRESHOLD_AUTO=-1;N.TURNPOLICY_BLACK="black";N.TURNPOLICY_WHITE="white";N.TURNPOLICY_LEFT="left";N.TURNPOLICY_RIGHT="right";N.TURNPOLICY_MINORITY="minority";N.TURNPOLICY_MAJORITY="majority";var ot=[N.TURNPOLICY_BLACK,N.TURNPOLICY_WHITE,N.TURNPOLICY_LEFT,N.TURNPOLICY_RIGHT,N.TURNPOLICY_MINORITY,N.TURNPOLICY_MAJORITY];N.prototype={_bmToPathlist:function(){var r=this,t=this._params.threshold,i=this._params.blackOnWhite,n,u=new er(0,0),m;t===N.THRESHOLD_AUTO&&(t=this._luminanceData.histogram().autoThreshold()||128),n=this._luminanceData.copy(function(f){var h=i?f>t:f<t;return h?0:1});function y(f){for(var h=n.pointToIndex(f);h<n.size&&n.data[h]!==1;)h++;return h<n.size&&n.indexToPoint(h)}function A(f,h){var e,a,o;for(e=2;e<5;e++){for(o=0,a=-e+1;a<=e-1;a++)o+=n.getValueAt(f+a,h+e-1)?1:-1,o+=n.getValueAt(f+e-1,h+a-1)?1:-1,o+=n.getValueAt(f+a-1,h-e)?1:-1,o+=n.getValueAt(f-e,h+a)?1:-1;if(o>0)return 1;if(o<0)return 0}return 0}function q(f){var h=new Lt,e=f.x,a=f.y,o=0,v=1,l;for(h.sign=n.getValueAt(f.x,f.y)?"+":"-";h.pt.push(new er(e,a)),e>h.maxX&&(h.maxX=e),e<h.minX&&(h.minX=e),a>h.maxY&&(h.maxY=a),a<h.minY&&(h.minY=a),h.len++,e+=o,a+=v,h.area-=e*v,!(e===f.x&&a===f.y);){var g=n.getValueAt(e+(o+v-1)/2,a+(v-o-1)/2),p=n.getValueAt(e+(o-v-1)/2,a+(v+o-1)/2);p&&!g?r._params.turnPolicy==="right"||r._params.turnPolicy==="black"&&h.sign==="+"||r._params.turnPolicy==="white"&&h.sign==="-"||r._params.turnPolicy==="majority"&&A(e,a)||r._params.turnPolicy==="minority"&&!A(e,a)?(l=o,o=-v,v=l):(l=o,o=v,v=-l):p?(l=o,o=-v,v=l):g||(l=o,o=v,v=-l)}return h}function U(f){var h=f.pt[0].y,e=f.len,a,o,v,l,g,p,L;for(g=1;g<e;g++)if(a=f.pt[g].x,o=f.pt[g].y,o!==h){for(l=h<o?h:o,v=f.maxX,p=a;p<v;p++)L=n.pointToIndex(p,l),n.data[L]=n.data[L]?0:1;h=o}}for(this._pathlist=[];u=y(u);)m=q(u),U(m),m.area>r._params.turdSize&&this._pathlist.push(m)},_processPath:function(){var r=this;function t(f){var h,e,a;f.x0=f.pt[0].x,f.y0=f.pt[0].y,f.sums=[];var o=f.sums;for(o.push(new it(0,0,0,0,0)),h=0;h<f.len;h++)e=f.pt[h].x-f.x0,a=f.pt[h].y-f.y0,o.push(new it(o[h].x+e,o[h].y+a,o[h].xy+e*a,o[h].x2+e*e,o[h].y2+a*a))}function i(f){var h=f.len,e=f.pt,a,o=new Array(h),v=new Array(h),l=new Array(4);f.lon=new Array(h);var g=[new er,new er],p=new er,L=new er,x=new er,d,b,_,k,P,E,I,c,w=0;for(b=h-1;b>=0;b--)e[b].x!=e[w].x&&e[b].y!=e[w].y&&(w=b+1),v[b]=w;for(b=h-1;b>=0;b--){for(l[0]=l[1]=l[2]=l[3]=0,a=(3+3*(e[s.mod(b+1,h)].x-e[b].x)+(e[s.mod(b+1,h)].y-e[b].y))/2,l[a]++,g[0].x=0,g[0].y=0,g[1].x=0,g[1].y=0,w=v[b],k=b;;){if(d=0,a=(3+3*s.sign(e[w].x-e[k].x)+s.sign(e[w].y-e[k].y))/2,l[a]++,l[0]&&l[1]&&l[2]&&l[3]){o[b]=k,d=1;break}if(p.x=e[w].x-e[b].x,p.y=e[w].y-e[b].y,s.xprod(g[0],p)<0||s.xprod(g[1],p)>0||(Math.abs(p.x)<=1&&Math.abs(p.y)<=1||(L.x=p.x+(p.y>=0&&(p.y>0||p.x<0)?1:-1),L.y=p.y+(p.x<=0&&(p.x<0||p.y<0)?1:-1),s.xprod(g[0],L)>=0&&(g[0].x=L.x,g[0].y=L.y),L.x=p.x+(p.y<=0&&(p.y<0||p.x<0)?1:-1),L.y=p.y+(p.x>=0&&(p.x>0||p.y<0)?1:-1),s.xprod(g[1],L)<=0&&(g[1].x=L.x,g[1].y=L.y)),k=w,w=v[k],!s.cyclic(w,b,k)))break}d===0&&(x.x=s.sign(e[w].x-e[k].x),x.y=s.sign(e[w].y-e[k].y),p.x=e[k].x-e[b].x,p.y=e[k].y-e[b].y,P=s.xprod(g[0],p),E=s.xprod(g[0],x),I=s.xprod(g[1],p),c=s.xprod(g[1],x),_=1e7,E<0&&(_=Math.floor(P/-E)),c>0&&(_=Math.min(_,Math.floor(-I/c))),o[b]=s.mod(k+_,h))}for(_=o[h-1],f.lon[h-1]=_,b=h-2;b>=0;b--)s.cyclic(b+1,o[b],_)&&(_=o[b]),f.lon[b]=_;for(b=h-1;s.cyclic(s.mod(b+1,h),_,f.lon[b]);b--)f.lon[b]=_}function n(f){function h(E,I,c){var w=E.len,H=E.pt,C=E.sums,j,Z,Y,z,B,Q,ur,K,D,S,R,O,T,$,rr=0;return c>=w&&(c-=w,rr=1),rr===0?(j=C[c+1].x-C[I].x,Z=C[c+1].y-C[I].y,z=C[c+1].x2-C[I].x2,Y=C[c+1].xy-C[I].xy,B=C[c+1].y2-C[I].y2,Q=c+1-I):(j=C[c+1].x-C[I].x+C[w].x,Z=C[c+1].y-C[I].y+C[w].y,z=C[c+1].x2-C[I].x2+C[w].x2,Y=C[c+1].xy-C[I].xy+C[w].xy,B=C[c+1].y2-C[I].y2+C[w].y2,Q=c+1-I+w),R=(H[I].x+H[c].x)/2-H[0].x,O=(H[I].y+H[c].y)/2-H[0].y,$=H[c].x-H[I].x,T=-(H[c].y-H[I].y),ur=(z-2*j*R)/Q+R*R,K=(Y-j*O-Z*R)/Q+R*O,D=(B-2*Z*O)/Q+O*O,S=T*T*ur+2*T*$*K+$*$*D,Math.sqrt(S)}var e,a,o,v,l=f.len,g=new Array(l+1),p=new Array(l+1),L=new Array(l),x=new Array(l+1),d=new Array(l+1),b=new Array(l+1),_,k,P;for(e=0;e<l;e++)P=s.mod(f.lon[s.mod(e-1,l)]-1,l),P==e&&(P=s.mod(e+1,l)),P<e?L[e]=l:L[e]=P;for(a=1,e=0;e<l;e++)for(;a<=L[e];)x[a]=e,a++;for(e=0,a=0;e<l;a++)d[a]=e,e=L[e];for(d[a]=l,o=a,e=l,a=o;a>0;a--)b[a]=e,e=x[e];for(b[0]=0,g[0]=0,a=1;a<=o;a++)for(e=b[a];e<=d[a];e++){for(k=-1,v=d[a-1];v>=x[e];v--)_=h(f,v,e)+g[v],(k<0||_<k)&&(p[e]=v,k=_);g[e]=k}for(f.m=o,f.po=new Array(o),e=l,a=o-1;e>0;a--)e=p[e],f.po[a]=e}function u(f){function h(ur,K,D,S,R){for(var O=ur.len,T=ur.sums,$,rr,fr,hr,yr,W,V,F,G,tr,J,M=0;D>=O;)D-=O,M+=1;for(;K>=O;)K-=O,M-=1;for(;D<0;)D+=O,M-=1;for(;K<0;)K+=O,M+=1;$=T[D+1].x-T[K].x+M*T[O].x,rr=T[D+1].y-T[K].y+M*T[O].y,fr=T[D+1].x2-T[K].x2+M*T[O].x2,hr=T[D+1].xy-T[K].xy+M*T[O].xy,yr=T[D+1].y2-T[K].y2+M*T[O].y2,W=D+1-K+M*O,S.x=$/W,S.y=rr/W,V=(fr-$*$/W)/W,F=(hr-$*rr/W)/W,G=(yr-rr*rr/W)/W,tr=(V+G+Math.sqrt((V-G)*(V-G)+4*F*F))/2,V-=tr,G-=tr,Math.abs(V)>=Math.abs(G)?(J=Math.sqrt(V*V+F*F),J!==0&&(R.x=-F/J,R.y=V/J)):(J=Math.sqrt(G*G+F*F),J!==0&&(R.x=-G/J,R.y=F/J)),J===0&&(R.x=R.y=0)}var e=f.m,a=f.po,o=f.len,v=f.pt,l=f.x0,g=f.y0,p=new Array(e),L=new Array(e),x=new Array(e),d=new Array(3),b,_,k,P,E,I=new er;for(f.curve=new et(e),_=0;_<e;_++)k=a[s.mod(_+1,e)],k=s.mod(k-a[_],o)+a[_],p[_]=new er,L[_]=new er,h(f,a[_],k,p[_],L[_]);for(_=0;_<e;_++)if(x[_]=new at,b=L[_].x*L[_].x+L[_].y*L[_].y,b===0)for(k=0;k<3;k++)for(P=0;P<3;P++)x[_].data[k*3+P]=0;else for(d[0]=L[_].y,d[1]=-L[_].x,d[2]=-d[1]*p[_].y-d[0]*p[_].x,E=0;E<3;E++)for(P=0;P<3;P++)x[_].data[E*3+P]=d[E]*d[P]/b;var c,w,H,C,j,Z,Y,z,B,Q;for(_=0;_<e;_++){for(c=new at,w=new er,I.x=v[a[_]].x-l,I.y=v[a[_]].y-g,k=s.mod(_-1,e),E=0;E<3;E++)for(P=0;P<3;P++)c.data[E*3+P]=x[k].at(E,P)+x[_].at(E,P);for(;;){if(j=c.at(0,0)*c.at(1,1)-c.at(0,1)*c.at(1,0),j!==0){w.x=(-c.at(0,2)*c.at(1,1)+c.at(1,2)*c.at(0,1))/j,w.y=(c.at(0,2)*c.at(1,0)-c.at(1,2)*c.at(0,0))/j;break}for(c.at(0,0)>c.at(1,1)?(d[0]=-c.at(0,1),d[1]=c.at(0,0)):c.at(1,1)?(d[0]=-c.at(1,1),d[1]=c.at(1,0)):(d[0]=1,d[1]=0),b=d[0]*d[0]+d[1]*d[1],d[2]=-d[1]*I.y-d[0]*I.x,E=0;E<3;E++)for(P=0;P<3;P++)c.data[E*3+P]+=d[E]*d[P]/b}if(H=Math.abs(w.x-I.x),C=Math.abs(w.y-I.y),H<=.5&&C<=.5){f.curve.vertex[_]=new er(w.x+l,w.y+g);continue}if(Z=s.quadform(c,I),z=I.x,B=I.y,c.at(0,0)!==0)for(Q=0;Q<2;Q++)w.y=I.y-.5+Q,w.x=-(c.at(0,1)*w.y+c.at(0,2))/c.at(0,0),H=Math.abs(w.x-I.x),Y=s.quadform(c,w),H<=.5&&Y<Z&&(Z=Y,z=w.x,B=w.y);if(c.at(1,1)!==0)for(Q=0;Q<2;Q++)w.x=I.x-.5+Q,w.y=-(c.at(1,0)*w.x+c.at(1,2))/c.at(1,1),C=Math.abs(w.y-I.y),Y=s.quadform(c,w),C<=.5&&Y<Z&&(Z=Y,z=w.x,B=w.y);for(E=0;E<2;E++)for(P=0;P<2;P++)w.x=I.x-.5+E,w.y=I.y-.5+P,Y=s.quadform(c,w),Y<Z&&(Z=Y,z=w.x,B=w.y);f.curve.vertex[_]=new er(z+l,B+g)}}function m(f){var h=f.curve,e=h.n,a=h.vertex,o,v,l;for(o=0,v=e-1;o<v;o++,v--)l=a[o],a[o]=a[v],a[v]=l}function y(f){var h=f.curve.n,e=f.curve,a,o,v,l,g,p,L,x,d;for(a=0;a<h;a++)o=s.mod(a+1,h),v=s.mod(a+2,h),d=s.interval(1/2,e.vertex[v],e.vertex[o]),g=s.ddenom(e.vertex[a],e.vertex[v]),g!==0?(l=s.dpara(e.vertex[a],e.vertex[o],e.vertex[v])/g,l=Math.abs(l),p=l>1?1-1/l:0,p=p/.75):p=4/3,e.alpha0[o]=p,p>=r._params.alphaMax?(e.tag[o]="CORNER",e.c[3*o+1]=e.vertex[o],e.c[3*o+2]=d):(p<.55?p=.55:p>1&&(p=1),L=s.interval(.5+.5*p,e.vertex[a],e.vertex[o]),x=s.interval(.5+.5*p,e.vertex[v],e.vertex[o]),e.tag[o]="CURVE",e.c[3*o+0]=L,e.c[3*o+1]=x,e.c[3*o+2]=d),e.alpha[o]=p,e.beta[o]=.5;e.alphaCurve=1}function A(f){function h(Z,Y,z,B,Q,ur,K){var D=Z.curve.n,S=Z.curve,R=S.vertex,O,T,$,rr,fr,hr,yr,W,V,F,G,tr,J,M,dr,br,qr,lr,cr,mr,Yr,Tr,or;if(Y==z||(O=Y,fr=s.mod(Y+1,D),T=s.mod(O+1,D),rr=ur[T],rr===0))return 1;for(W=s.ddist(R[Y],R[fr]),O=T;O!=z;O=T)if(T=s.mod(O+1,D),$=s.mod(O+2,D),ur[T]!=rr||s.sign(s.cprod(R[Y],R[fr],R[T],R[$]))!=rr||s.iprod1(R[Y],R[fr],R[T],R[$])<W*s.ddist(R[T],R[$])*-.999847695156)return 1;if(G=S.c[s.mod(Y,D)*3+2].copy(),tr=R[s.mod(Y+1,D)].copy(),J=R[s.mod(z,D)].copy(),M=S.c[s.mod(z,D)*3+2].copy(),hr=K[z]-K[Y],hr-=s.dpara(R[0],S.c[Y*3+2],S.c[z*3+2])/2,Y>=z&&(hr+=K[D]),lr=s.dpara(G,tr,J),cr=s.dpara(G,tr,M),mr=s.dpara(G,J,M),Yr=lr+mr-cr,cr==lr||(or=mr/(mr-Yr),Tr=cr/(cr-lr),br=cr*or/2,br===0))return 1;for(qr=hr/br,yr=2-Math.sqrt(4-qr/.3),B.c[0]=s.interval(or*yr,G,tr),B.c[1]=s.interval(Tr*yr,M,J),B.alpha=yr,B.t=or,B.s=Tr,tr=B.c[0].copy(),J=B.c[1].copy(),B.pen=0,O=s.mod(Y+1,D);O!=z;O=T){if(T=s.mod(O+1,D),or=s.tangent(G,tr,J,M,R[O],R[T]),or<-.5||(dr=s.bezier(or,G,tr,J,M),W=s.ddist(R[O],R[T]),W===0)||(V=s.dpara(R[O],R[T],dr)/W,Math.abs(V)>Q)||s.iprod(R[O],R[T],dr)<0||s.iprod(R[T],R[O],dr)<0)return 1;B.pen+=V*V}for(O=Y;O!=z;O=T){if(T=s.mod(O+1,D),or=s.tangent(G,tr,J,M,S.c[O*3+2],S.c[T*3+2]),or<-.5||(dr=s.bezier(or,G,tr,J,M),W=s.ddist(S.c[O*3+2],S.c[T*3+2]),W===0)||(V=s.dpara(S.c[O*3+2],S.c[T*3+2],dr)/W,F=s.dpara(S.c[O*3+2],S.c[T*3+2],R[T])/W,F*=.75*S.alpha[T],F<0&&(V=-V,F=-F),V<F-Q))return 1;V<F&&(B.pen+=(V-F)*(V-F))}return 0}var e=f.curve,a=e.n,o=e.vertex,v=new Array(a+1),l=new Array(a+1),g=new Array(a+1),p=new Array(a+1),L,x,d,b,_=new nt,k,P,E,I,c,w,H,C=new Array(a),j=new Array(a+1);for(x=0;x<a;x++)e.tag[x]=="CURVE"?C[x]=s.sign(s.dpara(o[s.mod(x-1,a)],o[x],o[s.mod(x+1,a)])):C[x]=0;for(E=0,j[0]=0,k=e.vertex[0],x=0;x<a;x++)P=s.mod(x+1,a),e.tag[P]=="CURVE"&&(I=e.alpha[P],E+=.3*I*(4-I)*s.dpara(e.c[x*3+2],o[P],e.c[P*3+2])/2,E+=s.dpara(k,e.c[x*3+2],e.c[P*3+2])/2),j[x+1]=E;for(v[0]=-1,l[0]=0,g[0]=0,d=1;d<=a;d++)for(v[d]=d-1,l[d]=l[d-1],g[d]=g[d-1]+1,x=d-2;x>=0&&(b=h(f,x,s.mod(d,a),_,r._params.optTolerance,C,j),!b);x--)(g[d]>g[x]+1||g[d]==g[x]+1&&l[d]>l[x]+_.pen)&&(v[d]=x,l[d]=l[x]+_.pen,g[d]=g[x]+1,p[d]=_,_=new nt);for(L=g[a],c=new et(L),w=new Array(L),H=new Array(L),d=a,x=L-1;x>=0;x--)v[d]==d-1?(c.tag[x]=e.tag[s.mod(d,a)],c.c[x*3+0]=e.c[s.mod(d,a)*3+0],c.c[x*3+1]=e.c[s.mod(d,a)*3+1],c.c[x*3+2]=e.c[s.mod(d,a)*3+2],c.vertex[x]=e.vertex[s.mod(d,a)],c.alpha[x]=e.alpha[s.mod(d,a)],c.alpha0[x]=e.alpha0[s.mod(d,a)],c.beta[x]=e.beta[s.mod(d,a)],w[x]=H[x]=1):(c.tag[x]="CURVE",c.c[x*3+0]=p[d].c[0],c.c[x*3+1]=p[d].c[1],c.c[x*3+2]=e.c[s.mod(d,a)*3+2],c.vertex[x]=s.interval(p[d].s,e.c[s.mod(d,a)*3+2],o[s.mod(d,a)]),c.alpha[x]=p[d].alpha,c.alpha0[x]=p[d].alpha,w[x]=p[d].s,H[x]=p[d].t),d=v[d];for(x=0;x<L;x++)P=s.mod(x+1,L),c.beta[x]=w[x]/(w[x]+H[P]);c.alphaCurve=1,f.curve=c}for(var q=0;q<this._pathlist.length;q++){var U=this._pathlist[q];t(U),i(U),n(U),u(U),U.sign==="-"&&m(U),y(U),r._params.optCurve&&A(U)}},_validateParameters:function(r){if(r&&r.turnPolicy&&ot.indexOf(r.turnPolicy)===-1){var t="'"+ot.join("', '")+"'";throw new Error("Bad turnPolicy value. Allowed values are: "+t)}if(r&&r.threshold!=null&&r.threshold!==N.THRESHOLD_AUTO&&(typeof r.threshold!="number"||!s.between(r.threshold,0,255)))throw new Error("Bad threshold value. Expected to be an integer in range 0..255");if(r&&r.optCurve!=null&&typeof r.optCurve!="boolean")throw new Error("'optCurve' must be Boolean")},_processLoadedImage:function(r){var t=new Rt(r.bitmap.width,r.bitmap.height),i=r.bitmap.data;r.scan(0,0,r.bitmap.width,r.bitmap.height,function(n,u,m){var y=i[m+3]/255,A=255+(i[m+0]-255)*y,q=255+(i[m+1]-255)*y,U=255+(i[m+2]-255)*y;t.data[m/4]=s.luminance(A,q,U)}),this._luminanceData=t,this._imageLoaded=!0},loadImage:function(r,t){var i=this,n={};this._imageLoadingIdentifier=n,this._imageLoaded=!1,r instanceof tt?(this._imageLoadingIdentifier=null,this._imageLoaded=!0,i._processLoadedImage(r),t.call(i,null)):tt.read(r,function(u,m){var y=i._imageLoadingIdentifier!==n;if(y){var A=u||new Error("Another image was loaded instead");return t.call(i,A)}i._imageLoadingIdentifier=null,i._processLoadedImage(m),t.call(i,null)})},setParameters:function(r){var t,i;this._validateParameters(r);for(t in this._params)this._params.hasOwnProperty(t)&&r.hasOwnProperty(t)&&(i=this._params[t],this._params[t]=r[t],i!==this._params[t]&&["color","background"].indexOf(t)===-1&&(this._processed=!1))},getPathTag:function(r,t){if(r=arguments.length===0?this._params.color:r,r===N.COLOR_AUTO&&(r=this._params.blackOnWhite?"black":"white"),!this._imageLoaded)throw new Error("Image should be loaded first");this._processed||(this._bmToPathlist(),this._processPath(),this._processed=!0);var i='<path d="';return i+=this._pathlist.map(function(n){return s.renderCurve(n.curve,t)}).join(" "),i+='" stroke="none" fill="'+r+'" fill-rule="evenodd"/>',i},getSymbol:function(r){return'<symbol viewBox="0 0 '+this._luminanceData.width+" "+this._luminanceData.height+'" id="'+r+'">'+this.getPathTag("")+"</symbol>"},getSVG:function(){var r=this._params.width||this._luminanceData.width,t=this._params.height||this._luminanceData.height,i={x:this._params.width?this._params.width/this._luminanceData.width:1,y:this._params.height?this._params.height/this._luminanceData.height:1};return'<svg xmlns="http://www.w3.org/2000/svg" width="'+r+'" height="'+t+'" viewBox="0 0 '+r+" "+t+`" version="1.1">
`+(this._params.background!==N.COLOR_TRANSPARENT?'	<rect x="0" y="0" width="100%" height="100%" fill="'+this._params.background+`" />
`:"")+"	"+this.getPathTag(this._params.color,i)+`
</svg>`}};st.exports=N});var It=ut(),Ct=Ar();self.PotraceLib={Potrace:It,Bitmap:Ct};})();

// Color image -> clean SVG. Pipeline: resample to trace size, palette (k-means in Lab), label + smooth,
// stacked color layers, Potrace curve fitting (sharp/round corners), circle snapping.
(function (root) {
  'use strict';

  // ---------- color ----------
  function srgb2lin(c) { c /= 255; return c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4); }
  const LIN = new Float32Array(256); for (let i = 0; i < 256; i++) LIN[i] = srgb2lin(i);
  function rgb2lab(r, g, b) {
    const R = LIN[r], G = LIN[g], B = LIN[b];
    let x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047, y = R * 0.2126 + G * 0.7152 + B * 0.0722, z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
    const f = t => t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116;
    x = f(x); y = f(y); z = f(z);
    return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
  }
  const hex = c => '#' + c.map(v => Math.max(0, Math.min(255, Math.round(v))).toString(16).padStart(2, '0')).join('');

  // ---------- palette ----------
  // returns [{rgb:[r,g,b], lab, area}] sorted by area desc
  function findPalette(px, w, h, opts) {
    const n = w * h, step = Math.max(1, Math.floor(n / 60000));
    const S = [];
    for (let i = 0; i < n; i += step) {
      const o = i * 4; if (px[o + 3] < 128) continue;
      // skip edge (anti-aliased) pixels: compare with right/down neighbor
      const r = px[o], g = px[o + 1], b = px[o + 2];
      const gap = Math.max(1, Math.round(Math.max(w, h) / 700)); const o2 = Math.min(n - 1, i + gap) * 4, o3 = Math.min(n - 1, i + w * gap) * 4;
      const d = Math.abs(r - px[o2]) + Math.abs(g - px[o2 + 1]) + Math.abs(b - px[o2 + 2]) + Math.abs(r - px[o3]) + Math.abs(g - px[o3 + 1]) + Math.abs(b - px[o3 + 2]);
      if (d > 60) continue;
      S.push([r, g, b, ...rgb2lab(r, g, b)]);
    }
    if (!S.length) return [];
    const K = opts.colors > 0 ? opts.colors : 14;
    // k-means++ init in Lab
    const C = [S[Math.floor(S.length / 2)].slice(3)];
    const dist2 = new Float64Array(S.length).fill(1e18);
    while (C.length < Math.min(K, S.length)) {
      const c = C[C.length - 1]; let sum = 0;
      for (let i = 0; i < S.length; i++) { const s = S[i], d = (s[3] - c[0]) ** 2 + (s[4] - c[1]) ** 2 + (s[5] - c[2]) ** 2; if (d < dist2[i]) dist2[i] = d; sum += dist2[i]; }
      if (sum === 0) break;
      let t = (C.length * 0.618034 % 1) * sum, j = 0; // deterministic
      for (; j < S.length - 1; j++) { t -= dist2[j]; if (t <= 0) break; }
      C.push(S[j].slice(3));
    }
    const asg = new Int32Array(S.length);
    for (let it = 0; it < 20; it++) {
      const acc = C.map(() => [0, 0, 0, 0, 0, 0, 0]);
      for (let i = 0; i < S.length; i++) {
        const s = S[i]; let bi = 0, bd = 1e18;
        for (let k = 0; k < C.length; k++) { const c = C[k], d = (s[3] - c[0]) ** 2 + (s[4] - c[1]) ** 2 + (s[5] - c[2]) ** 2; if (d < bd) { bd = d; bi = k; } }
        asg[i] = bi; const a = acc[bi]; a[0] += s[3]; a[1] += s[4]; a[2] += s[5]; a[3] += s[0]; a[4] += s[1]; a[5] += s[2]; a[6]++;
      }
      for (let k = 0; k < C.length; k++) if (acc[k][6]) C[k] = [acc[k][0] / acc[k][6], acc[k][1] / acc[k][6], acc[k][2] / acc[k][6]];
      C.forEach((c, k) => c.rgb = acc[k][6] ? [acc[k][3] / acc[k][6], acc[k][4] / acc[k][6], acc[k][5] / acc[k][6]] : [0, 0, 0]);
      C.forEach((c, k) => c.n = acc[k][6]);
    }
    let P = C.filter(c => c.n > 0).map(c => ({ lab: [c[0], c[1], c[2]], rgb: c.rgb, area: c.n }));
    if (!(opts.colors > 0)) {
      // auto: merge similar colors, drop tiny ones
      const total = P.reduce((s, p) => s + p.area, 0);
      const dE = (a, b) => Math.hypot(a.lab[0] - b.lab[0], a.lab[1] - b.lab[1], a.lab[2] - b.lab[2]);
      let merged = true;
      while (merged && P.length > 1) {
        merged = false; let bi = -1, bj = -1, bd = 1e9;
        for (let i = 0; i < P.length; i++) for (let j = i + 1; j < P.length; j++) { const d = dE(P[i], P[j]); if (d < bd) { bd = d; bi = i; bj = j; } }
        const small = P.reduce((m, p, i) => p.area < P[m].area ? i : m, 0);
        if (bd < 14) { mergeInto(P, bi, bj); merged = true; }
        else if (P[small].area / total < 0.004) { let nj = -1, nd = 1e9; P.forEach((p, j) => { if (j !== small) { const d = dE(p, P[small]); if (d < nd) { nd = d; nj = j; } } }); mergeInto(P, nj, small); merged = true; }
      }
    }
    if (!(opts.colors > 0)) removeBlends(P);
    P.sort((a, b) => b.area - a.area);
    return P.map(p => ({ rgb: p.rgb.map(Math.round), lab: p.lab, area: p.area }));
  }
  // drop colors that are just anti-aliasing blends between two other colors
  function removeBlends(P) {
    const total = P.reduce((s, p) => s + p.area, 0);
    let changed = true;
    while (changed && P.length > 2) {
      changed = false;
      const cand = P.map((p, i) => i).filter(i => P[i].area / total < 0.08).sort((a, b) => P[a].area - P[b].area);
      for (const c of cand) {
        const C = P[c].lab; let hit = -1;
        for (let a = 0; a < P.length && hit < 0; a++) for (let b = a + 1; b < P.length; b++) {
          if (a === c || b === c) continue;
          const A = P[a].lab, B = P[b].lab, ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
          const L2 = ab[0] ** 2 + ab[1] ** 2 + ab[2] ** 2; if (L2 < 1) continue;
          const t = ((C[0] - A[0]) * ab[0] + (C[1] - A[1]) * ab[1] + (C[2] - A[2]) * ab[2]) / L2;
          if (t < 0.12 || t > 0.88) continue;
          const d = Math.hypot(A[0] + ab[0] * t - C[0], A[1] + ab[1] * t - C[1], A[2] + ab[2] * t - C[2]);
          if (d < 7 + 0.08 * Math.sqrt(L2)) { hit = t < 0.5 ? a : b; break; }
        }
        if (hit >= 0) { P[hit] = { lab: P[hit].lab, rgb: P[hit].rgb, area: P[hit].area + P[c].area }; P.splice(c, 1); changed = true; break; }
      }
    }
  }
  function mergeInto(P, i, j) { // keep the larger color's value
    const a = P[i], b = P[j]; const keep = a.area >= b.area ? a : b;
    P[i] = { lab: keep.lab, rgb: keep.rgb, area: a.area + b.area }; P.splice(j, 1);
  }

  // ---------- labels ----------
  function labelize(px, w, h, pal) {
    const n = w * h, L = new Int16Array(n), labs = pal.map(p => rgb2lab(...p.rgb));
    const cache = new Map();
    for (let i = 0; i < n; i++) {
      const o = i * 4; if (px[o + 3] < 128) { L[i] = -1; continue; }
      const key = (px[o] >> 2) << 12 | (px[o + 1] >> 2) << 6 | (px[o + 2] >> 2);
      let v = cache.get(key);
      if (v === undefined) {
        const l = rgb2lab(px[o], px[o + 1], px[o + 2]); let bd = 1e18; v = 0;
        for (let k = 0; k < labs.length; k++) { const c = labs[k], d = (l[0] - c[0]) ** 2 + (l[1] - c[1]) ** 2 + (l[2] - c[2]) ** 2; if (d < bd) { bd = d; v = k; } }
        cache.set(key, v);
      }
      L[i] = v;
    }
    return L;
  }
  // majority (mode) filter: removes JPEG noise and stair-step jaggies along edges
  function modeFilter(L, w, h, r, passes, K) {
    let A = L, B = new Int16Array(L.length);
    const cnt = new Int32Array(K + 1);
    for (let p = 0; p < passes; p++) {
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const i = y * w + x, c = A[i];
        // fast path: all 4-neighbours equal
        if (x > 0 && y > 0 && x < w - 1 && y < h - 1 && A[i - 1] === c && A[i + 1] === c && A[i - w] === c && A[i + w] === c) { B[i] = c; continue; }
        cnt.fill(0);
        for (let dy = -r; dy <= r; dy++) { const yy = y + dy; if (yy < 0 || yy >= h) continue; for (let dx = -r; dx <= r; dx++) { const xx = x + dx; if (xx < 0 || xx >= w) continue; cnt[A[yy * w + xx] + 1]++; } }
        let best = c, bc = cnt[c + 1];
        for (let k = 0; k <= K; k++) if (cnt[k] > bc) { bc = cnt[k]; best = k - 1; }
        B[i] = best;
      }
      const t = A; A = B; B = t === L ? new Int16Array(L.length) : t;
    }
    return A;
  }
  // remove small islands (connected components below minArea) by merging into the surrounding label
  function despeckle(L, w, h, minArea) {
    if (minArea < 1) return L;
    const n = w * h, seen = new Uint8Array(n), stack = new Int32Array(n), comp = [];
    for (let s = 0; s < n; s++) {
      if (seen[s]) continue;
      const c = L[s]; let sp = 0, len = 0; stack[sp++] = s; seen[s] = 1; comp.length = 0;
      const border = new Map();
      while (sp) {
        const i = stack[--sp]; comp.push(i); len++;
        const x = i % w, y = (i / w) | 0;
        const nb = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
        for (const j of nb) { if (j < 0) continue; if (L[j] === c) { if (!seen[j]) { seen[j] = 1; stack[sp++] = j; } } else border.set(L[j], (border.get(L[j]) || 0) + 1); }
        if (len > minArea && comp.length > minArea) { comp.length = 0; } // big: stop collecting but keep flooding to mark seen
      }
      if (len <= minArea && border.size) {
        let bl = c, bc = -1; for (const [k, v] of border) if (v > bc) { bc = v; bl = k; }
        for (const i of comp) L[i] = bl;
      }
    }
    return L;
  }

  // ---------- potrace a mask ----------
  function traceMask(mask, w, h, opts) {
    const { Potrace, Bitmap } = root.PotraceLib;
    // crop: [x0,y0,x1,y1] traces only that box of the mask (fast for small pieces); shift: [dx,dy] moves the result
    const [x0, y0, x1, y1] = opts.crop || [0, 0, w - 1, h - 1];
    const cw = x1 - x0 + 1, ch = y1 - y0 + 1;
    const bm = new Bitmap(cw, ch);
    for (let y = 0; y < ch; y++) { const ro = (y + y0) * w + x0, rb = y * cw; for (let x = 0; x < cw; x++) bm.data[rb + x] = mask[ro + x] ? 0 : 255; }
    const p = new Potrace({ turdSize: opts.turd, alphaMax: opts.alphaMax, optCurve: true, optTolerance: opts.optTol, threshold: 128, turnPolicy: 'minority' });
    p._luminanceData = bm; p._imageLoaded = true;
    p._bmToPathlist(); p._processPath();
    // This Potrace port marks every path '+'. Each path starts at the corner of the first pixel it encloses: in the
    // original mask that pixel is filled for an outer outline and empty for a hole.
    for (const pa of p._pathlist) { const q = pa.pt[0]; pa.sign = bm.data[q.y * cw + q.x] === 0 ? '+' : '-'; }
    const dx = x0 + (opts.shift ? opts.shift[0] : 0), dy = y0 + (opts.shift ? opts.shift[1] : 0);
    if (dx || dy) { // curve points can be shared between arrays: move each one once
      const seen = new Set();
      for (const pa of p._pathlist) { const c = pa.curve; if (!c || !c.c) continue; for (const q of c.c.concat(c.vertex)) if (q && !seen.has(q)) { seen.add(q); q.x += dx; q.y += dy; } }
    }
    return p._pathlist;
  }

  // ---------- circle snapping ----------
  function sampleCurve(curve, per) {
    const pts = []; let prev = curve.c[(curve.n - 1) * 3 + 2];
    for (let i = 0; i < curve.n; i++) {
      const a = curve.c[i * 3], b = curve.c[i * 3 + 1], c = curve.c[i * 3 + 2];
      if (curve.tag[i] === 'CURVE') { for (let k = 1; k <= per; k++) { const t = k / per, u = 1 - t; pts.push({ x: u * u * u * prev.x + 3 * u * u * t * a.x + 3 * u * t * t * b.x + t * t * t * c.x, y: u * u * u * prev.y + 3 * u * u * t * a.y + 3 * u * t * t * b.y + t * t * t * c.y }); } }
      else { pts.push(b); pts.push(c); }
      prev = c;
    }
    return pts;
  }
  function fitCircle(pts) {
    let mx = 0, my = 0; for (const p of pts) { mx += p.x; my += p.y; } mx /= pts.length; my /= pts.length;
    let suu = 0, svv = 0, suv = 0, suuu = 0, svvv = 0, suvv = 0, svuu = 0;
    for (const p of pts) { const u = p.x - mx, v = p.y - my; suu += u * u; svv += v * v; suv += u * v; suuu += u * u * u; svvv += v * v * v; suvv += u * v * v; svuu += v * u * u; }
    const det = suu * svv - suv * suv; if (Math.abs(det) < 1e-9) return null;
    const bu = (suuu + suvv) / 2, bv = (svvv + svuu) / 2;
    const uc = (bu * svv - bv * suv) / det, vc = (bv * suu - bu * suv) / det;
    const cx = uc + mx, cy = vc + my; const r = Math.sqrt(uc * uc + vc * vc + (suu + svv) / pts.length);
    let err = 0, maxe = 0; for (const p of pts) { const e = Math.abs(Math.hypot(p.x - cx, p.y - cy) - r); err += e * e; if (e > maxe) maxe = e; }
    return { cx, cy, r, rms: Math.sqrt(err / pts.length), max: maxe };
  }

  // ---------- structured paths (output coordinates) ----------
  // bezier path: {k:'b', segs:[{t:'C',a:[x,y],b:[x,y],c:[x,y]} | {t:'L',b:[x,y],c:[x,y]}]}  (starts at last seg's c)
  // circle: {k:'o', cx, cy, r}
  const f2 = v => (Math.round(v * 100) / 100).toString();
  const P2 = p => f2(p[0]) + ' ' + f2(p[1]);
  function curveToPath(curve, s) {
    const segs = [];
    for (let i = 0; i < curve.n; i++) {
      const a = curve.c[i * 3], b = curve.c[i * 3 + 1], c = curve.c[i * 3 + 2];
      if (curve.tag[i] === 'CURVE') segs.push({ t: 'C', a: [a.x * s, a.y * s], b: [b.x * s, b.y * s], c: [c.x * s, c.y * s] });
      else segs.push({ t: 'L', b: [b.x * s, b.y * s], c: [c.x * s, c.y * s] });
    }
    return { k: 'b', segs };
  }
  function pathD(p) {
    if (p.k === 'o') { const x = p.cx, y = p.cy, r = p.r; return 'M' + f2(x + r) + ' ' + f2(y) + 'A' + f2(r) + ' ' + f2(r) + ' 0 1 1 ' + f2(x - r) + ' ' + f2(y) + 'A' + f2(r) + ' ' + f2(r) + ' 0 1 1 ' + f2(x + r) + ' ' + f2(y) + 'Z'; }
    const S = p.segs; if (!S.length) return '';
    let d = 'M' + P2(S[S.length - 1].c);
    for (const g of S) d += g.t === 'C' ? 'C' + P2(g.a) + ' ' + P2(g.b) + ' ' + P2(g.c) : 'L' + P2(g.b) + 'L' + P2(g.c);
    return d + 'Z';
  }
  const layerD = l => l.paths.map(pathD).join('');
  function samplePath(p, per) {
    if (p.k === 'o') { const out = []; for (let i = 0; i < 64; i++) { const t = i / 64 * Math.PI * 2; out.push({ x: p.cx + p.r * Math.cos(t), y: p.cy + p.r * Math.sin(t) }); } return out; }
    const pts = []; let prev = p.segs[p.segs.length - 1].c;
    for (const g of p.segs) {
      if (g.t === 'C') { for (let k = 1; k <= per; k++) { const t = k / per, u = 1 - t; pts.push({ x: u * u * u * prev[0] + 3 * u * u * t * g.a[0] + 3 * u * t * t * g.b[0] + t * t * t * g.c[0], y: u * u * u * prev[1] + 3 * u * u * t * g.a[1] + 3 * u * t * t * g.b[1] + t * t * t * g.c[1] }); } }
      else { pts.push({ x: g.b[0], y: g.b[1] }); pts.push({ x: g.c[0], y: g.c[1] }); }
      prev = g.c;
    }
    return pts;
  }
  function makeCircle(p) { const fc = fitCircle(samplePath(p, 8)); return fc ? { k: 'o', cx: fc.cx, cy: fc.cy, r: fc.r } : p; }

  // Narrow tips: the cleanup step and the pixel grid shave off thin tapering points (like the slits in a helmet).
  // Find tips (a sharp corner, or two nodes bunched together where the sides meet), then follow the original
  // pixels outward along the tip direction for as long as they still carry the shape's color, and move the
  // point there so it follows the lines of the graphic.
  function sharpenTips(curve, ctx, strength) {
    const n = curve.n, C = curve.c, T = curve.tag; if (n < 3) return 0;
    const { px, w, h, L, mask, pal, color, res, label, cut } = ctx;
    const node = i => T[i] === 'CORNER' ? C[i * 3 + 1] : C[i * 3 + 2];
    const end = i => C[i * 3 + 2];
    // tangent arriving at the end of seg i, and leaving the start of seg k
    const tin = i => { const e = T[i] === 'CORNER' ? C[i * 3 + 1] : C[i * 3 + 2]; const f = T[i] === 'CORNER' ? end((i - 1 + n) % n) : C[i * 3 + 1]; return norm(e.x - f.x, e.y - f.y); };
    const tout = k => { const s = end((k - 1 + n) % n); const f = T[k] === 'CORNER' ? C[k * 3 + 1] : C[k * 3]; return norm(f.x - s.x, f.y - s.y); };
    function norm(x, y) { const l = Math.hypot(x, y); return l < 1e-9 ? null : [x / l, y / l]; }
    const S = color, thr = 0.5 - 0.32 * strength, maxRun = res * 0.035, maxGap = res * 0.007;
    function coverage(x, y, B) {
      const xi = Math.round(x), yi = Math.round(y); if (xi < 0 || yi < 0 || xi >= w || yi >= h) return 0;
      const o = (yi * w + xi) * 4; if (px[o + 3] < 128) return 0;
      const d = [S[0] - B[0], S[1] - B[1], S[2] - B[2]], q = [px[o] - B[0], px[o + 1] - B[1], px[o + 2] - B[2]];
      const dd = d[0] * d[0] + d[1] * d[1] + d[2] * d[2]; if (dd < 200) return 0;
      const f = (q[0] * d[0] + q[1] * d[1] + q[2] * d[2]) / dd;
      // must actually look like a mix of shape + background, not some third color
      const fc = Math.max(0, Math.min(1, f)), rx = q[0] - d[0] * fc, ry = q[1] - d[1] * fc, rz = q[2] - d[2] * fc;
      if (rx * rx + ry * ry + rz * rz > Math.max(900, dd * 0.06)) return -1;
      return f;
    }
    // polyline of the whole outline, remembering where each node sits
    const poly = [], at = new Int32Array(n); let prev = end(n - 1);
    for (let i = 0; i < n; i++) {
      const A = C[i * 3], Bc = C[i * 3 + 1], E = C[i * 3 + 2];
      if (T[i] === 'CURVE') { for (let k = 1; k <= 16; k++) { const t = k / 16, u = 1 - t; poly.push({ x: u * u * u * prev.x + 3 * u * u * t * A.x + 3 * u * t * t * Bc.x + t * t * t * E.x, y: u * u * u * prev.y + 3 * u * u * t * A.y + 3 * u * t * t * Bc.y + t * t * t * E.y }); } at[i] = poly.length - 1; }
      else { poly.push({ x: Bc.x, y: Bc.y }); at[i] = poly.length - 1; poly.push({ x: E.x, y: E.y }); }
      prev = E;
    }
    const PN = poly.length, D = Math.max(6, Math.min(20, res * 0.006));
    function walk(idx, step) { // point at arc length D from poly[idx], going in direction step (+1/-1)
      let acc = 0, p = poly[idx];
      for (let s = 1; s < PN; s++) { const q = poly[((idx + step * s) % PN + PN) % PN]; acc += Math.hypot(q.x - p.x, q.y - p.y); p = q; if (acc >= D) return q; }
      return p;
    }
    let count = 0; const done = new Uint8Array(n);
    for (let i = 0; i < n; i++) {
      if (done[i]) continue;
      const j = (i + 1) % n;
      let kind = 0; // 1 = single sharp corner at node i, 2 = bunched pair i,j
      const a = node(i), b2 = node(j);
      const gap = Math.hypot(a.x - b2.x, a.y - b2.y);
      let din, dout;
      if (gap < maxGap && gap > 0.05) { const p1 = walk(at[i], -1), p2 = walk(at[j] , 1); din = norm(a.x - p1.x, a.y - p1.y); dout = norm(p2.x - b2.x, p2.y - b2.y); kind = 2; }
      else if (T[i] === 'CORNER') { const p1 = walk(at[i], -1), p2 = walk(at[i], 1); din = norm(a.x - p1.x, a.y - p1.y); dout = norm(p2.x - a.x, p2.y - a.y); kind = 1; }
      if (!kind || !din || !dout) continue;
      const cosA = -(din[0] * dout[0] + din[1] * dout[1]); // angle between the two sides
      const ang = Math.acos(Math.max(-1, Math.min(1, cosA))) * 180 / Math.PI;
      if (ang > 55 || (kind === 2 && ang < 0.5)) continue;
      let dir = norm(din[0] - dout[0], din[1] - dout[1]); if (!dir) continue;
      let M = kind === 2 ? { x: (a.x + b2.x) / 2, y: (a.y + b2.y) / 2 } : { x: a.x, y: a.y }, expect = 0;
      if (kind === 2) {
        // where the two sides would meet: a + t*din = b2 - u*dout
        const det = din[0] * (-dout[1]) - din[1] * (-dout[0]);
        if (Math.abs(det) > 1e-6) {
          const rx = b2.x - a.x, ry = b2.y - a.y;
          const t = (rx * (-dout[1]) - ry * (-dout[0])) / det, u = -(din[0] * ry - din[1] * rx) / det;
          if (t > 0 && u > 0 && t < maxRun * 2 && u < maxRun * 2) {
            const X = { x: a.x + t * din[0], y: a.y + t * din[1] };
            const P0 = Math.hypot(X.x - a.x, X.y - a.y) < Math.hypot(X.x - b2.x, X.y - b2.y) ? a : b2;
            const dd = norm(X.x - P0.x, X.y - P0.y); if (dd) { dir = dd; M = { x: P0.x, y: P0.y }; expect = Math.hypot(X.x - P0.x, X.y - P0.y); }
          }
        }
      }
      { // the tip must be made of this layer's own color, not a color stacked on top of it
        let own = 0, tot = 0; for (let r = 1; r <= 4; r++) { const x = Math.round(M.x - dir[0] * r), y = Math.round(M.y - dir[1] * r); if (x < 0 || y < 0 || x >= w || y >= h) continue; tot++; if (L[y * w + x] === label) own++; }
        if (tot && own * 2 < tot) continue;
      }
      if (kind === 2 && !expect) { const da = (a.x - M.x) * dir[0] + (a.y - M.y) * dir[1]; M = da >= 0 ? { x: a.x, y: a.y } : { x: b2.x, y: b2.y }; }
      // background color: most common other label just beyond the tip
      const cnt = new Map();
      for (let r = 3; r <= 7; r++) for (let s = -2; s <= 2; s++) {
        const x = Math.round(M.x + dir[0] * r - dir[1] * s * 2), y = Math.round(M.y + dir[1] * r + dir[0] * s * 2);
        if (x < 0 || y < 0 || x >= w || y >= h) continue; const id = y * w + x; if (mask[id]) continue; const lb = L[id]; if (lb >= 0) cnt.set(lb, (cnt.get(lb) || 0) + 1);
      }
      let bl = -1, bc = 0; for (const [k, v] of cnt) if (v > bc) { bc = v; bl = k; }
      if (bl < 0) continue;
      const B = pal[bl].rgb;
      // walk outward while the original pixels still carry the shape color
      let run = 0, miss = 0;
      for (let t = 0.5; t <= maxRun; t += 0.5) {
        const x = M.x + dir[0] * t, y = M.y + dir[1] * t;
        // best coverage across a tiny cross-section (the tail may not be exactly centered)
        const xi = Math.round(x), yi = Math.round(y);
        if (xi < 0 || yi < 0 || xi >= w || yi >= h) break;
        const lb = L[yi * w + xi]; if (!mask[yi * w + xi] && lb !== bl) break; // ran into a third color
        let cv = 0, third = 0; for (const s of [-1, -0.5, 0, 0.5, 1]) { const c = coverage(x - dir[1] * s, y + dir[0] * s, B); if (c < 0) third++; else cv = Math.max(cv, c); }
        if (third >= 3) break;
        // a real tail has background on both sides; if the shape itself is right beside it, we're running along an edge
        let side = false; for (const s of [-3, 3]) { const sx = Math.round(x - dir[1] * s), sy = Math.round(y + dir[0] * s); if (sx >= 0 && sy >= 0 && sx < w && sy < h && mask[sy * w + sx]) side = true; }
        if (side && t > 2) break;
        if (cv >= thr) { run = t; miss = 0; } else if (++miss > 3) break;
      }
      if (run < 1) continue;
      // two bunched nodes only become a point if the pixels reach at least near where the sides would meet
      if (kind === 2 && (expect ? run < 0.6 * expect : run < 1.5)) continue;
      const Tp = { x: M.x + dir[0] * run, y: M.y + dir[1] * run };
      if (cut && kind === 2) { const da = (Tp.x - a.x) * dir[0] + (Tp.y - a.y) * dir[1], db = (Tp.x - b2.x) * dir[0] + (Tp.y - b2.y) * dir[1]; if (da < 0.5 || db < 0.5 || gap > 3) continue; }
      if (kind === 2) {
        const dx1 = Tp.x - a.x, dy1 = Tp.y - a.y, dx2 = Tp.x - b2.x, dy2 = Tp.y - b2.y;
        if (T[i] === 'CURVE') { C[i * 3 + 1] = { x: C[i * 3 + 1].x + dx1, y: C[i * 3 + 1].y + dy1 }; C[i * 3 + 2] = { x: Tp.x, y: Tp.y }; }
        else { C[i * 3 + 1] = { x: Tp.x, y: Tp.y }; C[i * 3 + 2] = { x: Tp.x, y: Tp.y }; }
        T[j] = 'CORNER'; C[j * 3 + 1] = { x: Tp.x, y: Tp.y }; C[j * 3 + 2] = { x: Tp.x, y: Tp.y };
        const k = (j + 1) % n; if (T[k] === 'CURVE') C[k * 3] = { x: C[k * 3].x + dx2, y: C[k * 3].y + dy2 };
        done[j] = 1;
      } else {
        C[i * 3 + 1] = { x: Tp.x, y: Tp.y };
      }
      done[i] = 1; count++;
    }
    return count;
  }

  // ---------- all-curve paths + automatic sharp corners ----------
  const lerp2 = (A, B, t) => [A[0] + (B[0] - A[0]) * t, A[1] + (B[1] - A[1]) * t];
  function toCurves(p) { // straight-line corner pieces -> curve pieces (same shape)
    const S = p.segs, out = [];
    S.forEach((g, i) => {
      if (g.t === 'C') { out.push(g); return; }
      const A = S[(i - 1 + S.length) % S.length].c, B = g.b, C2 = g.c;
      out.push({ t: 'C', a: lerp2(A, B, 1 / 3), b: lerp2(A, B, 2 / 3), c: B.slice(), sharp: true });
      if (Math.hypot(C2[0] - B[0], C2[1] - B[1]) > 0.01) out.push({ t: 'C', a: lerp2(B, C2, 1 / 3), b: lerp2(B, C2, 2 / 3), c: C2.slice() });
    });
    for (let i = out.length - 1; i >= 0 && out.length > 2; i--) { const st = out[(i - 1 + out.length) % out.length].c, g = out[i]; if (Math.hypot(g.c[0] - st[0], g.c[1] - st[1]) < 0.02) { if (g.sharp) out[(i - 1 + out.length) % out.length].sharp = true; out.splice(i, 1); } }
    out.forEach((g, i) => { const nx = out[(i + 1) % out.length]; const d1 = [g.c[0] - g.b[0], g.c[1] - g.b[1]], d2 = [nx.a[0] - g.c[0], nx.a[1] - g.c[1]]; const l1 = Math.hypot(...d1), l2 = Math.hypot(...d2); if (!g.sharp && l1 > 1e-6 && l2 > 1e-6 && (d1[0] * d2[0] + d1[1] * d2[1]) / (l1 * l2) < 0.995) g.sharp = true; });
    p.segs = out; return p;
  }
  function bezPt(P0, g, t) { const u = 1 - t; return [u * u * u * P0[0] + 3 * u * u * t * g.a[0] + 3 * u * t * t * g.b[0] + t * t * t * g.c[0], u * u * u * P0[1] + 3 * u * u * t * g.a[1] + 3 * u * t * t * g.b[1] + t * t * t * g.c[1]]; }
  function splitSeg(S, i, t) { // de Casteljau; returns index of the new node (end of first half)
    const g = S[i], P0 = S[(i - 1 + S.length) % S.length].c;
    const p01 = lerp2(P0, g.a, t), p12 = lerp2(g.a, g.b, t), p23 = lerp2(g.b, g.c, t), p012 = lerp2(p01, p12, t), p123 = lerp2(p12, p23, t), M = lerp2(p012, p123, t);
    const s1 = { t: 'C', a: p01, b: p012, c: M }, s2 = { t: 'C', a: p123, b: p23, c: g.c.slice() }; if (g.sharp) s2.sharp = true;
    S.splice(i, 1, s1, s2); return i;
  }
  function scalePath(p, s) { if (s === 1) return p; const f = q => { q[0] *= s; q[1] *= s; }; p.segs.forEach(g => { f(g.a); f(g.b); f(g.c); }); return p; }

  // Where the traced outline rounds off a turn but the original pixels show a crisp corner, rebuild the
  // corner: extend the two sides until they meet and put a sharp node there.
  function autoCorners(p, ctx) {
    const { px, w, h, inSet, labs, res, hole, strength } = ctx;
    const S = p.segs; if (S.length < 3) return 0;
    const D = Math.max(3, res * 0.0025);                 // look-around distance (trace pixels)
    const minTurn = 50 - 25 * strength;                   // degrees of turn that count as a corner
    const lab = (x, y) => { const xi = Math.round(x), yi = Math.round(y); if (xi < 0 || yi < 0 || xi >= w || yi >= h) return -1; const o = (yi * w + xi) * 4; if (px[o + 3] < 128) return -1; const l = rgb2lab(px[o], px[o + 1], px[o + 2]); let bi = 0, bd = 1e18; for (let k = 0; k < labs.length; k++) { const c = labs[k], d = (l[0] - c[0]) ** 2 + (l[1] - c[1]) ** 2 + (l[2] - c[2]) ** 2; if (d < bd) { bd = d; bi = k; } } return bi; };
    const isShape = (x, y) => { const k = lab(x, y); return k >= 0 && inSet[k]; };
    let fixed = 0;
    for (let pass = 0; pass < 200; pass++) {
      // sample the outline
      const pts = [], where = []; const n = S.length;
      for (let i = 0; i < n; i++) { const P0 = S[(i - 1 + n) % n].c; for (let k = 1; k <= 24; k++) { const t = k / 24; pts.push(bezPt(P0, S[i], t)); where.push([i, t]); } }
      const N = pts.length, acc = new Float64Array(N + 1);
      for (let k = 1; k <= N; k++) { const a = pts[k - 1], b = pts[k % N]; acc[k] = acc[k - 1] + Math.hypot(b[0] - a[0], b[1] - a[1]); }
      const total = acc[N]; if (total < D * 8) return fixed;
      const at = (k, dist) => { // point index at arc distance dist from k (dist may be negative)
        let target = acc[k] + dist; target = ((target % total) + total) % total;
        let lo = 0, hi = N; while (lo < hi) { const m = (lo + hi) >> 1; if (acc[m] < target) lo = m + 1; else hi = m; } return lo % N;
      };
      const unit = (a, b) => { const x = b[0] - a[0], y = b[1] - a[1], l = Math.hypot(x, y); return l < 1e-9 ? null : [x / l, y / l]; };
      const turn = new Float32Array(N);
      for (let k = 0; k < N; k++) { const d1 = unit(pts[at(k, -D)], pts[k]), d2 = unit(pts[k], pts[at(k, D)]); if (!d1 || !d2) continue; turn[k] = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1]))) * 180 / Math.PI; }
      // point-in-outline test
      const inside = (x, y) => { let c = false; for (let a = 0, b = N - 1; a < N; b = a++) { const A = pts[a], B = pts[b]; if ((A[1] > y) !== (B[1] > y) && x < (B[0] - A[0]) * (y - A[1]) / (B[1] - A[1]) + A[0]) c = !c; } return hole ? !c : c; };
      let did = false;
      for (let k = 0; k < N && !did; k++) {
        if (turn[k] < minTurn * 0.6) continue;
        let isMax = true; for (let j = 1; j <= 6; j++) if (turn[(k + j) % N] > turn[k] || turn[(k - j + N) % N] > turn[k]) { isMax = false; break; }
        if (!isMax) continue;
        // already a sharp node right here?
        const [si, st] = where[k]; const nodeHere = st > 0.95 ? si : null;
        if (nodeHere != null && S[nodeHere].sharp) continue;
        // the two sides, measured a little further out where they're straight
        const k1 = at(k, -D), k1f = at(k, -3 * D), k2 = at(k, D), k2f = at(k, 3 * D);
        const d1 = unit(pts[k1f], pts[k1]), d2 = unit(pts[k2], pts[k2f]); if (!d1 || !d2) continue;
        const ang = Math.acos(Math.max(-1, Math.min(1, d1[0] * d2[0] + d1[1] * d2[1]))) * 180 / Math.PI;
        if (ang < minTurn || ang > 175) continue;
        const det = d1[0] * (-d2[1]) - d1[1] * (-d2[0]); if (Math.abs(det) < 1e-6) continue;
        const A = pts[k1], B = pts[k2], rx = B[0] - A[0], ry = B[1] - A[1];
        const t1 = (rx * (-d2[1]) - ry * (-d2[0])) / det, t2 = -(d1[0] * ry - d1[1] * rx) / det;
        if (t1 < 0 || t2 < 0) continue;
        const X = [A[0] + d1[0] * t1, A[1] + d1[1] * t1], P = pts[k];
        const gap = Math.hypot(X[0] - P[0], X[1] - P[1]); if (gap < 0.6 || gap > 2.5 * D) continue;
        // ask the original pixels: is the corner really sharp? (sample between the true corner and the rounded curve)
        let votes = 0, tests = 0;
        for (const f of [0.15, 0.3, 0.45]) { const x = X[0] + (P[0] - X[0]) * f, y = X[1] + (P[1] - X[1]) * f; tests++; if (isShape(x, y) !== inside(x, y)) votes++; }
        if (votes * 3 < tests * 2) continue;
        // rebuild: split the outline at both ends of the corner window, replace the middle with a sharp node at X
        const kb = at(k, -2 * D), ke = at(k, 2 * D);
        const [ib, tb] = where[kb], [ie, te] = where[ke];
        if (ib > ie || (ib === ie && tb >= te)) { // window wraps past the start of the list: rotate and look again
          const sh = (si - Math.floor(n / 2) + n) % n; if (sh === 0) continue; S.push(...S.splice(0, sh)); did = true; break;
        }
        let startIdx, endIdx;
        let eIdx = ie; if (te < 0.999) splitSeg(S, ie, te);            // S[ie].c is now the window end
        if (ib === ie) { if (tb > 0.001) { splitSeg(S, ib, tb / te); startIdx = ib; endIdx = ib + 1; } else { startIdx = ib - 1; endIdx = ib; } }
        else { if (tb < 0.999) { splitSeg(S, ib, tb); startIdx = ib; eIdx = ie + 1; } else startIdx = ib; endIdx = eIdx; }
        if (startIdx < 0) startIdx += S.length;
        // nodes S[startIdx].c (window start) ... S[endIdx].c (window end)
        const n2 = S.length; const Ws = S[startIdx].c, We = S[endIdx % n2].c;
        const tIn = unit(S[startIdx].b, Ws) || d1, tOut = unit(We, S[(endIdx + 1) % n2].a) || d2;
        const l1 = Math.hypot(X[0] - Ws[0], X[1] - Ws[1]) / 3, l2 = Math.hypot(We[0] - X[0], We[1] - X[1]) / 3;
        const segA = { t: 'C', a: [Ws[0] + tIn[0] * l1, Ws[1] + tIn[1] * l1], b: [X[0] - d1[0] * l1, X[1] - d1[1] * l1], c: X.slice(), sharp: true };
        const segB = { t: 'C', a: [X[0] + d2[0] * l2, X[1] + d2[1] * l2], b: [We[0] - tOut[0] * l2, We[1] - tOut[1] * l2], c: We.slice() };
        if (S[endIdx % n2].sharp) segB.sharp = true;
        if (endIdx <= startIdx) continue;
        S.splice(startIdx + 1, endIdx - startIdx, segA, segB);
        fixed++; did = true;
      }
      if (!did) break;
    }
    return fixed;
  }

  // ---------- clean blurred color edges ----------
  // Blur and anti-aliasing leave a thin band of in-between color where two colors meet. If that band got its own
  // palette color, it becomes a sliver layer. Find pixels whose color is a blend of the two colors on either side
  // of a thin band, and give each one to the side it is closer to.
  function cleanBlurEdges(L, w, h, px, pal, r) {
    const K = pal.length; if (K < 3) return 0;
    const labs = pal.map(p => rgb2lab(...p.rgb));
    const blendT = (C, a, b) => { // position (0..1) of color C along a->b, or -1 when C is not a mix of a and b
      const A = labs[a], B = labs[b], ab = [B[0] - A[0], B[1] - A[1], B[2] - A[2]];
      const L2 = ab[0] * ab[0] + ab[1] * ab[1] + ab[2] * ab[2]; if (L2 < 25) return -1;
      const t = ((C[0] - A[0]) * ab[0] + (C[1] - A[1]) * ab[1] + (C[2] - A[2]) * ab[2]) / L2;
      if (t < 0.04 || t > 0.96) return -1;
      const d = Math.hypot(A[0] + ab[0] * t - C[0], A[1] + ab[1] * t - C[1], A[2] + ab[2] * t - C[2]);
      return d < 8 + 0.12 * Math.sqrt(L2) ? t : -1;
    };
    const n = w * h;
    let changed = 0;
    const pixLab = i => { const o = i * 4; return rgb2lab(px[o], px[o + 1], px[o + 2]); };
    const dist2 = (C, k) => { const A = labs[k]; return (C[0] - A[0]) ** 2 + (C[1] - A[1]) ** 2 + (C[2] - A[2]) ** 2; };

    // Pass 1, whole bands: a connected patch of one color that is thin (2 x area / edge length = its average width)
    // and whose pixels are mostly mixes of the two colors it sits between is a blur band. All of it is handed
    // to those two colors, so no broken pieces of the band are left behind. Repeated, because a wide blur can be
    // split into two bands of different in-between colors.
    const maxW = Math.max(3, Math.max(w, h) / 100);
    for (let pass = 0; pass < 3; pass++) {
      const { comp, pieces } = findPieces(L, w, h, new Uint8Array(K));
      const per = new Int32Array(pieces.length);
      for (let i = 0; i < n; i++) {
        const c = comp[i]; if (c < 0) continue; const k = L[i], x = i % w;
        if (x > 0 && L[i - 1] !== k) per[c]++; if (x < w - 1 && L[i + 1] !== k) per[c]++;
        if (i >= w && L[i - w] !== k) per[c]++; if (i < n - w && L[i + w] !== k) per[c]++;
      }
      const cand = new Uint8Array(pieces.length); let any = false;
      pieces.forEach((pc, c) => { if (per[c] > 0 && 2 * pc.area / per[c] <= maxW) { cand[c] = 1; any = true; } });
      if (!any) break;
      const nb = new Map(), pix = new Map();
      for (let i = 0; i < n; i++) {
        const c = comp[i]; if (c < 0 || !cand[c]) continue; const k = L[i], x = i % w;
        let m = nb.get(c); if (!m) { m = new Map(); nb.set(c, m); pix.set(c, []); }
        pix.get(c).push(i);
        for (const j of [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, i >= w ? i - w : -1, i < n - w ? i + w : -1]) { if (j < 0) continue; const v = L[j]; if (v >= 0 && v !== k) m.set(v, (m.get(v) || 0) + 1); }
      }
      let did = 0;
      for (const [c, m] of nb) {
        const top = [...m.entries()].sort((p, q) => q[1] - p[1]).slice(0, 3).map(e => e[0]); if (top.length < 2) continue;
        const P = pix.get(c), step = Math.max(1, Math.floor(P.length / 200)), sample = []; for (let q = 0; q < P.length; q += step) sample.push(pixLab(P[q]));
        let best = null;
        for (let u = 0; u < top.length; u++) for (let v = u + 1; v < top.length; v++) {
          let hit = 0; for (const C of sample) if (blendT(C, top[u], top[v]) >= 0) hit++;
          const f = hit / sample.length; if (f >= 0.6 && (!best || f > best.f)) best = { a: top[u], b: top[v], f };
        }
        if (!best) continue;
        for (const i of P) { const C = pixLab(i), t = blendT(C, best.a, best.b); L[i] = t >= 0 ? (t < 0.5 ? best.a : best.b) : (dist2(C, best.a) <= dist2(C, best.b) ? best.a : best.b); }
        did += P.length;
      }
      changed += did; if (!did) break;
    }

    // Pass 2, thin fringes: a pixel in a band of its color no wider than r, between two other colors, whose own
    // color is a mix of those two, goes to the side it is closer to.
    // only look at pixels within r of a color change (row then column sliding window over an edge map)
    const edge = new Uint8Array(n);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, c = L[i];
      if ((x > 0 && L[i - 1] !== c) || (x < w - 1 && L[i + 1] !== c) || (y > 0 && L[i - w] !== c) || (y < h - 1 && L[i + w] !== c)) edge[i] = 1;
    }
    const band = new Uint8Array(n), tmp = new Uint8Array(n);
    for (let y = 0; y < h; y++) { let cnt = 0; const ro = y * w; for (let x = -r; x < w; x++) { const add = x + r; if (add < w) cnt += edge[ro + add]; const rem = x - r - 1; if (rem >= 0) cnt -= edge[ro + rem]; if (x >= 0) tmp[ro + x] = cnt > 0 ? 1 : 0; } }
    for (let x = 0; x < w; x++) { let cnt = 0; for (let y = -r; y < h; y++) { const add = y + r; if (add < h) cnt += tmp[add * w + x]; const rem = y - r - 1; if (rem >= 0) cnt -= tmp[rem * w + x]; if (y >= 0) band[y * w + x] = cnt > 0 ? 1 : 0; } }
    const L0 = L.slice(), dirs = [[1, 0], [0, 1], [1, 1], [1, -1]];
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, k = L0[i]; if (k < 0 || !band[i]) continue;
      const o = i * 4, pl = rgb2lab(px[o], px[o + 1], px[o + 2]);
      let best = null;
      for (const [dx, dy] of dirs) {
        let a = -2, da = 0, b = -2, db = 0;
        for (let s = 1; s <= r + 1; s++) { const xx = x + dx * s, yy = y + dy * s; if (xx < 0 || yy < 0 || xx >= w || yy >= h) break; const v = L0[yy * w + xx]; if (v !== k) { a = v; da = s; break; } }
        if (a < 0) continue;
        for (let s = 1; s <= r + 1; s++) { const xx = x - dx * s, yy = y - dy * s; if (xx < 0 || yy < 0 || xx >= w || yy >= h) break; const v = L0[yy * w + xx]; if (v !== k) { b = v; db = s; break; } }
        if (b < 0 || a === b) continue;
        const width = da + db - 1; if (width > r) continue;         // the band of color k must be thin here
        const t = blendT(pl, a, b); if (t < 0) continue;            // and this pixel's own color must be a mix of the two sides
        if (!best || width < best.width) best = { a, b, t, width };
      }
      if (!best) continue;
      L[i] = best.t < 0.5 ? best.a : best.b;
      changed++;
    }
    return changed;
  }

  // ---------- lines ----------
  // best-fit line through points: {p: centroid, d: unit direction, maxDev: largest distance from the line, lo/hi: extent along it}
  function fitLine(pts) {
    const n = pts.length; if (n < 2) return null;
    let mx = 0, my = 0; for (const q of pts) { mx += q[0]; my += q[1]; } mx /= n; my /= n;
    let sxx = 0, syy = 0, sxy = 0; for (const q of pts) { const x = q[0] - mx, y = q[1] - my; sxx += x * x; syy += y * y; sxy += x * y; }
    const ang = 0.5 * Math.atan2(2 * sxy, sxx - syy), ux = Math.cos(ang), uy = Math.sin(ang);
    let maxDev = 0, lo = Infinity, hi = -Infinity;
    for (const q of pts) { const x = q[0] - mx, y = q[1] - my, a = x * ux + y * uy, pd = Math.abs(x * uy - y * ux); if (pd > maxDev) maxDev = pd; if (a < lo) lo = a; if (a > hi) hi = a; }
    return { p: [mx, my], d: [ux, uy], maxDev, lo, hi };
  }
  const projLine = (L, q) => { const t = (q[0] - L.p[0]) * L.d[0] + (q[1] - L.p[1]) * L.d[1]; return [L.p[0] + L.d[0] * t, L.p[1] + L.d[1] * t]; };
  function crossLines(L1, L2) { // null when (nearly) parallel
    const cr = L1.d[0] * L2.d[1] - L1.d[1] * L2.d[0]; if (Math.abs(cr) < 0.035) return null;   // < 2 degrees
    const t = ((L2.p[0] - L1.p[0]) * L2.d[1] - (L2.p[1] - L1.p[1]) * L2.d[0]) / cr;
    return [L1.p[0] + L1.d[0] * t, L1.p[1] + L1.d[1] * t];
  }
  function bowOf(pts, f) { // how far the middle third of the points sits from the outer thirds, across the line
    const n = pts.length, a = Math.floor(n / 3), b = Math.ceil(2 * n / 3); let sm = 0, nm = 0, so = 0, no = 0;
    for (let i = 0; i < n; i++) { const r = (pts[i][0] - f.p[0]) * f.d[1] - (pts[i][1] - f.p[1]) * f.d[0]; if (i >= a && i < b) { sm += r; nm++; } else { so += r; no++; } }
    return nm && no ? Math.abs(sm / nm - so / no) : 0;
  }
  const dist2D = (A, B) => Math.hypot(A[0] - B[0], A[1] - B[1]);
  function sampleSeg(A, g, pts) { // points along a curve piece, about one every 2 px (A = where the piece starts)
    const L = (dist2D(A, g.c) + dist2D(A, g.a) + dist2D(g.a, g.b) + dist2D(g.b, g.c)) / 2;
    const k = Math.min(64, Math.max(4, Math.ceil(L / 2))); for (let i = 1; i <= k; i++) pts.push(bezPt(A, g, i / k));
  }

  // Straight pieces carry a line {p, d}. Put every node next to a straight piece onto that line: where two
  // straight pieces meet, at the point where their lines cross, so corners come out sharp and in the right place.
  // With fixCorners, a short leftover piece between two straight edges (a cut-off or rounded corner the trace
  // made) is removed and the two edges are run on until they meet.
  function settleLines(S, tol, fixCorners) {
    if (S.length < 2) return;
    const maxMove = Math.max(6, 3 * tol), maxCh = Math.max(4, 3 * tol);
    if (fixCorners) {
      let again = true;
      while (again && S.length > 3) {
        again = false; const n = S.length;
        for (let i = 0; i < n && !again; i++) {
          const pv = S[i]; if (!pv.line) continue;
          // up to 3 short pieces (no straight ones) between this straight edge and the next
          let span = 0, j = i;
          for (let k = 1; k <= 4; k++) { const q = (i + k) % n; if (q === i) break; if (S[q].line) { j = q; break; } span += dist2D(S[(q - 1 + n) % n].c, S[q].c); if (k === 4) span = Infinity; }
          if (j === i || j === (i + 1) % n || span > maxCh) continue;
          const nx = S[j];
          if (Math.abs(pv.line.d[0] * nx.line.d[0] + pv.line.d[1] * nx.line.d[1]) > 0.94) continue;   // edges turn less than 20 degrees
          const X = crossLines(pv.line, nx.line); if (!X) continue;
          if (dist2D(X, lerp2(pv.c, S[(j - 1 + n) % n].c, 0.5)) > 2 * span + tol) continue;
          pv.c = X; pv.sharp = true;
          const drop = []; for (let q = (i + 1) % n; q !== j; q = (q + 1) % n) drop.push(q);
          drop.sort((x, y) => y - x).forEach(q => S.splice(q, 1));
          again = true;
        }
      }
    }
    const n = S.length;
    for (let i = 0; i < n; i++) {
      const g = S[i], nx = S[(i + 1) % n]; if (!g.line && !nx.line) continue;
      let X;
      if (g.line && nx.line) { X = crossLines(g.line, nx.line); if (!X || dist2D(X, g.c) > maxMove) X = lerp2(projLine(g.line, g.c), projLine(nx.line, g.c), 0.5); }
      else X = projLine(g.line || nx.line, g.c);
      const dx = X[0] - g.c[0], dy = X[1] - g.c[1];
      if (!g.line) g.b = [g.b[0] + dx, g.b[1] + dy];      // a curve ending here keeps its handle with the node
      if (!nx.line) nx.a = [nx.a[0] + dx, nx.a[1] + dy];
      g.c = X;
    }
    for (let i = 0; i < n; i++) { const g = S[i]; if (!g.line) continue; const A = S[(i - 1 + n) % n].c; g.a = lerp2(A, g.c, 1 / 3); g.b = lerp2(A, g.c, 2 / 3); }
    const dirOf = i => { const A = S[(i - 1 + n) % n].c, E = S[i].c, l = dist2D(A, E); return l < 1e-6 ? null : [(E[0] - A[0]) / l, (E[1] - A[1]) / l]; };
    for (let i = 0; i < n; i++) {
      const g = S[i], nx = S[(i + 1) % n], N = g.c;
      if (g.line && nx.line) { const u = dirOf(i), v = dirOf((i + 1) % n); if (u && v && u[0] * v[0] + u[1] * v[1] < 0.9994) g.sharp = true; }
      else if (g.line && !g.sharp) {        // line then curve: if the curve already leaves nearly along the line, make it exact
        const u = dirOf(i), hl = dist2D(nx.a, N); if (!u || hl < 1e-6) continue;
        if (((nx.a[0] - N[0]) * u[0] + (nx.a[1] - N[1]) * u[1]) / hl > 0.9) nx.a = [N[0] + u[0] * hl, N[1] + u[1] * hl]; else g.sharp = true;
      } else if (nx.line && !g.sharp) {     // curve then line
        const v = dirOf((i + 1) % n), hl = dist2D(g.b, N); if (!v || hl < 1e-6) continue;
        if (((N[0] - g.b[0]) * v[0] + (N[1] - g.b[1]) * v[1]) / hl > 0.9) g.b = [N[0] - v[0] * hl, N[1] - v[1] * hl]; else g.sharp = true;
      }
    }
  }

  // ---------- straighten near-straight edges ----------
  // Runs of curve pieces that stay within the tolerance of their best-fit straight line become one true straight
  // line along that fit (not just from end node to end node, which the trace tends to pull inward at corners).
  // Gentle curves must not become flat facets. A wobbly straight edge strays from its line at random; an arc bows
  // to one side (its middle third sits on the other side of the line from its ends), so a run that bows is not straight.
  function straighten(p, tol, fixCorners) {
    if (p.k !== 'b' || p.segs.length < 2) return 0;
    let S = p.segs; const n = S.length;
    const si = S.findIndex(g => g.sharp);                      // start just after a corner, so no run wraps across one
    if (si >= 0 && si !== n - 1) S = S.slice(si + 1).concat(S.slice(0, si + 1));
    const out = [], minLen = Math.max(4, 2 * tol); let count = 0, i = 0;
    while (i < n) {
      const P0 = S[(i - 1 + n) % n].c; let best = -1, line = null; const pts = [P0];
      for (let j = i; j < n; j++) {
        sampleSeg(S[(j - 1 + n) % n].c, S[j], pts);
        const f = fitLine(pts); if (!f) break; const len = f.hi - f.lo;
        if (len < 1 || f.maxDev > Math.min(tol, Math.max(0.5, 0.015 * len)) || bowOf(pts, f) > Math.max(0.35, 0.002 * len)) break;
        if (len >= minLen) { best = j; line = { p: f.p, d: f.d }; }   // tiny bits have no reliable direction: leave them as curves
      }
      if (best < 0) { out.push(S[i]); i++; continue; }
      const E = S[best].c, g0 = S[i];
      const dev = q => { const dx = E[0] - P0[0], dy = E[1] - P0[1], l = Math.hypot(dx, dy) || 1; return Math.abs((q[0] - P0[0]) * dy - (q[1] - P0[1]) * dx) / l; };
      if (best > i || dev(g0.a) > 0.05 || dev(g0.b) > 0.05) count++;
      out.push({ t: 'C', a: lerp2(P0, E, 1 / 3), b: lerp2(P0, E, 2 / 3), c: E.slice(), straight: true, line, sharp: !!S[best].sharp });
      i = best + 1;
    }
    if (out.length < 2 || !count) return 0;
    settleLines(out, tol, fixCorners);
    p.segs = out;
    return count;
  }

  // ---------- snap to color edges ----------
  // The trace follows the pixel staircase and the curve fit may stray up to the curve tolerance. Snapping looks
  // at the original pixels across the outline and finds, to a fraction of a pixel, where the color is halfway
  // between the two sides: that is where the eye sees the edge.
  function makeSampler(px, w, h) {
    const get = (x, y, k) => { x = x < 0 ? 0 : x >= w ? w - 1 : x; y = y < 0 ? 0 : y >= h ? h - 1 : y; const o = (y * w + x) * 4, a = px[o + 3] / 255; return k < 3 ? px[o + k] * a : px[o + 3]; };
    return (x, y) => {
      const x0 = Math.floor(x - 0.5), y0 = Math.floor(y - 0.5), fx = x - 0.5 - x0, fy = y - 0.5 - y0, out = [0, 0, 0, 0];
      for (let k = 0; k < 4; k++) out[k] = (get(x0, y0, k) * (1 - fx) + get(x0 + 1, y0, k) * fx) * (1 - fy) + (get(x0, y0 + 1, k) * (1 - fx) + get(x0 + 1, y0 + 1, k) * fx) * fy;
      return out;
    };
  }
  // offset along (nx, ny) from (x, y) to the color edge, within +-R; null when there's no clear edge there
  function edgeAt(sample, x, y, nx, ny, R) {
    const steps = Math.round(R * 4), prof = [];
    for (let k = 0; k <= steps; k++) { const s = -R + k * 0.5; prof.push(sample(x + nx * s, y + ny * s)); }
    const A = prof[0].map((v, k) => (v + prof[1][k]) / 2), B = prof[steps].map((v, k) => (v + prof[steps - 1][k]) / 2);
    const ab = B.map((v, k) => v - A[k]), L2 = ab.reduce((s, v) => s + v * v, 0); if (L2 < 1600) return null;
    const t = prof.map(c => ((c[0] - A[0]) * ab[0] + (c[1] - A[1]) * ab[1] + (c[2] - A[2]) * ab[2] + (c[3] - A[3]) * ab[3]) / L2);
    let best = null;
    for (let k = 0; k < steps; k++) {
      const a = t[k] - 0.5, b = t[k + 1] - 0.5; if (a * b > 0 || t[k] === t[k + 1]) continue;
      const s = -R + k * 0.5 + 0.5 * (0.5 - t[k]) / (t[k + 1] - t[k]);
      if (best === null || Math.abs(s) < Math.abs(best)) best = s;
    }
    return best;
  }
  function snapPath(p, ctx) {
    if (p.k !== 'b' || p.segs.length < 2) return 0;
    const { sample, R, skip } = ctx, S = p.segs, n = S.length; let moved = 0;
    const probe = (x, y, nx, ny) => (skip && skip(x, y, nx, ny)) ? null : edgeAt(sample, x, y, nx, ny, R);
    const unit = (x, y) => { const l = Math.hypot(x, y); return l < 1e-9 ? null : [x / l, y / l]; };
    // 1. straight edges: refit each line to edge points found along its middle
    for (let i = 0; i < n; i++) {
      const g = S[i]; if (!g.line) continue;
      const A = S[(i - 1 + n) % n].c, E = g.c, u = unit(E[0] - A[0], E[1] - A[1]); if (!u || dist2D(A, E) < 3) continue;
      const m = Math.min(40, Math.max(3, Math.round(dist2D(A, E) / 3))), pts = [];
      for (let q = 0; q < m; q++) { const tt = 0.15 + 0.7 * (q + 0.5) / m, x = A[0] + (E[0] - A[0]) * tt, y = A[1] + (E[1] - A[1]) * tt, s = probe(x, y, -u[1], u[0]); if (s !== null) pts.push([x - u[1] * s, y + u[0] * s]); }
      if (pts.length < Math.max(3, m * 0.5)) continue;
      if (dist2D(A, E) < 24 || pts.length < 6) {
        // short line: too few readings to trust a new direction, so only slide it sideways onto the edge (median offset)
        const offs = pts.map(q => (q[0] - A[0]) * -u[1] + (q[1] - A[1]) * u[0]).sort((x, y) => x - y), o = offs[offs.length >> 1];
        const L0 = g.line, nn = [-L0.d[1], L0.d[0]], sgn = Math.sign(nn[0] * -u[1] + nn[1] * u[0]) || 1;
        const base = (projLine(L0, A)[0] - A[0]) * -u[1] + (projLine(L0, A)[1] - A[1]) * u[0];   // where the line sits now, across
        const sh = (o - base) * sgn; g.line = { p: [L0.p[0] + nn[0] * sh, L0.p[1] + nn[1] * sh], d: L0.d }; moved++;
      } else { const f = fitLine(pts); if (f && f.maxDev <= R) { g.line = { p: f.p, d: f.d }; moved++; } }
    }
    // 2. smooth nodes between curves: move each onto the edge along its normal; its handles move with it
    for (let i = 0; i < n; i++) {
      const g = S[i], nx = S[(i + 1) % n]; if (g.line || nx.line || g.sharp) continue;
      const T = unit(nx.a[0] - g.b[0], nx.a[1] - g.b[1]); if (!T) continue;
      const s = probe(g.c[0], g.c[1], -T[1], T[0]); if (s === null || Math.abs(s) < 0.05) continue;
      const dx = -T[1] * s, dy = T[0] * s;
      g.c = [g.c[0] + dx, g.c[1] + dy]; g.b = [g.b[0] + dx, g.b[1] + dy]; nx.a = [nx.a[0] + dx, nx.a[1] + dy]; moved++;
    }
    // 3. middle of each curve: lengthen or shorten both handles along their own direction (so the curve still leaves
    //    each node the same way) until the curve's midpoint sits on the edge as well
    for (let i = 0; i < n; i++) {
      const g = S[i]; if (g.line) continue; const A = S[(i - 1 + n) % n].c, M = bezPt(A, g, 0.5);
      const T = unit(g.c[0] + g.b[0] - g.a[0] - A[0], g.c[1] + g.b[1] - g.a[1] - A[1]); if (!T) continue;
      const nx = -T[1], ny = T[0];
      const s = probe(M[0], M[1], nx, ny); if (s === null || Math.abs(s) < 0.05) continue;
      const la = dist2D(A, g.a), lb = dist2D(g.c, g.b), u0 = unit(g.a[0] - A[0], g.a[1] - A[1]), u1 = unit(g.b[0] - g.c[0], g.b[1] - g.c[1]);
      // the midpoint moves 3/8 of the handle change, along (u0 + u1)
      const gain = u0 && u1 ? 0.375 * ((u0[0] + u1[0]) * nx + (u0[1] + u1[1]) * ny) : 0;
      if (Math.abs(gain) > 0.15) {
        const dl = Math.max(-0.6 * Math.min(la, lb), Math.min(la + lb, s / gain));   // keep handles a sensible length
        g.a = [g.a[0] + u0[0] * dl, g.a[1] + u0[1] * dl]; g.b = [g.b[0] + u1[0] * dl, g.b[1] + u1[1] * dl];
      } else { // nearly flat curve: its handles lie along the chord, so slide them across instead
        const k = 4 / 3 * s; g.a = [g.a[0] + nx * k, g.a[1] + ny * k]; g.b = [g.b[0] + nx * k, g.b[1] + ny * k];
      }
      moved++;
    }
    // 4. line ends and corners follow the refitted lines
    settleLines(S, ctx.tol, ctx.fixCorners);
    return moved;
  }
  function snapCircle(fc, ctx) {
    const pts = [];
    for (let k = 0; k < 32; k++) {
      const a = k / 32 * Math.PI * 2, nx = Math.cos(a), ny = Math.sin(a), x = fc.cx + fc.r * nx, y = fc.cy + fc.r * ny;
      if (ctx.skip && ctx.skip(x, y, nx, ny)) continue;
      const s = edgeAt(ctx.sample, x, y, nx, ny, ctx.R); if (s !== null) pts.push({ x: x + nx * s, y: y + ny * s });
    }
    if (pts.length < 16) return fc;
    const f = fitCircle(pts); if (!f || Math.abs(f.r - fc.r) > ctx.R || Math.hypot(f.cx - fc.cx, f.cy - fc.cy) > ctx.R) return fc;
    return f;
  }

  // ---------- separate pieces ----------
  // Every connected island of one color is a piece. comp[i] = piece id of pixel i (-1 = none).
  function findPieces(L, w, h, skip) {
    const n = w * h, comp = new Int32Array(n).fill(-1), stack = new Int32Array(n), pieces = [];
    for (let s0 = 0; s0 < n; s0++) {
      const k = L[s0]; if (k < 0 || skip[k] || comp[s0] >= 0) continue;
      const id = pieces.length; let sp = 0; stack[sp++] = s0; comp[s0] = id;
      let area = 0, x0 = w, y0 = h, x1 = 0, y1 = 0;
      while (sp) {
        const i = stack[--sp]; area++;
        const x = i % w, y = (i / w) | 0;
        if (x < x0) x0 = x; if (x > x1) x1 = x; if (y < y0) y0 = y; if (y > y1) y1 = y;
        if (x > 0 && comp[i - 1] < 0 && L[i - 1] === k) { comp[i - 1] = id; stack[sp++] = i - 1; }
        if (x < w - 1 && comp[i + 1] < 0 && L[i + 1] === k) { comp[i + 1] = id; stack[sp++] = i + 1; }
        if (y > 0 && comp[i - w] < 0 && L[i - w] === k) { comp[i - w] = id; stack[sp++] = i - w; }
        if (y < h - 1 && comp[i + w] < 0 && L[i + w] === k) { comp[i + w] = id; stack[sp++] = i + w; }
      }
      pieces.push({ id, label: k, area, x0, y0, x1, y1, depth: 0 });
    }
    return { comp, pieces };
  }
  // depth = how many other pieces enclose this one (sit all the way around it). Outer pieces go underneath.
  function pieceDepths(comp, pieces, w, h) {
    const stamp = new Int32Array(pieces.length).fill(-1);
    for (const P of pieces) {
      const bw = P.x1 - P.x0 + 3, bh = P.y1 - P.y0 + 3; if (bw < 5 || bh < 5) continue;
      const vis = new Uint8Array(bw * bh), st = new Int32Array(bw * bh); let sp = 0;
      const ox = P.x0 - 1, oy = P.y0 - 1;
      const isP = (lx, ly) => { const x = ox + lx, y = oy + ly; return x >= 0 && y >= 0 && x < w && y < h && comp[y * w + x] === P.id; };
      const push = (lx, ly) => { const j = ly * bw + lx; if (!vis[j] && !isP(lx, ly)) { vis[j] = 1; st[sp++] = j; } };
      for (let lx = 0; lx < bw; lx++) { push(lx, 0); push(lx, bh - 1); }
      for (let ly = 1; ly < bh - 1; ly++) { push(0, ly); push(bw - 1, ly); }
      while (sp) {
        const j = st[--sp], lx = j % bw, ly = (j / bw) | 0;
        if (lx > 0) push(lx - 1, ly); if (lx < bw - 1) push(lx + 1, ly); if (ly > 0) push(lx, ly - 1); if (ly < bh - 1) push(lx, ly + 1);
      }
      for (let ly = 1; ly < bh - 1; ly++) for (let lx = 1; lx < bw - 1; lx++) {
        if (vis[ly * bw + lx] || isP(lx, ly)) continue;            // reached from outside, or part of P itself
        const q = comp[(oy + ly) * w + ox + lx];
        if (q >= 0 && stamp[q] !== P.id) { stamp[q] = P.id; pieces[q].depth++; }
      }
    }
  }

  // ---------- backplate ----------
  // squared Euclidean distance transform (Felzenszwalb & Huttenlocher), 1D pass
  function edt1(f, n, d, v, z) {
    let k = 0; v[0] = 0; z[0] = -1e30; z[1] = 1e30;
    for (let q = 1; q < n; q++) {
      let s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]);
      while (s <= z[k]) { k--; s = ((f[q] + q * q) - (f[v[k]] + v[k] * v[k])) / (2 * q - 2 * v[k]); }
      k++; v[k] = q; z[k] = s; z[k + 1] = 1e30;
    }
    k = 0;
    for (let q = 0; q < n; q++) { while (z[k + 1] < q) k++; d[q] = (q - v[k]) * (q - v[k]) + f[v[k]]; }
  }
  // silhouette of the whole design (holes filled), grown outward by borderPx; padded so the border fits
  function backplateMask(L, w, h, bgIdx, borderPx) {
    const pad = Math.ceil(borderPx) + 2, W2 = w + 2 * pad, H2 = h + 2 * pad, n2 = W2 * H2;
    const m = new Uint8Array(n2);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const v = L[y * w + x]; if (v >= 0 && v !== bgIdx) m[(y + pad) * W2 + x + pad] = 1; }
    const outside = new Uint8Array(n2), st = new Int32Array(n2); let sp = 0;
    const push = j => { if (!outside[j] && !m[j]) { outside[j] = 1; st[sp++] = j; } };
    for (let x = 0; x < W2; x++) { push(x); push((H2 - 1) * W2 + x); }
    for (let y = 0; y < H2; y++) { push(y * W2); push(y * W2 + W2 - 1); }
    while (sp) { const j = st[--sp], x = j % W2; if (x > 0) push(j - 1); if (x < W2 - 1) push(j + 1); if (j >= W2) push(j - W2); if (j < n2 - W2) push(j + W2); }
    for (let j = 0; j < n2; j++) if (!outside[j]) m[j] = 1;           // fill holes
    if (borderPx > 0) {
      const INF = 1e20, N = Math.max(W2, H2), f = new Float64Array(N), d = new Float64Array(N), v = new Int32Array(N), z = new Float64Array(N + 1);
      const D = new Float64Array(n2);
      for (let x = 0; x < W2; x++) { for (let y = 0; y < H2; y++) f[y] = m[y * W2 + x] ? 0 : INF; edt1(f, H2, d, v, z); for (let y = 0; y < H2; y++) D[y * W2 + x] = d[y]; }
      for (let y = 0; y < H2; y++) { const ro = y * W2; for (let x = 0; x < W2; x++) f[x] = D[ro + x]; edt1(f, W2, d, v, z); for (let x = 0; x < W2; x++) D[ro + x] = d[x]; }
      const b2 = borderPx * borderPx; for (let j = 0; j < n2; j++) m[j] = D[j] <= b2 ? 1 : 0;
    }
    let bx0 = W2, by0 = H2, bx1 = -1, by1 = -1;
    for (let y = 0; y < H2; y++) for (let x = 0; x < W2; x++) if (m[y * W2 + x]) { if (x < bx0) bx0 = x; if (x > bx1) bx1 = x; if (y < by0) by0 = y; if (y > by1) by1 = y; }
    return { m, W2, H2, pad, box: bx1 < 0 ? null : [bx0 - pad, by0 - pad, bx1 + 1 - pad, by1 + 1 - pad] };
  }

  // ---------- main ----------
  // img: {data:Uint8ClampedArray RGBA, width, height} already at trace resolution; scaleBack = original/trace
  // opts: {colors (0=auto), palette (optional fixed [[r,g,b]]), smooth 0..1, corners 0..1, circleTol, pointy, autoCorners,
  //        dropBackground, mode ('stack'|'cut'), mmPerPx (mm per trace pixel), curveTolMm, speckMm2, straighten,
  //        cleanBlur, pieces, backplate, backplateBorderMm, backplateColor}
  function vectorize(img, opts, progress) {
    const w = img.width, h = img.height, px = img.data;
    const t0 = Date.now(); const log = (m) => progress && progress(m);
    let pal = opts.palette && opts.palette.length ? opts.palette.map(rgb => ({ rgb, area: 0 })) : findPalette(px, w, h, opts);
    log('Sorting pixels into ' + pal.length + ' colors…');
    let L = labelize(px, w, h, pal);
    const res = Math.max(w, h);
    const smooth = opts.smooth ?? 0.5, detail = opts.detail ?? 0.5, corners = opts.corners ?? 0.5;
    const mmpp = opts.mmPerPx > 0 ? opts.mmPerPx : 0;   // mm per trace pixel; 0 = no print size given (old pixel rules)
    let nBlur = 0;
    if (opts.cleanBlur) { log('Cleaning blurred color edges…'); nBlur = cleanBlurEdges(L, w, h, px, pal, Math.max(2, Math.round(res / 400))); }
    const rad = res > 1400 ? 2 : 1;
    L = modeFilter(L, w, h, rad, 1 + Math.round(smooth * 2), pal.length);
    // tiny specks: islands smaller than speckMm2 merge into the color around them
    const minArea = mmpp ? (opts.speckMm2 > 0 ? Math.max(1, Math.round(opts.speckMm2 / (mmpp * mmpp))) : 0)
      : Math.round((1 - detail) * (res / 2000) ** 2 * 120) + 2;
    L = despeckle(L, w, h, minArea);
    // area per label after cleanup
    const area = new Array(pal.length).fill(0); for (let i = 0; i < L.length; i++) if (L[i] >= 0) area[L[i]]++;
    pal.forEach((p, k) => p.area = area[k]);
    // background: color touching the border most, if opaque
    let bgIdx = -1;
    if (opts.dropBackground) {
      const bc = new Array(pal.length).fill(0); for (let x = 0; x < w; x++) { const a = L[x], b = L[(h - 1) * w + x]; if (a >= 0) bc[a]++; if (b >= 0) bc[b]++; } for (let y = 0; y < h; y++) { const a = L[y * w], b = L[y * w + w - 1]; if (a >= 0) bc[a]++; if (b >= 0) bc[b]++; }
      const m = bc.indexOf(Math.max(...bc)); if (bc[m] > (w + h)) bgIdx = m;
    }
    // stacking order: big areas at the bottom
    const order = pal.map((p, k) => k).filter(k => pal[k].area > 0 && k !== bgIdx).sort((a, b) => pal[b].area - pal[a].area);
    const alphaMax = 1.334 - corners * 0.9;           // more corners -> lower alpha
    // curve tolerance: how far (trace pixels) a fitted curve may stray from the pixel outline
    const optTol = mmpp ? Math.min(20, Math.max(0.1, (opts.curveTolMm ?? 0.2) / mmpp)) : 0.15 + smooth * 0.6;
    const turd = Math.max(2, Math.round(minArea * 0.6));
    const s = opts.scaleBack || 1;
    const cut = opts.mode === 'cut';
    const layers = []; const st = { corners: 0, curves: 0, circles: 0, tips: 0, auto: 0, straight: 0, snapped: 0 };
    const palLabs = pal.map(p => rgb2lab(...p.rgb));
    const rank = new Int16Array(pal.length).fill(-1); order.forEach((k, i) => rank[k] = i);
    const mask = new Uint8Array(w * h);
    const ctol = opts.circleTol ?? 0.35;
    const fixCorners = opts.autoCorners !== false;
    // snap to color edges: look this far (trace px) either side of the outline for the real edge
    const snapCtx = opts.snapEdges ? {
      sample: makeSampler(px, w, h), R: Math.min(8, Math.max(3, optTol + 2)), tol: optTol, fixCorners,
      // stacked pieces reach under the pieces above them on purpose (mask value 2): leave those parts where they are
      skip: (x, y, nx, ny) => { for (const d of [-1.5, 0, 1.5]) { const xi = Math.round(x + nx * d), yi = Math.round(y + ny * d); if (xi >= 0 && yi >= 0 && xi < w && yi < h && mask[yi * w + xi] === 2) return true; } return false; }
    } : null;

    // potrace paths -> structured paths in output coordinates (circle snap, tips, corners, straightening)
    function finish(paths, job) {
      const out = [];
      for (const p of paths) {
        if (job.outerOnly && p.sign === '-') continue;
        const c = p.curve; if (!c || !c.n) continue;
        const hole = p.sign === '-';
        { // Potrace can return zero-width slivers along the image edge: skip outlines with no real area
          const sp = sampleCurve(c, 4); let a2 = 0, bx0 = 1e9, bx1 = -1e9, by0 = 1e9, by1 = -1e9;
          for (let q = 0; q < sp.length; q++) { const A = sp[q], B = sp[(q + 1) % sp.length]; a2 += A.x * B.y - B.x * A.y; if (A.x < bx0) bx0 = A.x; if (A.x > bx1) bx1 = A.x; if (A.y < by0) by0 = A.y; if (A.y > by1) by1 = A.y; }
          if (Math.abs(a2 / 2) < 2 || bx1 - bx0 < 1 || by1 - by0 < 1) continue;
        }
        const nCorn = c.tag.filter(t => t === 'CORNER').length;
        if (ctol > 0 && c.n >= 4 && nCorn <= (ctol >= 0.6 ? 3 : 0)) {
          const pts = sampleCurve(c, 6); const fc = fitCircle(pts);
          let ar = 0; for (let q = 0; q < pts.length; q++) { const a = pts[q], b = pts[(q + 1) % pts.length]; ar += a.x * b.y - b.x * a.y; } ar = Math.abs(ar / 2);
          const relMax = 0.004 + ctol * ctol * 0.046, areaTol = 0.008 + ctol * 0.05;
          if (fc && fc.r > res * 0.01 && Math.abs(ar / (Math.PI * fc.r * fc.r) - 1) < areaTol && fc.max < Math.max(1.0, fc.r * relMax)) {
            const f2c = job.snap && snapCtx ? snapCircle(fc, snapCtx) : fc;
            out.push({ k: 'o', cx: f2c.cx * s, cy: f2c.cy * s, r: f2c.r * s, auto: true, hole }); st.circles++; continue;
          }
        }
        if (job.tips && opts.pointy !== false) st.tips += sharpenTips(c, { px, w, h, L, mask, pal, color: pal[job.k].rgb, res, label: job.k, cut: job.cut }, opts.pointy === undefined ? 0.5 : +opts.pointy);
        const pth = toCurves(curveToPath(c, 1));
        if (job.inSet && opts.autoCorners !== false) st.auto += autoCorners(pth, { px, w, h, inSet: job.inSet, labs: palLabs, res, hole, strength: corners });
        if (opts.straighten) st.straight += straighten(pth, optTol, fixCorners);
        if (job.snap && snapCtx) st.snapped += snapPath(pth, snapCtx);
        pth.segs.forEach(g => { if (g.sharp) st.corners++; else st.curves++; });
        pth.hole = hole; out.push(scalePath(pth, s));
      }
      return out;
    }

    let nPieces = 0;
    if (!opts.pieces) {
      // one layer per color
      for (let li = 0; li < order.length; li++) {
        const k = order[li];
        log('Tracing color ' + (li + 1) + ' of ' + order.length + '…');
        for (let i = 0; i < L.length; i++) { const v = L[i]; mask[i] = cut ? (v === k ? 1 : 0) : (v >= 0 && rank[v] >= li ? 1 : 0); }
        const paths = traceMask(mask, w, h, { turd, alphaMax, optTol });
        const inSet = pal.map((_, q) => cut ? q === k : rank[q] >= li);
        layers.push({ color: hex(pal[k].rgb), paths: finish(paths, { k, cut, tips: true, inSet, snap: true }) });
      }
    } else {
      // one layer per piece, stacked from the outside in
      log('Finding separate pieces…');
      const skip = new Uint8Array(pal.length); if (bgIdx >= 0) skip[bgIdx] = 1;
      const { comp, pieces } = findPieces(L, w, h, skip);
      pieceDepths(comp, pieces, w, h);
      const sorted = pieces.slice().sort((a, b) => a.depth - b.depth || rank[a.label] - rank[b.label] || b.area - a.area);
      const ordOf = new Int32Array(pieces.length); sorted.forEach((pc, i) => ordOf[pc.id] = i);
      // stacked: each piece reaches this many pixels under the pieces above it. The fitted curve may sit up to the
      // curve tolerance inside the pixels, so the reach has to be bigger than that or seams would show gaps.
      const d = cut ? 0 : Math.ceil(optTol) + 2;
      for (let i = 0; i < sorted.length; i++) {
        const pc = sorted[i];
        if (i % 25 === 0) log('Tracing piece ' + (i + 1) + ' of ' + sorted.length + '…');
        const x0 = Math.max(0, pc.x0 - d - 1), y0 = Math.max(0, pc.y0 - d - 1), x1 = Math.min(w - 1, pc.x1 + d + 1), y1 = Math.min(h - 1, pc.y1 + d + 1);
        for (let y = y0; y <= y1; y++) for (let x = x0; x <= x1; x++) { const g = y * w + x; mask[g] = comp[g] === pc.id ? 1 : 0; }
        if (d) { // spread the piece d pixels (square box: a row pass then a column pass), keep only what lands on pieces above it
          const rw = x1 - x0 + 1, rh = y1 - y0 + 1, A = new Uint8Array(rw * rh), B = new Uint8Array(rw * rh);
          for (let y = 0; y < rh; y++) { let cnt = 0; const ro = (y + y0) * w + x0, rb = y * rw;
            for (let x = -d; x < rw; x++) { const ad = x + d; if (ad < rw && mask[ro + ad]) cnt++; const rm = x - d - 1; if (rm >= 0 && mask[ro + rm]) cnt--; if (x >= 0) A[rb + x] = cnt > 0 ? 1 : 0; } }
          for (let x = 0; x < rw; x++) { let cnt = 0;
            for (let y = -d; y < rh; y++) { const ad = y + d; if (ad < rh) cnt += A[ad * rw + x]; const rm = y - d - 1; if (rm >= 0) cnt -= A[rm * rw + x]; if (y >= 0) B[y * rw + x] = cnt > 0 ? 1 : 0; } }
          for (let y = 0; y < rh; y++) for (let x = 0; x < rw; x++) {
            if (!B[y * rw + x]) continue; const g = (y + y0) * w + x + x0, q = comp[g];
            if (!mask[g] && q >= 0 && ordOf[q] > i) mask[g] = 2;
          }
        }
        const paths = traceMask(mask, w, h, { turd, alphaMax, optTol, crop: [x0, y0, x1, y1] });
        const k = pc.label;
        const out = finish(paths, { k, cut: true, tips: true, inSet: pal.map((_, q) => q === k), outerOnly: !cut, snap: true });
        for (let y = y0; y <= y1; y++) mask.fill(0, y * w + x0, y * w + x1 + 1);
        if (out.length) { layers.push({ color: hex(pal[k].rgb), paths: out, piece: true }); nPieces++; }
      }
    }

    let extent = [0, 0, w * s, h * s];
    if (opts.backplate) {
      log('Adding the backplate…');
      const borderPx = mmpp ? Math.max(0, (opts.backplateBorderMm ?? 0) / mmpp) : 0;
      const bp = backplateMask(L, w, h, bgIdx, borderPx);
      if (bp.box) {
        const paths = traceMask(bp.m, bp.W2, bp.H2, { turd, alphaMax, optTol, shift: [-bp.pad, -bp.pad] });
        const out = finish(paths, { outerOnly: true, inSet: borderPx < 0.5 ? pal.map((_, q) => q !== bgIdx) : null });
        if (out.length) {
          layers.unshift({ color: opts.backplateColor || '#000000', paths: out, backplate: true });
          extent = [Math.min(0, bp.box[0] * s), Math.min(0, bp.box[1] * s), Math.max(w * s, bp.box[2] * s), Math.max(h * s, bp.box[3] * s)];
        }
      }
    }
    return {
      layers, extent,
      palette: pal.map((p, k) => ({ hex: hex(p.rgb), rgb: p.rgb, area: p.area, bg: k === bgIdx })),
      stats: { corners: st.corners, curves: st.curves, circles: st.circles, tips: st.tips, autoCorners: st.auto, straightened: st.straight, snapped: st.snapped, blurFixed: nBlur, pieces: nPieces, speckPx: minArea, tolPx: optTol, ms: Date.now() - t0, w, h }
    };
  }

  function toSVG(result, W, H) {
    return '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ' + W + ' ' + H + '" width="' + W + '" height="' + H + '">\n' +
      result.layers.map((l, i) => '<path id="color-' + (i + 1) + '" fill="' + l.color + '" fill-rule="evenodd" d="' + layerD(l) + '"/>').join('\n') + '\n</svg>';
  }

  root.Vectorizer = { vectorize, toSVG, findPalette, pathD, layerD, makeCircle, samplePath, fitCircle };
})(typeof self !== 'undefined' ? self : this);
