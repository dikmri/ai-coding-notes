import{c as pe,d as he,e as St}from"./chunk-EOF4O2VP.js";var Mt=()=>globalThis.__HF_VIRTUAL_TIME__;function M(e,t,...n){return(Mt()?.originalSetTimeout??setTimeout)(e,t,...n)}function H(e){(Mt()?.originalClearTimeout??clearTimeout)(e??void 0)}var F="data-fx-chain",Li=F.slice(5),Tt=1,Z=(e="frequency",t="Frequency",n=1e3,r=20,o=2e4)=>({kind:"number",key:e,label:t,unit:"Hz",min:r,max:o,step:1,default:n,scale:"log",automatable:!0}),Ne=(e=.707,t="Bandwidth: higher is narrower.")=>({kind:"number",key:"q",label:"Q",unit:"",min:.1,max:20,step:.01,default:e,scale:"log",automatable:!0,hint:t}),ge=(e=-40,t=40,n=0)=>({kind:"number",key:"gain",label:"Gain",unit:"dB",min:e,max:t,step:.1,default:n,automatable:!0}),xt={kind:"enum",key:"poles",label:"Slope",options:[{value:"1",label:"6 dB/oct"},{value:"2",label:"12 dB/oct"}],default:"2",hint:"Two poles is the usual biquad; one pole is gentler."},Rt=[{id:"gain",label:"Gain",group:"dynamics",description:"Raise or lower the whole signal. Automate it to duck under something else.",params:[ge(-60,12,0)],web:"gain-node"},{id:"peaking",label:"Peaking EQ",group:"filter",description:"Boost or cut a band, leaving everything either side alone.",params:[Z("frequency","Frequency",1e3),ge(-40,40,0),Ne(1)],web:"biquad-peaking"},{id:"lowshelf",label:"Low Shelf",group:"filter",description:"Lift or drop everything below the corner frequency.",params:[Z("frequency","Frequency",200,20,2e3),ge(-40,40,0)],web:"biquad-lowshelf"},{id:"highshelf",label:"High Shelf",group:"filter",description:"Lift or drop everything above the corner frequency.",params:[Z("frequency","Frequency",4e3,500,2e4),ge(-40,40,0)],web:"biquad-highshelf"},{id:"highpass",label:"High-pass",group:"filter",description:"Remove low frequencies: the usual fix for rumble on a voice.",params:[Z("frequency","Cutoff",300,20,2e4),Ne(.707),xt],web:"biquad-highpass"},{id:"lowpass",label:"Low-pass",group:"filter",description:"Remove high frequencies, which darkens or muffles a track.",params:[Z("frequency","Cutoff",8e3,100,2e4),Ne(.707),xt],web:"biquad-lowpass"},{id:"compressor",label:"Compressor",group:"dynamics",description:"Pull loud parts down so the quiet ones can come up.",params:[{kind:"number",key:"threshold",label:"Threshold",unit:"dB",min:-60,max:0,step:.5,default:-24,hint:"Level above which the compressor starts working."},{kind:"number",key:"ratio",label:"Ratio",unit:":1",min:1,max:20,step:.1,default:4},{kind:"number",key:"attack",label:"Attack",unit:"ms",min:.01,max:2e3,step:.1,default:20,scale:"log"},{kind:"number",key:"release",label:"Release",unit:"ms",min:.01,max:9e3,step:1,default:250,scale:"log"},{kind:"number",key:"knee",label:"Knee",unit:"",min:1,max:8,step:.01,default:2.83,hint:"1 is a hard corner; higher eases into it."},{kind:"number",key:"makeup",label:"Makeup",unit:"dB",min:0,max:36,step:.1,default:0},{kind:"number",key:"mix",label:"Mix",unit:"",min:0,max:1,step:.01,default:1,hint:"Below 1 blends the dry signal back in."}],web:"worklet-compressor"},{id:"limiter",label:"Limiter",group:"dynamics",description:"Peak limiter that follows the signal's level. It has no lookahead, so a fast peak or an inter-sample peak can pass the ceiling; use the true-peak limiter for a delivery limit.",params:[{kind:"number",key:"limit",label:"Ceiling",unit:"dB",min:-24,max:0,step:.1,default:-1},{kind:"number",key:"attack",label:"Attack",unit:"ms",min:.1,max:80,step:.1,default:5},{kind:"number",key:"release",label:"Release",unit:"ms",min:1,max:8e3,step:1,default:50,scale:"log"},{kind:"number",key:"level_out",label:"Output",unit:"dB",min:-24,max:24,step:.1,default:0}],web:"worklet-limiter"},{id:"truepeak",label:"True-peak limiter",group:"dynamics",description:"Lookahead limiter that holds a 4x estimate of the inter-sample peak at a dBTP ceiling; full-band noise can land up to about 1.7 dB above it. Adds lookahead plus about 0.3 ms of latency.",params:[{kind:"number",key:"ceiling",label:"Ceiling",unit:"dBTP",min:-24,max:0,step:.1,default:-1,hint:"Target true peak, measured on a 4x oversampled signal. Dense full-band sound can end up to about 1.7 dB above it."},{kind:"number",key:"lookahead",label:"Lookahead",unit:"ms",min:.5,max:10,step:.1,default:3,hint:"How far ahead the gain starts falling. Longer is smoother and adds the same latency."},{kind:"number",key:"release",label:"Release",unit:"ms",min:10,max:2e3,step:1,default:80,scale:"log"}],web:"worklet-truepeak"},{id:"gate",label:"Noise Gate",group:"dynamics",description:"Silence the track when it drops below the threshold.",params:[{kind:"number",key:"threshold",label:"Threshold",unit:"dB",min:-80,max:0,step:.5,default:-35},{kind:"number",key:"range",label:"Range",unit:"dB",min:-80,max:0,step:.5,default:-24,hint:"How far down the gate pulls when closed."},{kind:"number",key:"ratio",label:"Ratio",unit:":1",min:1,max:20,step:.1,default:10},{kind:"number",key:"attack",label:"Attack",unit:"ms",min:.01,max:9e3,step:.1,default:1,scale:"log"},{kind:"number",key:"release",label:"Release",unit:"ms",min:.01,max:9e3,step:1,default:100,scale:"log"},{kind:"number",key:"knee",label:"Knee",unit:"",min:1,max:8,step:.01,default:2.83}],web:"worklet-gate"},{id:"saturate",label:"Saturation",group:"nonlinear",description:"Soft-clip the waveform for warmth or outright distortion.",params:[{kind:"enum",key:"type",label:"Curve",options:[{value:"tanh",label:"Tanh"},{value:"atan",label:"Arctan"},{value:"cubic",label:"Cubic"},{value:"exp",label:"Exponential"},{value:"alg",label:"Algebraic"},{value:"quintic",label:"Quintic"},{value:"sin",label:"Sine"},{value:"erf",label:"Error function"},{value:"hard",label:"Hard clip"}],default:"tanh"},{kind:"number",key:"threshold",label:"Threshold",unit:"dB",min:-40,max:0,step:.1,default:-6},{kind:"number",key:"output",automatable:!0,label:"Output",unit:"dB",min:-24,max:24,step:.1,default:0},{kind:"number",key:"oversample",label:"Oversample",unit:"x",min:1,max:8,step:1,default:4,hint:"Higher costs more but keeps aliasing down."}],web:"waveshaper"},{id:"bitcrush",label:"Bitcrush",group:"nonlinear",description:"Drop bit depth and sample rate for a lo-fi, digital sound.",params:[{kind:"number",key:"bits",label:"Bit depth",unit:"bit",min:1,max:32,step:.1,default:8},{kind:"number",key:"samples",label:"Sample hold",unit:"x",min:1,max:250,step:1,default:1,hint:"Repeats each sample N times, a crude downsample."},{kind:"number",key:"mix",label:"Mix",unit:"",min:0,max:1,step:.01,default:1}],web:"worklet-bitcrush"},{id:"pitchshift",label:"Pitch shift",group:"time",description:"Shifts pitch up or down without changing playback speed. Adds ~50 ms of latency.",params:[{kind:"number",key:"semitones",label:"Semitones",unit:"st",min:-12,max:12,step:1,default:0},{kind:"number",key:"mix",label:"Mix",unit:"",min:0,max:1,step:.01,default:1}],web:"worklet-pitchshift"},{id:"delay",label:"Delay",group:"time",description:"Repeating echoes behind the dry signal.",params:[{kind:"number",key:"time",automatable:!0,label:"Time",unit:"ms",min:1,max:5e3,step:1,default:250,scale:"log"},{kind:"number",key:"feedback",automatable:!0,label:"Feedback",unit:"",min:.01,max:.95,step:.01,default:.35},{kind:"number",key:"mix",automatable:!0,label:"Mix",unit:"",min:0,max:1,step:.01,default:.4}],web:"delay-feedback"},{id:"chorus",label:"Chorus",group:"time",description:"Detuned copies of the signal for width and thickness.",params:[{kind:"number",key:"delay",automatable:!0,label:"Delay",unit:"ms",min:1,max:100,step:.1,default:7},{kind:"number",key:"depth",automatable:!0,label:"Depth",unit:"ms",min:0,max:10,step:.01,default:2},{kind:"number",key:"speed",automatable:!0,label:"Rate",unit:"Hz",min:.01,max:10,step:.01,default:1},{kind:"number",key:"mix",automatable:!0,label:"Mix",unit:"",min:0,max:1,step:.01,default:.5}],web:"chorus-lfo"},{id:"phaser",label:"Phaser",group:"time",description:"Sweeping notches moving through the spectrum.",params:[{kind:"number",key:"in_gain",automatable:!0,label:"Input",unit:"",min:0,max:1,step:.01,default:.4},{kind:"number",key:"out_gain",automatable:!0,label:"Output",unit:"",min:0,max:2,step:.01,default:.74},{kind:"number",key:"delay",label:"Delay",unit:"ms",min:.1,max:5,step:.1,default:3},{kind:"number",key:"decay",label:"Decay",unit:"",min:0,max:.99,step:.01,default:.4},{kind:"number",key:"speed",automatable:!0,label:"Rate",unit:"Hz",min:.1,max:2,step:.01,default:.5},{kind:"enum",key:"type",label:"Waveform",options:[{value:"0",label:"Triangular"},{value:"1",label:"Sinusoidal"}],default:"0"}],web:"allpass-phaser"},{id:"reverb",label:"Reverb",group:"time",description:"Room tail. Both ends convolve the same generated impulse, so preview matches render.",params:[{kind:"number",key:"size",label:"Room size",unit:"",min:.05,max:1,step:.01,default:.7},{kind:"number",key:"damping",label:"Damping",unit:"",min:0,max:1,step:.01,default:.5,hint:"Higher rolls the top off the tail faster."},{kind:"number",key:"wet",automatable:!0,label:"Wet",unit:"",min:0,max:1,step:.01,default:.35},{kind:"number",key:"dry",automatable:!0,label:"Dry",unit:"",min:0,max:1,step:.01,default:.7}],web:"convolver"}],Oe=new Map(Rt.map(e=>[e.id,e]));function ee(e){return Oe.get(e)}var Hi=Rt.map(e=>e.id);function te(e,t){let n=Oe.get(e);if(!n)return{};let r={};for(let o of n.params){let i=t?.[o.key];if(o.kind==="enum"){let u=o.options.some(s=>s.value===i);r[o.key]=u?i:o.default;continue}let a=typeof i=="number"?i:typeof i=="string"&&i.trim()!==""?Number(i):Number.NaN;r[o.key]=Number.isFinite(a)?Math.min(o.max,Math.max(o.min,a)):o.default}return r}var I=class extends Error{constructor(t){super(t),this.name="AudioFxChainError"}};function Ct(e){let t;try{t=JSON.parse(e)}catch(o){throw new I(`Chain file is not valid JSON: ${o.message}`)}if(typeof t!="object"||t===null)throw new I("Chain file must be a JSON object.");let n=t;if(n.version!==Tt)throw new I(`Unsupported chain version: ${String(n.version)}`);if(!Array.isArray(n.nodes))throw new I("Chain file is missing a `nodes` array.");let r=n.nodes.map(or);return{version:Tt,nodes:r}}function ne(e){return e.nodes.filter(t=>t.enabled!==!1)}function or(e,t){if(typeof e!="object"||e===null)throw new I(`Node ${t} is not an object.`);let n=e;if(typeof n.type!="string"||!Oe.has(n.type))throw new I(`Node ${t} has unknown effect type: ${String(n.type)}`);return ar({type:n.type,id:be(n.id),fromCarve:wt(n.fromCarve),fromPreset:be(n.fromPreset),label:be(n.label),fromEq:be(n.fromEq),fromLeveller:wt(n.fromLeveller),presetAmount:ir(n.presetAmount),enabled:n.enabled!==!1,params:te(n.type,n.params??void 0)})}function be(e){return typeof e=="string"&&e?e:void 0}function wt(e){return e===!0?!0:void 0}function ir(e){if(!(typeof e!="number"||!Number.isFinite(e)))return Math.min(1,Math.max(0,e))}function ar(e){for(let t of Object.keys(e))e[t]===void 0&&delete e[t];return e}function sr(e){return 10**(e/20)}var G=sr(12);function T(e){return Number.isFinite(e)?Math.max(0,Math.min(G,e)):1}function De(e,t){return T(e*t)}var N="data-automation",Bi=N.slice(5),Ee=1,ur=512,L=class extends Error{constructor(t){super(t),this.name="AudioAutomationError"}},W="volume",Ae="rate";function oe(e){if(e===W)return{kind:"volume"};if(e===Ae)return{kind:"rate"};let t=e.split(".");if(t.length===3&&t[0]==="fx"&&t[1]===lr){let o=t[2];return o?{kind:"preset",presetId:o}:null}if(t.length!==3||t[0]!=="fx")return null;let[,n,r]=t;return!n||!r?null:{kind:"fx",nodeId:n,param:r}}var lr="preset";var cr={min:0,max:1,step:.01,unit:"",label:"Amount",scale:"linear",default:1},_e={min:0,max:G,step:.01,unit:"",label:"Volume",scale:"linear",default:1};function dr(e){return Math.min(4096,Math.max(2,Math.ceil(e*30)))}function Fe(e){return!!e.curve||e.viaX!==void 0&&e.viaY!==void 0}function ye(e,t,n=!1){let r=T(t),o=De(r,e);return n&&r>0?o/r:o}function kt(e,t,n=!1){let r=[],o=e.points,i=T(t);for(let a=0;a<o.length;a+=1){let u=o[a],s=o[a+1];if(!(s!==void 0&&(i*u.v-G)*(i*s.v-G)<0)){r.push({...u,v:ye(u.v,t,n)});continue}if(r.push({t:u.t,v:ye(u.v,t,n)}),Fe(u)){let d=dr(s.t-u.t);for(let c=1;c<d;c+=1){let m=u.t+(s.t-u.t)*c/d;r.push({t:m,v:ye(P(e,m),t,n)})}}else{let d=u.t+(G/i-u.v)/(s.v-u.v)*(s.t-u.t);r.push({t:d,v:ye(G/i,i,n)})}}return r}var Pt={min:pe,max:he,step:.05,unit:"x",label:"Speed",scale:"log",default:1};function Ge(e,t){let n=oe(e);if(!n)return null;if(n.kind==="volume")return _e;if(n.kind==="rate")return Pt;if(n.kind==="preset")return t?.nodes.some(u=>u.fromPreset===n.presetId)?{...cr,label:`${n.presetId} \xB7 Amount`}:null;let r=t?.nodes.find(a=>a.id===n.nodeId);if(!r)return null;let o=ee(r.type),i=o?.params.find(a=>a.key===n.param);return!i||i.kind!=="number"?null:{min:i.min,max:i.max,step:i.step,unit:i.unit,label:`${o?.label??r.type} \xB7 ${i.label}`,scale:i.scale==="log"&&i.min>0?"log":"linear",default:i.default}}function re(e){if(typeof e=="number")return Number.isFinite(e)?e:null;if(typeof e=="string"&&e.trim()!==""){let t=Number(e);return Number.isFinite(t)?t:null}return null}function mr(e){let t=re(e);return t===null||t===0?0:Math.min(1,Math.max(-1,t))}function Lt(e,t){let n=re(e),r=re(t);if(n===null||r===null)return null;let o=u=>Math.min(.999,Math.max(.001,u)),i=o(n),a=o(r);return Math.abs(i-a)<1e-6?null:{x:i,y:a}}function fr(e){let t=mr(e?.curve),n=Lt(e?.viaX,e?.viaY);return{...t?{curve:t}:{},...n?{viaX:n.x,viaY:n.y}:{}}}function pr(e,t){let n=re(e?.t),r=re(e?.v);if(n===null||r===null)return null;let o=t?Math.min(t.max,Math.max(t.min,r)):r;return{t:Math.max(0,n),v:o,...fr(e)}}function Ht(e,t){let n=e.map(o=>pr(o,t)).filter(o=>o!==null).sort((o,i)=>o.t-i.t),r=[];for(let o of n)r.length>0&&r[r.length-1].t===o.t?r[r.length-1]=o:r.push(o);return r.slice(0,ur)}function hr(e){let t=[];for(let n of e.lanes){if(!oe(n.target))continue;let r=n.target===W?_e:n.target===Ae?Pt:null,o=Ht(n.points??[],r);o.length>0&&t.push({target:n.target,points:o})}return{version:Ee,lanes:t}}function It(e,t){let n=[];for(let r of e.lanes){let o=Ge(r.target,t);if(!o)continue;let i=Ht(r.points,o);i.length>0&&n.push({target:r.target,points:i})}return{version:Ee,lanes:n}}function ve(e){let t;try{t=JSON.parse(e)}catch(o){throw new L(`Automation is not valid JSON: ${o.message}`)}if(typeof t!="object"||t===null)throw new L("Automation must be a JSON object.");let n=t;if(n.version!==Ee)throw new L(`Unsupported automation version: ${String(n.version)}`);if(!Array.isArray(n.lanes))throw new L("Automation is missing a `lanes` array.");let r=n.lanes.map((o,i)=>{if(typeof o!="object"||o===null)throw new L(`Lane ${i} is not an object.`);let a=o;if(typeof a.target!="string"||!oe(a.target))throw new L(`Lane ${i} has an unreadable target: ${String(a.target)}`);if(!Array.isArray(a.points))throw new L(`Lane ${i} is missing a \`points\` array.`);return{target:a.target,points:a.points}});return hr({version:Ee,lanes:r})}function gr(e,t){return t?Math.pow(e,Math.pow(2,2*t)):e}function br(e,t){let n=e-.5,r=t-.5,o=.999,i=1e6,a=n>0?n/(o-e):n<0?-n/(e-(1-o)):0,u=r>0?r/(o-t):r<0?-r/(t-(1-o)):0,s=Math.min(i,Math.max(1,a,u));return{cx:e+n/s,cy:t+r/s,w:s}}function yr(e,t,n){let{cx:r,cy:o,w:i}=br(t,n),a=2-2*i,u=e*a-1+2*i*r,s=-e*a-2*i*r,l=Er(u,s,e),d=1-l,c=d*d+2*i*l*d+l*l;return c>0?(2*i*o*l*d+l*l)/c:e}function Er(e,t,n){if(Math.abs(e)<1e-12)return Math.abs(t)<1e-12?n:-n/t;let r=Math.sqrt(Math.max(0,t*t-4*e*n)),o=(-t+r)/(2*e),i=(-t-r)/(2*e),a=u=>u>=-1e-9&&u<=1+1e-9;return a(o)?Math.min(1,Math.max(0,o)):a(i)?Math.min(1,Math.max(0,i)):n}function Ar(e,t){let n=Lt(t.viaX,t.viaY);return n?yr(Math.min(1,Math.max(0,e)),n.x,n.y):gr(e,t.curve)}function _r(e,t,n,r){return r==="log"&&e>0&&t>0?Math.exp(Math.log(e)+(Math.log(t)-Math.log(e))*n):e+(t-e)*n}function P(e,t,n="linear"){let r=e.points;if(r.length===0)return 0;let o=r[0];if(t<=o.t)return o.v;let i=r[r.length-1];if(t>=i.t)return i.v;let a=0,u=r.length-1;for(;u-a>1;){let c=a+u>>1;r[c].t<=t?a=c:u=c}let s=r[a],l=r[u],d=l.t-s.t;return d<=0?l.v:_r(s.v,l.v,Ar((t-s.t)/d,s),n)}function Nt(e){return e.points.length<=1||e.points.every(t=>t.v===e.points[0].v)}function Ot(e,t,n,r,o="linear"){let i=Math.max(2,Math.floor(r)),a=new Float32Array(i),u=n-t;for(let s=0;s<i;s+=1)a[s]=P(e,t+u*s/(i-1),o);return a}var vr=100,Sr=8,Mr=4096,Ve=e=>e;function Tr(e,t,n){return!Fe(e)&&t==="linear"&&!n}function xr(e){let t=Math.ceil(e*vr);return Math.min(Mr,Math.max(Sr,t))}function wr(e,t,n,r,o){let{scheduledAt:i,elapsed:a,rate:u}=r,s=o??Ve,l=C=>i+(C-a)/u,d=e.points[t],c=e.points[t+1],m=l(c.t),f=Math.max(i,l(d.t));if(m<=f)return[];let h=Math.max(d.t,a),p=Tr(d,n,o)?[P(e,h,n),c.v]:Ot(e,h,c.t,xr(m-f),n),A=p.length-1;return Array.from(p,(C,S)=>({kind:S===0?"set":"ramp",time:S===A?m:f+(m-f)*S/A,value:s(C)}))}function Rr(e,t,n,r){let o=[];for(let a=0;a+1<e.points.length;a+=1)o.push(...wr(e,a,t,n,r));let i=o[0];return(!i||i.time>n.scheduledAt)&&o.unshift({kind:"set",time:n.scheduledAt,value:(r??Ve)(P(e,n.elapsed,t))}),o}function Cr(e,t){for(let n of t)n.kind==="set"?e.setValueAtTime(n.value,n.time):e.linearRampToValueAtTime(n.value,n.time)}function V(e){for(let t of e)t.param.cancelScheduledValues(0)}function $(e){for(let t of e){let n=t.param.value;V([t]),t.param.value=n}}function Be(e,t,n,r){if(t.points.length!==0)for(let o of e){if(V([o]),Nt(t)){let i=(o.map??Ve)(t.points[0].v);o.param.setValueAtTime(i,r.scheduledAt);continue}Cr(o.param,Rr(t,n,r,o.map))}}function Dt(e,t,n,r,o){let i=new Map(n.filter(u=>u.id).map(u=>[u.id,u.handle])),a=[];for(let u of e.lanes){let s=oe(u.target);if(!s)continue;let l=s.kind==="preset"?o?.[s.presetId]:s.kind==="fx"?i.get(s.nodeId)?.automation?.[s.param]:void 0;if(!l||l.length===0)continue;let d=Ge(u.target,t);d&&(Be(l,u,d.scale,r),a.push(...l))}return a}function Ft(e){return e.lanes.find(t=>t.target===W)??null}var Gt=`
const TP_OS = 4;
const TP_HALF = 64;
const TP_BRANCH = 33;
const TP_DELAY = 16;

function besselI0(x) {
  let sum = 1, term = 1;
  for (let k = 1; k < 40; k++) {
    term *= (x / (2 * k)) * (x / (2 * k));
    sum += term;
  }
  return sum;
}

/** Kaiser-windowed sinc, one array per polyphase branch, newest tap first. */
function tpBranches() {
  const beta = 6;
  const norm = besselI0(beta);
  const branches = [];
  for (let p = 0; p < TP_OS; p++) {
    const taps = new Float64Array(TP_BRANCH);
    let sum = 0;
    for (let j = 0; j < TP_BRANCH; j++) {
      const k = p + TP_OS * j;
      if (k > 2 * TP_HALF) continue;
      const t = (k - TP_HALF) / TP_OS;
      const sinc = t === 0 ? 1 : Math.sin(Math.PI * t) / (Math.PI * t);
      const r = (k - TP_HALF) / TP_HALF;
      taps[j] = sinc * (besselI0(beta * Math.sqrt(Math.max(0, 1 - r * r))) / norm);
      sum += taps[j];
    }
    // Unity gain at DC on every branch, so a steady level reads as itself.
    for (let j = 0; j < TP_BRANCH; j++) taps[j] /= sum;
    branches.push(taps);
  }
  return branches;
}

class HfTruePeak extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.look = Math.max(1, Math.round((this.p.lookahead ?? 3) * sampleRate / 1000));
    this.delayLen = this.look + TP_DELAY;
    this.branches = tpBranches();
    this.setLevels();
    this.clear();
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      if (e.data && e.data.__hfReset) { this.clear(); return; }
      this.p = { ...this.p, ...e.data };
      this.setLevels();
    };
  }
  /** Back to the state of a fresh processor: no audio in the delay line, no gain reduction. */
  clear() {
    this.ch = [];
    this.rel = 1;
    this.dqIdx = new Int32Array(this.look + 2);
    this.dqVal = new Float64Array(this.look + 2);
    this.dqHead = 0;
    this.dqTail = 0;
    this.t = 0;
    this.avgRing = new Float64Array(this.look + 1).fill(1);
    this.avgPos = 0;
    this.avgSum = this.look + 1;
  }
  setLevels() {
    this.ceiling = Math.pow(10, (this.p.ceiling ?? -1) / 20);
    this.relCoef = 1 - Math.exp(-1 / (sampleRate * Math.max(1e-4, (this.p.release ?? 80) / 1000)));
  }
  channel(c) {
    if (!this.ch[c]) {
      this.ch[c] = {
        delay: new Float32Array(this.delayLen),
        w: 0,
        hist: new Float32Array(TP_BRANCH * 2),
        pos: 0,
      };
    }
    return this.ch[c];
  }
  /** Largest interpolated magnitude across channels for the newest sample. */
  peak(chans, inputs, n) {
    let peak = 0;
    for (let c = 0; c < chans; c++) {
      const s = this.channel(c);
      const x = inputs[c][n];
      s.pos = (s.pos + 1) % TP_BRANCH;
      s.hist[s.pos] = x;
      s.hist[s.pos + TP_BRANCH] = x;
      const base = s.pos + TP_BRANCH;
      for (let p = 0; p < TP_OS; p++) {
        const taps = this.branches[p];
        let acc = 0;
        for (let j = 0; j < TP_BRANCH; j++) acc += taps[j] * s.hist[base - j];
        const a = acc < 0 ? -acc : acc;
        if (a > peak) peak = a;
      }
    }
    return peak;
  }
  /** Windowed minimum of the required gain over the last look + 1 values. */
  windowMin(v) {
    const cap = this.dqIdx.length;
    while (this.dqTail !== this.dqHead && this.dqVal[(this.dqTail + cap - 1) % cap] >= v) {
      this.dqTail = (this.dqTail + cap - 1) % cap;
    }
    this.dqIdx[this.dqTail] = this.t;
    this.dqVal[this.dqTail] = v;
    this.dqTail = (this.dqTail + 1) % cap;
    while (this.dqIdx[this.dqHead] <= this.t - (this.look + 1)) {
      this.dqHead = (this.dqHead + 1) % cap;
    }
    this.t++;
    return this.dqVal[this.dqHead];
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const chans = i.length;
    const frames = i[0].length;
    for (let n = 0; n < frames; n++) {
      const peak = this.peak(chans, i, n);
      const need = peak > this.ceiling ? this.ceiling / peak : 1;
      const m = this.windowMin(need);
      this.avgSum += m - this.avgRing[this.avgPos];
      this.avgRing[this.avgPos] = m;
      this.avgPos = (this.avgPos + 1) % this.avgRing.length;
      const target = Math.min(1, this.avgSum / this.avgRing.length);
      const released = this.rel + (1 - this.rel) * this.relCoef;
      this.rel = released < target ? released : target;
      if (target >= 1 && this.rel > 0.9999999) this.rel = 1;
      for (let c = 0; c < chans; c++) {
        const s = this.channel(c);
        o[c][n] = s.delay[s.w] * this.rel;
        s.delay[s.w] = i[c][n];
        s.w = (s.w + 1) % this.delayLen;
      }
    }
    return true;
  }
}
registerProcessor("hf-truepeak", HfTruePeak);
`;var kr=`
const dbToLin = (db) => Math.pow(10, db / 20);

/**
 * One-pole envelope followers, one per channel.
 *
 * Per channel matters: the followers advance once per sample, so a single shared
 * follower stepped once per channel per sample. On stereo that ran a 20 ms attack
 * as 10 ms, and gave the right channel a gain computed from an envelope that had
 * already traversed the left, so the two channels ducked by different amounts
 * from the same input and the image pumped.
 */
class EnvBank {
  constructor(attackMs, releaseMs) { this.set(attackMs, releaseMs); this.values = []; }
  set(attackMs, releaseMs) {
    this.a = Math.exp(-1 / (sampleRate * Math.max(1e-5, attackMs / 1000)));
    this.r = Math.exp(-1 / (sampleRate * Math.max(1e-5, releaseMs / 1000)));
  }
  push(ch, x) {
    const prev = this.values[ch] ?? 0;
    const m = Math.abs(x);
    const c = m > prev ? this.a : this.r;
    const next = m + c * (prev - m);
    this.values[ch] = next;
    return next;
  }
}

/** Soft-knee gain computer in dB, matching acompressor's shape. */
function kneeGain(envDb, thresholdDb, ratio, kneeDb) {
  const over = envDb - thresholdDb;
  if (kneeDb > 0 && over > -kneeDb && over < kneeDb) {
    const t = (over + kneeDb) / (2 * kneeDb);
    return -((1 - 1 / ratio) * kneeDb * t * t);
  }
  return over > 0 ? -(over * (1 - 1 / ratio)) : 0;
}

// log10/exp per sample is the single most expensive thing a dynamics processor
// can do on the audio thread, and every sample below the knee needs neither:
// its gain is exactly unity. Comparing envelopes in the linear domain lets the
// quiet majority of samples skip the transcendentals entirely.
const LN10_OVER_20 = Math.LN10 / 20;
const dbToLinFast = (db) => Math.exp(db * LN10_OVER_20);

class HfCompressor extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.env = new EnvBank(this.p.attack ?? 20, this.p.release ?? 250);
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      this.p = { ...this.p, ...e.data };
      this.env.set(this.p.attack ?? 20, this.p.release ?? 250);
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const p = this.p;
    const makeup = dbToLin(p.makeup ?? 0);
    const mix = p.mix ?? 1;
    // Knee is expressed as a ratio in FFmpeg; convert to dB width.
    const kneeDb = 20 * Math.log10(Math.max(1.0001, p.knee ?? 2.83));
    const thresholdDb = p.threshold ?? -24;
    const ratio = p.ratio ?? 4;
    // Below this the gain computer returns unity, so the sample needs no
    // logarithm at all.
    const kneeStartLin = dbToLin(thresholdDb - kneeDb);
    const dry = 1 - mix;
    for (let ch = 0; ch < i.length; ch++) {
      const inp = i[ch], out = o[ch];
      for (let n = 0; n < inp.length; n++) {
        const x = inp[n];
        // Per-channel follower, and the sub-knee shortcut: below the knee the
        // gain is exactly unity, so the sample needs no logarithm at all.
        const env = this.env.push(ch, x);
        if (env <= kneeStartLin) {
          out[n] = x * makeup * mix + x * dry;
          continue;
        }
        const envDb = 20 * Math.log10(env);
        const g = dbToLinFast(kneeGain(envDb, thresholdDb, ratio, kneeDb));
        out[n] = x * g * makeup * mix + x * dry;
      }
    }
    return true;
  }
}
registerProcessor("hf-compressor", HfCompressor);

class HfLimiter extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.env = new EnvBank(this.p.attack ?? 5, this.p.release ?? 50);
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      this.p = { ...this.p, ...e.data };
      this.env.set(this.p.attack ?? 5, this.p.release ?? 50);
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const ceiling = dbToLin(this.p.limit ?? -1);
    const outGain = dbToLin(this.p.level_out ?? 0);
    for (let ch = 0; ch < i.length; ch++) {
      const inp = i[ch], out = o[ch];
      for (let n = 0; n < inp.length; n++) {
        const x = inp[n];
        const env = this.env.push(ch, x);
        // Only ever attenuate: a limiter that can raise level is a compressor.
        const g = env > ceiling ? ceiling / env : 1;
        out[n] = x * g * outGain;
      }
    }
    return true;
  }
}
registerProcessor("hf-limiter", HfLimiter);

class HfGate extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.env = new EnvBank(this.p.attack ?? 1, this.p.release ?? 100);
    this.gains = [];
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      this.p = { ...this.p, ...e.data };
      this.env.set(this.p.attack ?? 1, this.p.release ?? 100);
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const p = this.p;
    const threshold = dbToLin(p.threshold ?? -35);
    const floor = dbToLin(p.range ?? -24);
    const ratio = p.ratio ?? 10;
    // Knee is declared in the registry as a ratio, like the compressor's; a
    // hard threshold ignored it and chattered on material sitting right at the
    // gate point.
    const kneeDb = 20 * Math.log10(Math.max(1.0001, p.knee ?? 2.83));
    const kneeLin = dbToLin((p.threshold ?? -35) + kneeDb);
    for (let ch = 0; ch < i.length; ch++) {
      const inp = i[ch], out = o[ch];
      for (let n = 0; n < inp.length; n++) {
        const x = inp[n];
        const env = this.env.push(ch, x);
        let target = 1;
        // Above the threshold the gate is fully open; skip the pow entirely.
        if (env < threshold) {
          const under = env > 1e-9 ? threshold / env : 1e9;
          target = Math.max(floor, 1 / Math.pow(under, ratio - 1));
          if (!isFinite(target)) target = floor;
        }
        // Smooth toward the target so the gate does not click on every sample.
        const held = this.gains[ch] ?? 1;
        const c = target < held ? this.env.r : this.env.a;
        const smoothed = target + c * (held - target);
        this.gains[ch] = smoothed;
        out[n] = x * smoothed;
      }
    }
    return true;
  }
}
registerProcessor("hf-gate", HfGate);

class HfBitcrush extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.holds = [];
    this.held = [];
    this.start = Math.round((this.p.__hfElapsed ?? 0) * sampleRate);
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      this.p = { ...this.p, ...e.data };
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const p = this.p;
    const levels = Math.pow(2, (p.bits ?? 8) - 1);
    const step = Math.max(1, Math.round(p.samples ?? 1));
    const mix = p.mix ?? 1;
    for (let ch = 0; ch < i.length; ch++) {
      const inp = i[ch], out = o[ch];
      // Primed from the input: a counter seeded mid-hold would otherwise play 0 until it wraps.
      if (this.held[ch] === undefined) this.held[ch] = Math.round(inp[0] * levels) / levels;
      // The hold counter runs from the file's first sample, so a node built part-way in starts where it would be.
      if (this.holds[ch] === undefined) this.holds[ch] = this.start % step;
      for (let n = 0; n < inp.length; n++) {
        // Per channel: advancing one shared counter only on the last channel
        // left every earlier channel either unheld or frozen for a whole
        // 128-sample quantum, clicking once a block.
        if (this.holds[ch] === 0) this.held[ch] = Math.round(inp[n] * levels) / levels;
        out[n] = this.held[ch] * mix + inp[n] * (1 - mix);
        this.holds[ch] = (this.holds[ch] + 1) % step;
      }
    }
    return true;
  }
}
registerProcessor("hf-bitcrush", HfBitcrush);

/** Linear-interpolated read, \`delaySamples\` behind the write head. */
function readTap(ring, write, delaySamples) {
  const len = ring.length;
  const pos = (write - 1 - delaySamples + len) % len;
  const i0 = Math.floor(pos);
  const frac = pos - i0;
  const i1 = (i0 + 1) % len;
  return ring[i0] * (1 - frac) + ring[i1] * frac;
}

/** Equal-power-ish crossfade, zero at a tap's reset point, which hides the splice. */
function xfade(phase) {
  return Math.sin(Math.PI * phase);
}

/**
 * Dual-tap granular delay line: two read taps 180\xB0 apart in a 100 ms grain,
 * each sweeping at a speed relative to the write head that shifts pitch
 * without changing duration. One tap is always fading in as the other fades
 * out, which hides the splice each tap makes when it wraps.
 *
 * write/phase are block-level state, advanced once per SAMPLE across all
 * channels together (not once per channel). Advancing them inside the
 * per-channel loop would move the tap 2x/4x too fast on a stereo/quad input.
 */
class HfPitchshift extends AudioWorkletProcessor {
  constructor(o) {
    super();
    this.p = o.processorOptions || {};
    this.grain = Math.round(sampleRate * 0.1);
    this.buf = [];
    this.write = 0;
    // The taps sweep at a constant rate from the start of the file, so a node built
    // part-way in joins the sweep where it would already be.
    const ratio0 = Math.pow(2, Math.max(-12, Math.min(12, this.p.semitones ?? 0)) / 12);
    const turns = (this.p.__hfElapsed ?? 0) * sampleRate * ((1 - ratio0) / this.grain);
    this.phase = turns - Math.floor(turns);
    // Samples written so far, capped at one grain. The taps read up to a grain
    // behind the write head, so until this fills they would read the ring's
    // zeros, so the head of every clip came out attenuated or silent.
    this.filled = 0;
    // How much of the wet (pitch-shifted) path is currently in the output, and
    // where it is heading. Crossing between dry and wet is a ~50 ms jump in the
    // signal, so it is RAMPED rather than switched: a hard swap either way is a
    // click. Ramping in both directions is also what lets a node return to true
    // bypass at semitones 0. A one-way latch left preview stuck with the delay
    // that the render, building a fresh node from the attribute, does not have.
    this.wet = 0;
    this.wetTarget = 0;
    // ~15 ms one-pole, short enough to feel immediate on a slider drag and long
    // enough that the splice is inaudible.
    this.wetCoef = Math.exp(-1 / (sampleRate * 0.015));
    this.port.onmessage = (e) => {
      if (e.data && e.data.__hfDispose) { this.dead = true; return; }
      this.p = { ...this.p, ...e.data };
    };
  }
  process(inputs, outputs) {
    if (this.dead) return false;
    const i = inputs[0], o = outputs[0];
    if (!i || !i.length) return true;
    const p = this.p;
    const semitones = Math.max(-12, Math.min(12, p.semitones ?? 0));
    const mix = Math.max(0, Math.min(1, p.mix ?? 1));
    const grain = this.grain;
    const ringLen = grain * 2;
    const n = i[0] ? i[0].length : 0;
    for (let ch = 0; ch < i.length; ch++) {
      if (!this.buf[ch]) this.buf[ch] = new Float32Array(ringLen);
    }

    // Nothing to shift, or mixed fully out. The grain delay is ~grain/2
    // whatever the ratio, so at semitones=0 this degenerated into a pure 50 ms
    // delay of the signal, while the copy for that exact setting reads
    // "Unchanged pitch".
    this.wetTarget = semitones === 0 ? 0 : mix;

    // Fully dry AND settled: take the cheap transparent path. The ring keeps
    // filling, so a later shift does not start cold.
    if (this.wetTarget === 0 && this.wet < 1e-4) {
      this.wet = 0;
      let w = this.write;
      for (let s = 0; s < n; s++) {
        for (let ch = 0; ch < i.length; ch++) {
          const x = i[ch][s];
          this.buf[ch][w] = x;
          o[ch][s] = x;
        }
        w = (w + 1) % ringLen;
      }
      this.write = w;
      this.filled = Math.min(grain, this.filled + n);
      return true;
    }

    const ratio = Math.pow(2, semitones / 12);
    const inc = (1 - ratio) / grain;
    let write = this.write, phase = this.phase, filled = this.filled, wetNow = this.wet;
    const target = this.wetTarget, coef = this.wetCoef;
    for (let s = 0; s < n; s++) {
      phase += inc;
      phase -= Math.floor(phase);
      const phaseB = (phase + 0.5) % 1;
      const gA = xfade(phase), gB = xfade(phaseB);
      // Ramp the wet path in as the ring fills rather than reading zeros:
      // 100 ms of unshifted audio at the head of a clip beats 50 ms of silence.
      const warm = filled >= grain ? 1 : filled / grain;
      wetNow = target + coef * (wetNow - target);
      const wetMix = wetNow * warm;
      for (let ch = 0; ch < i.length; ch++) {
        const ring = this.buf[ch];
        const inp = i[ch], out = o[ch];
        const x = inp[s];
        ring[write] = x;
        const wet =
          readTap(ring, write, phase * grain) * gA + readTap(ring, write, phaseB * grain) * gB;
        out[s] = x * (1 - wetMix) + wet * wetMix;
      }
      write = (write + 1) % ringLen;
      if (filled < grain) filled++;
    }
    this.write = write;
    this.phase = phase;
    this.filled = filled;
    this.wet = wetNow;
    return true;
  }
}
registerProcessor("hf-pitchshift", HfPitchshift);
`+Gt,Ue=new WeakMap;function We(e){return Vt.has(e)}var Vt=new WeakSet;function $e(e){let t=Ue.get(e);return t||(t=(async()=>{if(!e.audioWorklet)throw new Error("AudioWorklet is unavailable: the page needs a secure context (https, localhost or file://)");let n=`data:text/javascript;base64,${btoa(String.fromCharCode(...new TextEncoder().encode(kr)))}`;await e.audioWorklet.addModule(n),Vt.add(e)})().catch(n=>{throw Ue.delete(e),n}),Ue.set(e,t)),t}function Pr(e,t,n){let r=.6+Math.max(0,Math.min(1,t))*2.6,o=Math.max(1,Math.floor(e*r)),i=new Float32Array(o),a=Math.round(t*1e3)*2654435761+Math.round(n*1e3)*40503>>>0,u=()=>(a=a*1664525+1013904223>>>0,a/4294967295*2-1),s=Math.max(.001,1-Math.max(0,Math.min(1,n))),l=0,d=0;for(let m=0;m<o;m++){l+=s*(u()-l);let f=l*Math.pow(1-m/o,2.5);i[m]=f,d+=f*f}let c=Math.sqrt(d);if(c>0)for(let m=0;m<o;m++)i[m]=(i[m]??0)/c;return i}var b=e=>typeof e=="number"?e:Number(e??0),Ke=e=>e/1e3;function $t(e,t,n,r){let o=Math.max(1,Math.round(e.sampleRate)),i=e.createBuffer(1,o,e.sampleRate),a=i.getChannelData(0);for(let l=0;l<o;l++){let d=l/o;a[l]=t==="sine"?Math.sin(2*Math.PI*d):4*Math.abs((d+.75)%1-.5)-1}let u=e.createBufferSource();u.buffer=i,u.loop=!0,u.playbackRate.value=n;let s=(r*n%1+1)%1*(o/e.sampleRate);return u.start(typeof e.currentTime=="number"?e.currentTime:0,s),u}function Kt(e){try{e.stop()}catch{}e.disconnect()}function qe(e,t){return[{param:e},{param:t,map:n=>1-n}]}function qt(e,t,n){e.gain.value=n,t.gain.value=1-n}function ze(e,t,n){return{input:e,output:e,update:t,automation:n,dispose:()=>e.disconnect()}}var Lr=new Set(["peaking","highpass","lowpass"]),Bt=e=>Math.pow(10,e/20),Hr=(e,t)=>{let n=e.createGain(),r=o=>{n.gain.value=Bt(b(o.gain))};return r(t),ze(n,r,{gain:[{param:n.gain,map:Bt}]})};function ie(e,t){return(n,r)=>{let o=n.createBiquadFilter();o.type=e;let i=a=>{o.frequency.value=b(a.frequency),a.q!==void 0&&(o.Q.value=b(a.q)),t&&(o.gain.value=b(a.gain))};return i(r),ze(o,i,{frequency:[{param:o.frequency}],...Lr.has(e)?{q:[{param:o.Q}]}:{},...t?{gain:[{param:o.gain}]}:{}})}}function Ir(e){return(t,n)=>{let r=Math.tan(Math.PI*b(n.frequency)/t.sampleRate),o=e==="highpass"?t.createIIRFilter([1/(1+r),-1/(1+r)],[1,(r-1)/(r+1)]):t.createIIRFilter([r/(1+r),r/(1+r)],[1,(r-1)/(r+1)]);return ze(o,()=>{})}}function K(e,t=!1){return(n,r,o)=>{let i=new AudioWorkletNode(n,e,{processorOptions:{...r,__hfElapsed:o}});return{input:i,output:i,update:a=>i.port.postMessage({...a}),...t?{reset:()=>i.port.postMessage({__hfReset:!0})}:{},dispose:()=>{i.port.postMessage({__hfDispose:!0}),i.disconnect()}}}}var Nr={tanh:Math.tanh,atan:e=>2/Math.PI*Math.atan(Math.PI/2*e),cubic:e=>Math.abs(e)>=1?Math.sign(e):e-e**3/3,exp:e=>Math.sign(e)*(1-Math.exp(-Math.abs(e))),alg:e=>e/Math.sqrt(1+e*e),quintic:e=>Math.abs(e)>=1?Math.sign(e):e-e**5/5,sin:e=>Math.abs(e)>=1?Math.sign(e):Math.sin(Math.PI/2*e),erf:e=>Math.tanh(1.20211*e),hard:e=>Math.max(-1,Math.min(1,e))},Or=(e,t)=>{let n=e.createWaveShaper(),r=e.createGain(),o=e.createGain();r.connect(n).connect(o);let i=a=>{let u=Nr[String(a.type)]??Math.tanh,s=Math.pow(10,b(a.threshold)/20),l=8192,d=new Float32Array(l);for(let c=0;c<l;c++){let m=c/(l-1)*2-1;d[c]=u(m/Math.max(1e-6,s))*s}n.curve=d,n.oversample=b(a.oversample)>=4?"4x":b(a.oversample)>=2?"2x":"none",o.gain.value=Math.pow(10,b(a.output)/20)};return i(t),{input:r,output:o,update:i,automation:{output:[{param:o.gain,map:a=>Math.pow(10,a/20)}]},dispose:()=>{r.disconnect(),n.disconnect(),o.disconnect()}}},Dr=(e,t)=>{let n=e.createGain(),r=e.createGain(),o=e.createDelay(5),i=e.createGain(),a=e.createGain(),u=e.createGain();n.connect(o),o.connect(i),i.connect(o),o.connect(a).connect(r),n.connect(u).connect(r);let s=l=>{o.delayTime.value=Math.min(5,b(l.time)/1e3),i.gain.value=b(l.feedback),qt(a,u,b(l.mix))};return s(t),{input:n,output:r,update:s,automation:{time:[{param:o.delayTime,map:l=>Math.min(5,Ke(l))}],feedback:[{param:i.gain}],mix:qe(a.gain,u.gain)},dispose:()=>[n,r,o,i,a,u].forEach(l=>l.disconnect())}},Fr=(e,t,n)=>{let r=e.createGain(),o=e.createGain(),i=e.createDelay(.5),a=$t(e,"sine",b(t.speed),n),u=e.createGain(),s=e.createGain(),l=e.createGain();a.connect(u).connect(i.delayTime),r.connect(i).connect(s).connect(o),r.connect(l).connect(o);let d=c=>{i.delayTime.value=b(c.delay)/1e3,u.gain.value=b(c.depth)/1e3,a.playbackRate.value=b(c.speed),qt(s,l,b(c.mix))};return d(t),{input:r,output:o,update:d,automation:{delay:[{param:i.delayTime,map:Ke}],depth:[{param:u.gain,map:Ke}],speed:[{param:a.playbackRate}],mix:qe(s.gain,l.gain)},dispose:()=>{Kt(a),[r,o,i,u,s,l].forEach(c=>c.disconnect())}}},Gr=6,Vr=(e,t,n)=>{let r=e.createGain(),o=e.createGain(),i=e.createGain(),a=e.createGain(),u=$t(e,String(t.type)==="1"?"sine":"triangle",b(t.speed),n),s=e.createGain(),l=e.createGain(),d=e.createGain(),c=[];r.connect(i);let m=i;for(let h=0;h<Gr;h++){let p=e.createBiquadFilter();p.type="allpass",p.Q.value=.7071,s.connect(p.frequency),m.connect(p),m=p,c.push(p)}u.connect(s),m.connect(l).connect(a),i.connect(d).connect(a),a.connect(o);let f=h=>{let p=1e3/Math.max(.1,b(h.delay));for(let A of c)A.frequency.value=p;s.gain.value=p*b(h.decay),u.playbackRate.value=b(h.speed),i.gain.value=b(h.in_gain),a.gain.value=b(h.out_gain),l.gain.value=1,d.gain.value=1};return f(t),{input:r,output:o,update:f,automation:{speed:[{param:u.playbackRate}],in_gain:[{param:i.gain}],out_gain:[{param:a.gain}]},dispose:()=>{Kt(u),[r,o,i,a,s,l,d,...c].forEach(h=>h.disconnect())}}},Br=(e,t)=>{let n=e.createGain(),r=e.createGain(),o=e.createConvolver(),i=e.createGain(),a=e.createGain();o.normalize=!1,n.connect(o).connect(i).connect(r),n.connect(a).connect(r);let u="",s=l=>{let d=`${b(l.size)}:${b(l.damping)}`;if(d!==u){let c=Pr(e.sampleRate,b(l.size),b(l.damping)),m=e.createBuffer(1,c.length,e.sampleRate);m.getChannelData(0).set(c),o.buffer=m,u=d}i.gain.value=b(l.wet),a.gain.value=b(l.dry)};return s(t),{input:n,output:r,update:s,automation:{wet:[{param:i.gain}],dry:[{param:a.gain}]},dispose:()=>[n,r,o,i,a].forEach(l=>l.disconnect())}},Ur={"gain-node":Hr,"biquad-peaking":ie("peaking",!0),"biquad-lowshelf":ie("lowshelf",!0),"biquad-highshelf":ie("highshelf",!0),"biquad-highpass":ie("highpass",!1),"biquad-lowpass":ie("lowpass",!1),"worklet-compressor":K("hf-compressor"),"worklet-limiter":K("hf-limiter"),"worklet-truepeak":K("hf-truepeak",!0),"worklet-gate":K("hf-gate"),"worklet-bitcrush":K("hf-bitcrush"),"worklet-pitchshift":K("hf-pitchshift"),waveshaper:Or,"delay-feedback":Dr,"chorus-lfo":Fr,"allpass-phaser":Vr,convolver:Br};function zt(e){return e.nodes.some(t=>ee(t.type)?.web.startsWith("worklet-")??!1)}function Wr(e,t,n,r=0){let o=ee(t);if(!o)throw new Error(`Unknown effect type: ${t}`);let i=te(t,n);if((t==="highpass"||t==="lowpass")&&String(i.poles)==="1")return Ir(t)(e,i,r);let a=Ur[o.web];if(!a)throw new Error(`No Web Audio builder for ${o.web}`);return a(e,i,r)}function Ut(e){let t=[];for(let n of e){let r=n.fromPreset,o=t.at(-1);if(o&&o.preset===r)o.nodes.push(n);else{let i=typeof n.presetAmount=="number"?n.presetAmount:1;t.push({...r?{preset:r}:{},amount:Math.min(1,Math.max(0,i)),nodes:[n]})}}return t}function Wt(e){return ne(e).map(t=>{let n=te(t.type,t.params),r=n.poles!==void 0?`:${n.poles}`:"",o=String(n.poles)==="1"?`@${n.frequency}`:"",i=t.type==="phaser"?`~${n.type}`:"",a=t.fromPreset?`%${t.fromPreset}`:"",u=t.type==="truepeak"?`^${n.lookahead}`:"";return`${t.type}${r}${o}${i}${u}${a}`}).join("|")}function jt(e,t,n=0){let r=e.createGain(),o=e.createGain(),i=[],a=[],u=Ut(ne(t)),s=r;for(let c of u){let m=null;if(c.preset){let f=e.createGain(),h=e.createGain(),p=e.createGain(),A=e.createGain();p.gain.value=c.amount,h.gain.value=1-c.amount,s.connect(f),f.connect(h).connect(A),m={entry:f,wet:p,dry:h,join:A},s=f}for(let f of c.nodes){let h=Wr(e,f.type,f.params??{},n);s.connect(h.input),s=h.output,i.push({...f.id?{id:f.id}:{},type:f.type,handle:h})}m&&c.preset&&(s.connect(m.wet).connect(m.join),a.push({id:c.preset,...m}),s=m.join)}s.connect(o);let l=Wt(t),d={};for(let c of a)(d[c.id]??=[]).push(...qe(c.wet.gain,c.dry.gain));return{input:r,output:o,presets:d,nodes:i,update(c){if(Wt(c)!==l)return!1;ne(c).forEach((f,h)=>{let p=i[h];p&&(p.handle.update(te(f.type,f.params)),f.id===void 0?delete p.id:p.id=f.id)});let m=0;for(let f of Ut(ne(c))){if(!f.preset)continue;let h=a[m++];!h||h.id!==f.preset||(h.wet.gain.value=f.amount,h.dry.gain.value=1-f.amount)}return!0},reset(){for(let{handle:c}of i)c.reset?.()},dispose(){for(let{handle:c}of i)c.dispose();for(let{entry:c,wet:m,dry:f,join:h}of a)c.disconnect(),m.disconnect(),f.disconnect(),h.disconnect();r.disconnect(),o.disconnect()}}}var Yt={version:1,nodes:[]},Xt={version:1,lanes:[]};function Jt(e,t,n=N){let r=(n&&typeof e.getAttribute=="function"?e.getAttribute(n):null)??"";if(!r)return Xt;try{return It(ve(r),t)}catch{return Xt}}function q(e){let t=(typeof e.getAttribute=="function"?e.getAttribute(F):null)??"";if(!t)return{chain:Yt,raw:""};try{return{chain:Ct(t),raw:t}}catch{return{chain:Yt,raw:""}}}function Qt(e){return Jt(e,q(e).chain)}function je(e,t,n){let r=Ft(t);if(!r)return[];let o=kt(r,e.gain?.()??1,e.gainAhead);return Be([{param:e.param}],{...r,points:o},_e.scale,n),[{param:e.param}]}function $r(e,t){V([e]),e.param.setValueAtTime(e.gainAhead?1:T(e.gain?.()??1),t.scheduledAt)}function Se(e,t,n,r,o,i={automation:N},a){let{chain:u}=q(t),s=null,l=[],d=!1,c=0,m=()=>{try{s?(n.disconnect(s.input),s.output.disconnect(r),s.dispose()):n.disconnect(r)}catch{}s=null},f=(g,E)=>{if(g.nodes.length===0){n.connect(r);return}if(zt(g)&&!We(e)){n.connect(r);let R=++c;$e(e).then(()=>{d||R!==c||S(q(t).chain)}).catch(()=>{});return}try{let R=jt(e,g,E);n.connect(R.input),R.output.connect(r),s=R}catch{n.connect(r)}},h=(g,E)=>{if(!E){l=[];return}let R=Jt(t,g,i.automation),fe=s?Dt(R,g,s.nodes,E,s.presets):[],J=a?je(a,R,E):[];a&&J.length===0&&l.some(Q=>Q.param===a.param)&&$r(a,E),l=[...fe,...J]},p=o?{...o}:null;f(u,p?.elapsed??0),h(u,p);let A=()=>{if(!p)return null;let g=typeof e.currentTime=="number"?e.currentTime:p.scheduledAt;return{scheduledAt:g,elapsed:p.elapsed+(g-p.scheduledAt)*p.rate,rate:p.rate}},C=g=>{let E=A();E&&($(l),h(g,E))},S=g=>{let E=A();$(l),m(),f(g,E?.elapsed??0),h(g,E)},k=null,w=t;typeof MutationObserver<"u"&&typeof w?.nodeType=="number"&&(k=new MutationObserver(()=>{let g=q(t);l.length>0&&V(l),!s||!s.update(g.chain)?S(g.chain):C(g.chain)}),k.observe(w,{attributes:!0,attributeFilter:[F,...i.automation?[i.automation]:[],...a?.gain?["data-volume"]:[]]}));let me=g=>{if(d)return;A()&&$(l),p={...g},h(q(t).chain,p)};return{reanchor:g=>{d||(s?.reset(),me(g))},retime:me,setRate:g=>{let E=A();d||!E||!Number.isFinite(g)||g<=0||g===E.rate||(p={...E,rate:g},$(l),h(q(t).chain,p))},dispose:()=>{d=!0,k?.disconnect(),l.length>0&&$(l),s?.dispose()}}}var Zt=':not([muted]):is(:not([data-has-audio]),[data-has-audio="true"])',da=`audio[data-start], video[data-start]${Zt}`;function en(e){if(e.tagName.toLowerCase()!=="video"||e.hasAttribute("muted"))return!1;let t=e.getAttribute("data-has-audio");return t===null||t==="true"}var ae="data-hf-render-id";var tn="hf-audio-group",Ye="data-audio-group";function se(e){let t=e?.getAttribute("data-volume"),n=t?parseFloat(t):1;return Number.isFinite(n)?n:1}function nn(e,t){let n=Array.from(e?.querySelectorAll?.(`${tn}[${ae}]`)??[]).find(o=>o.getAttribute(ae)===t);if(n)return n;let r=e?.getElementById(t)??null;return r&&r.tagName?.toLowerCase()===tn?r:null}function rn(e){let t=e.querySelector("[data-composition-id]");return t&&!t.parentElement?.closest("[data-composition-id]")?t:null}function on(e){return typeof e.tagName!="string"||typeof e.getAttribute!="function"||!Kr(e)?null:e.getAttribute(Ye)||null}function Kr(e){return e.tagName.toLowerCase()==="audio"?!0:typeof e.hasAttribute=="function"&&en(e)}function Me(){return globalThis}function y(e,t){if(typeof window>"u")return;let n=Me(),r=n.__hf?.onSwallowed;if(r)try{r({label:e,error:t})}catch(o){}(n.__hfDebug||n.__HYPERFRAMES_DEBUG)&&console.debug(`[hyperframes] ${e} swallowed:`,t)}var an="http://www.w3.org/1999/xhtml";function sn(e){return e!=null&&e.nodeType===1}function un(e){return sn(e)&&e.namespaceURI===an}function Xe(e,t){return un(e)&&e.localName===t}function Je(e){return Xe(e,"video")}function Te(e){return Xe(e,"audio")}function xe(e){return Je(e)||Te(e)}function Qe(e){return Xe(e,"img")}function ln(e){return sn(e)&&(e.namespaceURI===an||e.namespaceURI==="http://www.w3.org/2000/svg")}function we(e){return e+1e-5}function O(){let{userAgent:e}=navigator;return/AppleWebKit/.test(e)&&!/Chrom(e|ium)\/|Edg\/|Android/.test(e)}var qr=String.raw`(?:[A-Za-z0-9_-]|[^\x00-\x7f]|\\[0-9a-f]{1,6} |\\[^0-9a-f\n\r\f])+`,zr=String.raw`"(?:[^"\\\n\r\f]|\\\\|\\"|\\a |\\d |\\c )+"`,Ia=new RegExp(`^\\.(?!-?[0-9]|-$)${qr}$`),Na=new RegExp(`^\\[data-(?:composition-id|hf-group)=${zr}\\]$`);var jr=["box-sizing","width","height","min-width","min-height","max-width","max-height"];var Fa=["translate","rotate","transform",...jr];var cn=new Map,ss=new FinalizationRegistry(e=>{cn.get(e)?.deref()||cn.delete(e)});var dn="hyperframes-studio-preview";var Jr="hyperframes-preview-for-another-site";function mn(e){return e.querySelector(`meta[name="${Jr}"]`)!==null}var fn="data-hf-upcoming";var pn="data-hf-autostamped",z="data-hf-clip-hidden";var Ze="runtime_media_load_failed",Qr=["seconds-time","rational-fps","seek-keep-playing","composition-manifest-v1","runtime-data","play-range","announce-timeline"];function Zr(e,t){let n=Math.abs(e),r=Math.abs(t);for(;r!==0;){let o=n%r;n=r,r=o}return n||1}function eo(e){let t=Number.isFinite(e)&&e>0?e:30,n=Math.abs(t*1001-Math.round(t*1001))<1e-6,r=Number.isInteger(t)?1:n?1001:1e6,o=Math.round(t*r),i=Zr(o,r);return{numerator:o/i,denominator:r/i}}function hn(e){if(typeof e!="object"||e===null)return null;let t=e;return!Number.isFinite(t.numerator)||!Number.isFinite(t.denominator)||(t.numerator??0)<=0||(t.denominator??0)<=0?null:Number(t.numerator)/Number(t.denominator)}function gn(e){return{protocolVersion:1,capabilities:Qr,fps:eo(e)}}var bn=1e3;function to(e,t=bn){if(e.length>t)return{reason:"length",length:e.length};for(let n=0;n<e.length;n++)if(!(n in e))return{reason:"hole",length:e.length};return null}function et(e,t=bn){return Array.isArray(e)&&to(e,t)===null}var no=30;var ro=new Set(["ready","state","stage-size"]);var oo=!1,io=()=>oo||=typeof document<"u"&&mn(document),ao=crypto.randomUUID?.()??String(performance.timeOrigin);function B(e){if(!(io()&&!ro.has(e.type)))try{let t=gn(no);window.parent.postMessage({...e,...t,documentId:ao},"*")}catch(t){y("bridge.postMessage",t)}}var so=800,uo=5e3,lo=100,co=1e3,mo=8192;function x(e){return typeof e=="number"&&Number.isFinite(e)}function j(e,t){return e==null?t:x(e)?e:null}function Re(e){return typeof e=="string"&&e.length<=co}function Y(e){return e==null||Re(e)}function fo(e){if(e===null||Re(e))return!0;if(typeof e!="object"||Array.isArray(e))return!1;let t=e;return Y(t.id)&&Y(t.hfId)&&Y(t.selector)&&(t.selectorIndex==null||x(t.selectorIndex))}function po(e){if(e===null)return!0;if(typeof e!="object"||Array.isArray(e))return!1;let t=e;return Re(t.id)&&Y(t.hfId)&&Y(t.domId)&&Y(t.sourceFile)}function ho(e,t){let n=e.target??null;if(po(n)){if(e.time===null)return t.onScrubAudio?.(n,null,0);!x(e.time)||!x(e.volume)||t.onScrubAudio?.(n,Math.max(0,e.time),Math.max(0,Math.min(1,e.volume)))}}function yn(e,t,n){let r=e??null;fo(r)&&n(r,t??null)}var Hs=new Map(Object.entries({play:(e,t)=>{if(e.playSeq==null)return t.onPlay();!x(e.playSeq)||!Number.isInteger(e.playSeq)||e.playSeq<1||t.onPlay(e.playSeq)},pause:(e,t)=>t.onPause(),"stop-media":(e,t)=>t.onStopMedia(),seek:(e,t)=>{let n=go(e,t);n!==null&&t.onSeek(n,e.seekMode==="drag"?"drag":"commit")},tick:(e,t)=>t.onTick(),"set-muted":(e,t)=>t.onSetMuted(e.muted===!0),"set-volume":(e,t)=>{let n=j(e.volume,1);n!==null&&t.onSetVolume(Math.max(0,Math.min(1,n)))},"set-media-output-muted":(e,t)=>t.onSetMediaOutputMuted(e.muted===!0),"set-native-media-sync-disabled":(e,t)=>t.onSetNativeMediaSyncDisabled(e.disabled===!0),"set-web-audio-media-disabled":(e,t)=>t.onSetWebAudioMediaDisabled(e.disabled===!0),"set-parent-audio":(e,t)=>{let n=e.clips;et(n)&&n.every(r=>typeof r=="string"&&r.length<=mo)&&t.onSetParentAudio?.(n)},"audio-clock":(e,t)=>{if(e.time===null)return t.onAudioClock?.(null);let{time:n,rate:r,at:o}=e;!x(n)||!x(r)||!x(o)||r<=0||t.onAudioClock?.({time:Math.max(0,n),rate:r,at:o})},"set-playback-rate":(e,t)=>{let n=j(e.playbackRate,1);n!==null&&t.onSetPlaybackRate(n)},"set-idle-heartbeat":(e,t)=>t.onSetIdleHeartbeat(e.slow===!0),"set-display-scale":(e,t)=>{x(e.scale)&&e.scale>0&&t.onSetDisplayScale?.(e.scale)},"set-preview-quality":(e,t)=>{x(e.level)&&t.onSetPreviewQuality?.(e.level)},"set-copies-ahead":(e,t)=>t.onSetCopiesAhead?.(e.on===!0),"retry-preview-copies":(e,t)=>t.onRetryPreviewCopies?.(),"request-preview-facts":(e,t)=>t.onRequestPreviewFacts?.(),"announce-timeline":(e,t)=>t.onAnnounceTimeline?.(),"set-root-duration":(e,t)=>{let n=j(e.durationSeconds,0);n!==null&&t.onSetRootDuration(n)},"set-play-range":(e,t)=>{let n=j(e.startSeconds,0),r=e.endSeconds??null;n===null||r!==null&&!x(r)||t.onSetPlayRange(n,r)},"set-color-grading":(e,t)=>yn(e.target,e.grading,t.onSetColorGrading),"set-color-grading-compare":(e,t)=>yn(e.target,e.compare,t.onSetColorGradingCompare),"enable-pick-mode":(e,t)=>t.onEnablePickMode(),"disable-pick-mode":(e,t)=>t.onDisablePickMode(),"flash-elements":e=>yo(e),"scrub-audio":ho,"set-runtime-data":(e,t)=>{typeof e.channel=="string"&&t.onSetRuntimeData?.(e.channel,e.payload,e.requestId)},"clear-runtime-data":(e,t)=>{typeof e.channel=="string"&&t.onClearRuntimeData?.(e.channel,e.requestId)}}));function go(e,t){if(e.timeSeconds!=null)return x(e.timeSeconds)?Math.max(0,e.timeSeconds):null;let n=j(e.frame,0);if(n===null)return null;let o=hn(e.fps)??t.getCanonicalFps();return Math.max(0,n)/o}function bo(e){return!Array.isArray(e)||e.length>lo?null:e.every(Re)?e:null}function yo(e){let t=e,n=bo(t.selectors),r=j(t.duration,so);!n||r===null||r<=0||r>uo||Ao(n,r)}var Eo=`
  .__hf-flash {
    outline: 2px solid rgba(59, 130, 246, 0.6) !important;
    outline-offset: 2px !important;
    animation: __hf-flash-pulse var(--hf-flash-duration, 800ms) ease-out forwards !important;
  }
  @keyframes __hf-flash-pulse {
    0% { outline-color: rgba(59, 130, 246, 0.8); }
    100% { outline-color: transparent; }
  }
`;function Ao(e,t){if(!document.getElementById("__hf-flash-styles")){let n=document.createElement("style");n.id="__hf-flash-styles",n.textContent=Eo,document.head.appendChild(n)}for(let n of e)try{document.querySelectorAll(n).forEach(o=>{ln(o)&&o.style.setProperty("--hf-flash-duration",`${t}ms`),o.classList.add("__hf-flash"),M(()=>o.classList.remove("__hf-flash"),t)})}catch(r){y("bridge.flashElements.querySelector",r)}}var tt=new WeakMap,En=new WeakMap;function _o(e){let t=En.get(e);return t!==void 0&&t.written===e.getAttribute("src")}function ue(e){return tt.has(e)?tt.get(e)??null:_o(e)?En.get(e).authored:e.getAttribute("src")}var vo=new WeakMap;function le(e){if(Number.isFinite(e.duration))return e.duration;let t=vo.get(e);return t!==void 0&&t.src===e.src?t.seconds:Number.NaN}var Ce=new Map,Mo=64;function An(e,t=W){let n=`${t}\0${e}`,r=Ce.get(n);if(r!==void 0)return r;let o=null;try{o=ve(e).lanes.find(i=>i.target===t)??null}catch{o=null}return Ce.size>Mo&&Ce.clear(),Ce.set(n,o),o}var _n=48,vn=new WeakMap;function To(e){let t=e.points,n=t[0].v,r=t[t.length-1].v,o=[0],i=[0],a=s=>{let l=o[o.length-1];if(s<=l)return;let d=P(e,l,"log");o.push(s),i.push(i[i.length-1]+(d+P(e,s,"log"))/2*(s-l))},u=Math.max(0,t[0].t);a(u);for(let s=1;s<t.length;s+=1){let l=t[s-1].t,d=t[s].t;if(!(d<=0))for(let c=1;c<=_n;c+=1)a(Math.max(l,0)+(d-l)*c/_n)}return{ts:Float64Array.from(o),ss:Float64Array.from(i),firstRate:n,lastRate:r}}function Sn(e){let t=vn.get(e);return t||(t=To(e),vn.set(e,t)),t}function nt(e){return typeof e!="number"&&e.points.length>0}function rt(e,t){return typeof e=="number"?e:nt(e)?P(e,t,"log"):1}function Mn(e,t,n){let r=0,o=e.length-1;for(;o-r>1;){let i=r+o>>1;e[i]<=n?r=i:o=i}return t[r]+(t[o]-t[r])*(n-e[r])/(e[o]-e[r])}function ot(e,t){if(typeof e=="number")return t*e;if(!nt(e))return t;let{ts:n,ss:r,firstRate:o,lastRate:i}=Sn(e),a=n.length-1;return t<=0?t*o:t>=n[a]?r[a]+(t-n[a])*i:Mn(n,r,t)}function ke(e,t){if(typeof e=="number")return t/e;if(!nt(e))return t;let{ts:n,ss:r,firstRate:o,lastRate:i}=Sn(e),a=n.length-1;return t<=0?t/o:t>=r[a]?n[a]+(t-r[a])/i:Mn(r,n,t)}function xo(e){return e?An(e,Ae):null}function Tn(e,t){return xo(e)??t}var Ys=[{id:"montage",label:"Montage",points:[[0,.9],[.15,.3],[.5,2.5],[.85,.3],[1,.9]]},{id:"hero",label:"Hero",points:[[0,1],[.25,1.6],[.5,.25],[.75,1.6],[1,1]]},{id:"bullet",label:"Bullet",points:[[0,3],[.4,3],[.5,.15],[.6,3],[1,3]]},{id:"jump-cut",label:"Jump cut",points:[[0,.5],[.24,.5],[.26,3],[.5,3],[.52,.5],[.74,.5],[.76,3],[1,3]]},{id:"flash-in",label:"Flash in",points:[[0,.3],[.6,.6],[1,5]]},{id:"flash-out",label:"Flash out",points:[[0,5],[.4,.6],[1,.3]]},{id:"ramp-in",label:"Ramp in",points:[[0,.5],[1,1]]},{id:"ramp-out",label:"Ramp out",points:[[0,1],[1,.5]]},{id:"slowmo-middle",label:"Slow-mo middle",points:[[0,1],[1/3,.35],[2/3,.35],[1,1]]}];function D(e){return St(t=>e.getAttribute(t),xe(e)?e.defaultPlaybackRate:1)}function X(e){return Tn(e.getAttribute("data-automation"),D(e))}var Cn="data-fade-in",kn="data-fade-out",Gu=Cn.slice(5),Vu=kn.slice(5),Co=Object.freeze({fadeIn:0,fadeOut:0});function it(e){return Number.isFinite(e)&&e>0?e:0}function wn(e){return e==null||e===""?0:it(Number.parseFloat(e))}function at(e){return{fadeIn:wn(e.getAttribute(Cn)),fadeOut:wn(e.getAttribute(kn))}}function st(e,t){let n=it(e.fadeIn),r=it(e.fadeOut);if(!Number.isFinite(t)||t<=0)return{fadeIn:n,fadeOut:r};let o=n+r;if(o<=t)return{fadeIn:n,fadeOut:r};let i=t/o;return{fadeIn:n*i,fadeOut:r*i}}function ut(e,t,n){if(!Number.isFinite(e))return 1;let{fadeIn:r,fadeOut:o}=st(n,t),i=1;return r>0&&(i*=Rn(e/r)),o>0&&Number.isFinite(t)&&(i*=Rn((t-e)/o)),i}function Rn(e){return!Number.isFinite(e)||e<0?0:e>1?1:e}function Pn(e){return e.getAttribute(ae)||e.id||null}var ko="__render_frame_",Po="__";function Lo(e){return`${ko}${e}${Po}`}function Ho(e){let t=Pn(e);return t?Lo(t):null}function lt(e){let t=Ho(e),n=t?document.getElementById(t):null;if(!n)return null;let r=e.nextElementSibling;for(;r&&r.id!==t;)r=r.nextElementSibling;return r??=n,Qe(r)?r:null}var _={hueDegrees:{min:0,max:360,inclusiveMax:!1},unit:{min:0,max:1},signedUnit:{min:-1,max:1},secondaryHueRange:{min:0,max:180},secondaryHueSoftness:{min:0,max:180},secondaryHueCombinedMax:180,secondarySoftRangeSoftness:{min:0,max:.5},secondaryHueShift:{min:-180,max:180},effects:{asciiStyle:{min:0,max:7},bloom:{min:0,max:3},bloomRadius:{min:1,max:100},monoScreenShape:{min:0,max:4}}};var qu=_.unit,zu=_.signedUnit,ju=_.effects;var Io={exposure:0,contrast:0,highlights:0,shadows:0,whites:0,blacks:0,temperature:0,tint:0,vibrance:0,saturation:0},No={vignette:0,vignetteMidpoint:.5,vignetteRoundness:0,vignetteFeather:.65,grain:0,grainSize:.25,grainRoughness:.5},Oo={blur:0,pixelate:0,chromaBleed:0,tapeDamage:0,tapeTracking:0,tapeNoise:1,tapeSpeed:.5,filmArtifacts:0,halftone:0,halftoneSize:0,twoInkPrint:0,twoInkPrintSize:0,ascii:0,asciiSize:5/76,asciiInvert:0,asciiStyle:0,asciiColor:1,asciiRotation:0,dither:0,ditherSize:0,bloom:0,bloomRadius:8,monoScreen:0,monoScreenSize:0,monoScreenAngle:0,monoScreenSpread:0,monoScreenShape:0,monoScreenInvert:0,scanlines:0,scanlineCount:0,scanlineSoftness:0,chromaticAberration:0,chromaticAngle:0,crtCurvature:0,digitalGlitch:0,digitalGlitchColorSplit:0,digitalGlitchLineTear:0,digitalGlitchPixelate:0,digitalGlitchBlockAmount:0,digitalGlitchBlockDisplacement:0,digitalGlitchBlockOpacity:0,digitalGlitchSpeed:0,engraving:0,engravingSpacing:7/17,engravingMinThickness:.2,engravingMaxThickness:3.2/7,engravingAngle:.25,engravingContrast:7/15,engravingSharpness:.59,engravingWave:.2,engravingWaveFrequency:2/9,crosshatch:0,crosshatchSpacing:7/25,crosshatchThickness:.25,crosshatchAngle:.25,crosshatchContrast:1/3,crosshatchEdges:.5,crosshatchLineWeight:0,crosshatchWave:.33,crosshatchWaveFrequency:2/9,kuwahara:0,kuwaharaRadius:1/7,kuwaharaSharpness:5/16,kuwaharaSaturation:.5};var Ln={exposure:.03,contrast:-.12,highlights:-.1,shadows:.16,whites:-.04,blacks:.08,temperature:.13,vibrance:-.08,saturation:-.08},Hn={vignette:.18};function v(e,t,n={},r={},o={},i=1){return{id:e,label:t,intensity:i,adjust:{...Io,...n},details:{...No,...r},effects:{...Oo,...o}}}var ct=[v("neutral","Neutral"),v("warm-daylight","Warm Daylight",{exposure:.06,contrast:.07,highlights:-.06,shadows:.08,temperature:.18,saturation:.08}),v("clean-studio","Clean Studio",{contrast:.08,highlights:-.08,shadows:.06,temperature:-.08,tint:.03,saturation:.04}),v("skin-soft","Skin Soft",{exposure:.04,contrast:-.03,highlights:-.12,shadows:.12,temperature:.08,tint:.02,saturation:.04}),v("food-pop","Food Pop",{exposure:.06,contrast:.1,shadows:.06,temperature:.14,vibrance:.1,saturation:.18}),v("night-lift","Night Lift",{exposure:.08,contrast:.08,highlights:-.18,shadows:.2,blacks:-.08,saturation:.04},{vignette:.12}),v("muted-editorial","Muted Editorial",{exposure:-.02,contrast:.08,highlights:-.08,shadows:.06,blacks:-.05,temperature:-.03,saturation:-.12},{vignette:.1}),v("vintage-wash","Vintage Wash",Ln,Hn),v("mono-clean","Mono Clean",{contrast:.12,highlights:-.04,shadows:.04,blacks:-.08,saturation:-1}),v("mono-fade","Mono Fade",{contrast:-.04,highlights:-.06,shadows:.1,blacks:.12,saturation:-1},{vignette:.08}),v("soft-boost","Soft Boost",{exposure:.06,contrast:-.04,highlights:-.14,shadows:.16,vibrance:.08,saturation:.1}),v("bright-pop","Bright Pop",{exposure:.12,contrast:.12,whites:.08,blacks:-.04,vibrance:.08,saturation:.14}),v("deep-contrast","Deep Contrast",{exposure:-.03,contrast:.2,highlights:-.08,shadows:-.08,blacks:-.12,saturation:.06}),v("creator-camcorder","Creator Camcorder",{contrast:.08,highlights:-.05,shadows:.02,whites:.03,blacks:-.04,temperature:-.03,tint:-.015,vibrance:-.03,saturation:-.06},{vignette:.06,grain:.08,grainSize:.18,grainRoughness:.58},{chromaBleed:.55},.72),v("vhs-playback","VHS Playback",{contrast:-.04,saturation:-.08},{grain:.16,grainSize:.12,grainRoughness:.72},{tapeDamage:.82,tapeTracking:.85,tapeNoise:.3,tapeSpeed:.5,chromaBleed:.5,chromaticAberration:.18,scanlines:.35,scanlineCount:.17,scanlineSoftness:1,digitalGlitch:.32,digitalGlitchLineTear:.08,digitalGlitchSpeed:.5}),v("home-movie-8mm","8mm Home Movie",Ln,{...Hn,vignette:.28,vignetteMidpoint:.54,vignetteFeather:.72,grain:.34,grainSize:.18,grainRoughness:.72},{filmArtifacts:.62},.72),v("editorial-halftone","Editorial Halftone",{contrast:.04,saturation:.04},{},{halftone:.94,halftoneSize:.36}),v("two-ink-print","Two-Ink Print",{contrast:.08,highlights:-.06,shadows:.04},{},{twoInkPrint:1,twoInkPrintSize:.42})],bl=new Map(ct.map(e=>[e.id,e]));var yl={amount:_.unit,level:_.signedUnit};var El={hueVsHue:_.secondaryHueShift,hueVsSaturation:_.signedUnit,hueVsLuma:_.signedUnit};var Al={vignette:_.unit,vignetteMidpoint:_.unit,vignetteRoundness:_.signedUnit,vignetteFeather:_.unit,grain:_.unit,grainSize:_.unit,grainRoughness:_.unit},_l=_.unit,vl=_.effects,Do=["blur","pixelate","chromaBleed","tapeDamage","filmArtifacts","halftone","twoInkPrint","ascii","dither","bloom","monoScreen","scanlines","chromaticAberration","crtCurvature","digitalGlitch","engraving","crosshatch","kuwahara"];var Fo=ct.filter(e=>Do.some(t=>e.effects[t]>1e-4)),Sl=ct.filter(e=>!Fo.includes(e)),Ml={blur:{blur:.45},pixelate:{pixelate:.55},bloom:{bloom:.55,bloomRadius:8},chromaBleed:{chromaBleed:.55},tapeDamage:{tapeDamage:.65,tapeTracking:.55,tapeNoise:.25,tapeSpeed:.5},filmArtifacts:{filmArtifacts:.55},scanlines:{scanlines:.35,scanlineCount:.17,scanlineSoftness:1},chromaticAberration:{chromaticAberration:.15,chromaticAngle:0},crtCurvature:{crtCurvature:.2},digitalGlitch:{digitalGlitch:.55,digitalGlitchColorSplit:.25,digitalGlitchLineTear:.25,digitalGlitchPixelate:.15,digitalGlitchBlockAmount:.5,digitalGlitchBlockDisplacement:.25,digitalGlitchBlockOpacity:0,digitalGlitchSpeed:.5},halftone:{halftone:.94,halftoneSize:.36},twoInkPrint:{twoInkPrint:1,twoInkPrintSize:.42},ascii:{ascii:1,asciiSize:5/76,asciiInvert:0,asciiStyle:0,asciiColor:1,asciiRotation:0},dither:{dither:1,ditherSize:.5},monoScreen:{monoScreen:1,monoScreenSize:.35,monoScreenAngle:.25,monoScreenSpread:.3,monoScreenShape:0,monoScreenInvert:0},engraving:{engraving:1,engravingSpacing:7/17,engravingMinThickness:.2,engravingMaxThickness:3.2/7,engravingAngle:.25,engravingContrast:7/15,engravingSharpness:.59,engravingWave:.2,engravingWaveFrequency:2/9},crosshatch:{crosshatch:1,crosshatchSpacing:7/25,crosshatchThickness:.25,crosshatchAngle:.25,crosshatchContrast:1/3,crosshatchEdges:.5,crosshatchLineWeight:0,crosshatchWave:.33,crosshatchWaveFrequency:2/9},kuwahara:{kuwahara:1,kuwaharaRadius:1/7,kuwaharaSharpness:5/16,kuwaharaSaturation:.5}};var mt=Reflect.apply,ft=Object.getPrototypeOf,Nn=Object.getOwnPropertyDescriptor,In=typeof MessageChannel<"u"?MessageChannel:null;function ce(e,t,n){for(let r=e;r;r=ft(r)){let o=Nn(r,t)?.[n];if(o)return o}return null}function dt(e,t,n){return t?mt(t,e,[]):Nn(e,n)?.value}var Hl=(()=>{if(!In)return null;try{let e=new In,t=ft(e),n=ce(t,"port1","get"),r=ce(t,"port2","get"),o=ft(dt(e,n,"port1")),i=ce(o,"onmessage","set"),a=typeof MessageEvent<"u"?MessageEvent.prototype:null,u=ce(a,"data","get");if(!i)return null;let s={proto:o,post:o.postMessage,close:o.close,setOnMessage:i,port1:n,port2:r,eventData:u,eventProto:a};return mt(s.close,dt(e,n,"port1"),[]),mt(s.close,dt(e,r,"port2"),[]),s}catch{return null}})();var Il=Map.prototype.get,Nl=Map.prototype.set,Ol=Map.prototype.has,Dl=Map.prototype.delete,Fl=Map.prototype.clear,Gl=Map.prototype.forEach,Vl=ce(Map.prototype,"size","get");var Uo=128*1024*1024;var Wo=`[data-start]:not(video, audio, img, [${fn}], [${pn}])`,Ec=`${Wo}[${z}]`,Ac=`meta[name="${dn}"]`;var _c=`[${z}][${z}]`,vc=`[${z}][style*="visibility: hidden"]`;var Yo=32*1024*1024,On=new Map,Fn=new Map;function Gn(e){let t=ue(e);if(!t)return!1;try{return(Fn.get(new URL(t,document.baseURI).href)??0)>=Yo}catch{return!1}}function ht(e){let t;try{t=new URL(e,document.baseURI).href}catch{return Promise.resolve(null)}let n=On.get(t);if(n)return n;let r=(async()=>{let o=new AbortController;try{let i=await fetch(t,{headers:{Range:"bytes=0-0"},signal:o.signal}),a=/\/(\d+)$/.exec(i.headers.get("content-range")??"")?.[1]??(i.status===200?i.headers.get("content-length"):null);return a===null?null:(Fn.set(t,Number(a)),Number(a))}catch{return null}finally{o.abort()}})();return On.set(t,r),r}var Cd=1/16;var zm=window.parent===window?1:null,ei=()=>{},jm=new Promise(e=>ei=e);function Vn(e){return window.__HF_EXPORT_RENDER_SEEK_CONFIG?!0:Je(e)&&!!lt(e)}var Bn=new WeakMap;function ti(e){let t=e.currentSrc||e.getAttribute("src")||"";try{return/\.([a-z0-9]{1,5})$/i.exec(new URL(t,document.baseURI).pathname)?.[1]?.toLowerCase()??null}catch{return null}}function Pe(e,t,n,r=null){if(Vn(e))return;let o=Bn.get(e)??new Set;if(o.has(t))return;o.add(t),Bn.set(e,o);let i=ue(e)??"",a={asset:i,elementId:e.id||null,kind:e.tagName.toLowerCase(),stage:t,code:n,bytes:r,extension:ti(e)};B({source:"hf-preview",type:"diagnostic",code:Ze,details:a}),console.info(`[hyperframes] ${Ze}: "${i}" failed at ${t}${n===null?"":` (${n})`}.`)}function Un(e,t){e.getFloatTimeDomainData(t);let n=0;for(let r=0;r<t.length;r++)n=Math.max(n,Math.abs(t[r]??0));return n}function gt(e,t){let n=e.createGain();n.channelCount=2,n.channelCountMode="explicit";let r=e.createChannelSplitter(2),o=e.createAnalyser(),i=e.createAnalyser();o.fftSize=i.fftSize=2048,t.connect(n),n.connect(r),r.connect(o,0),r.connect(i,1);let a=new Float32Array(new ArrayBuffer(2048*4)),u=new Float32Array(new ArrayBuffer(2048*4));return{read:()=>({l:Un(o,a),r:Un(i,u)}),dispose:()=>{try{t.disconnect(n),n.disconnect(),r.disconnect()}catch{}}}}var Wn="runtime_web_audio_bypass";function bt(e,t){return typeof e.getAttribute=="function"?e.getAttribute(t):null}function Le(e,t){return bt(e,t)!==null}function ni(e){return Le(e,"crossorigin")?!0:e.crossOrigin!=null}function ri(e){return typeof e.baseURI=="string"&&e.baseURI?e.baseURI:typeof document<"u"?document.baseURI:""}function oi(e){let t=typeof e.currentSrc=="string"?e.currentSrc:"";if(t)return[t];let n=bt(e,"src");if(n)return[n];if(typeof e.querySelectorAll!="function")return[];let r=[];for(let o of Array.from(e.querySelectorAll("source"))){let i=o.getAttribute("src");i&&r.push(i)}return r}function ii(e,t){let n;try{n=new URL(e,ri(t))}catch{return null}return n.protocol!=="http:"&&n.protocol!=="https:"?null:n}function ai(){return typeof window.origin=="string"?window.origin:window.location.origin}function si(e,t){if(typeof window>"u")return null;let n=ii(e,t);if(!n)return null;let r=ai(),o=r==="null";return!o&&n.origin===r||ni(t)?null:o?"opaque_document_origin":"cross_origin_no_cors"}function yt(e){for(let t of oi(e)){let n=si(t,e);if(n)return{kind:"decode-only",reason:n,asset:t}}return{kind:"web-audio"}}function ui(e){let t=[];Le(e,F)&&t.push("fx-chain"),Le(e,N)&&t.push("automation"),Le(e,Ye)&&t.push("audio-group");let n=Number.parseFloat(bt(e,"data-volume")??"");return Number.isFinite(n)&&n>1&&t.push("above-unity-gain"),t}function li(){return typeof window<"u"&&!!window.__HF_EXPORT_RENDER_SEEK_CONFIG}var $n=new WeakSet,ci={cross_origin_no_cors:"cross-origin media without a `crossorigin` opt-in is silent through createMediaElementSource (Web Audio spec); using native playback instead",opaque_document_origin:"this document's security origin is opaque (a sandbox without `allow-same-origin`), so no media is same-origin with it and createMediaElementSource would be silent (Web Audio spec); using native playback instead"},di={cross_origin_no_cors:"proxy or download the asset to a same-origin URL to keep it.",opaque_document_origin:"add `allow-same-origin` to the sandbox, or serve the asset with a `crossorigin` attribute and an `Access-Control-Allow-Origin` of `null` or `*`, to keep it."};function Et(e,t){if(t.kind==="web-audio"||li()||$n.has(e))return;let n=ui(e);$n.add(e);let r={asset:t.asset,reason:t.reason,lostProcessing:n,note:ci[t.reason]};B({source:"hf-preview",type:"diagnostic",code:Wn,details:r});let o=n.length>0?` Native playback cannot reproduce: ${n.join(", ")}. Fix: ${di[t.reason]}`:"";console.info(`[hyperframes] ${Wn}: "${t.asset}" (${t.reason}): Web Audio capture withheld; the track plays through native HTMLMediaElement output.${o}`)}function Kn(e){return new URL(e,document.baseURI).href}var qn=48e3*2*4*2,zn=1.5*1024**3,mi=e=>e*qn;var de=class extends Error{constructor(n){super("This clip is too long to decode here.");this.seconds=n;this.name="AudioTooLong"}seconds},fi=1e4;function pi(e){return typeof document>"u"?Promise.resolve(null):new Promise(t=>{let n=document.createElement("audio");n.preload="metadata";let r=M(()=>o(null),fi),o=i=>{H(r),n.onloadedmetadata=n.onerror=null,n.removeAttribute("src"),n.load(),t(i)};n.onloadedmetadata=()=>o(Number.isFinite(n.duration)?n.duration:null),n.onerror=()=>o(null),n.src=e,n.load()})}var hi=zn/qn*1e3;async function jn(e,t){let n=t!==void 0&&Number.isFinite(t)&&t>0?t:await pi(e);if(n===null)return"unread";if(mi(n)>zn)throw new de(n);return"read"}var Yn=e=>e<=hi;var gi={automation:null};function At(e){return!Number.isFinite(e)||e<=0?1:e}function Xn(e){return T(e)}function bi(e,t){t||e.paused||!Me().__hfDebug||console.debug("[hyperframes] webAudioTransport claimed fallback-playing element:",e.currentSrc||e.getAttribute("src")||"")}function yi(e,t){let{elapsed:n,mediaStart:r,scheduledAt:o,globalRate:i,mediaRate:a,clipDuration:u,headCut:s}=t,l=Number.isFinite(u)&&u>0,d=Math.max(n,s,0),c=(u-d)*a;if(l&&c<=0)return!1;let m=d>n?o+(d-n)/i:0,f=d*a+r;return e.loop&&(f=e.loopStart+(f-e.loopStart)%(e.loopEnd-e.loopStart)),l?e.start(m,f,c):e.start(m,f),!0}function Ei(e,t,n,r,o){let i=st(at(t),o);if(i.fadeIn<=0&&i.fadeOut<=0||i.fadeOut>0&&!Number.isFinite(o))return null;let a=e.createGain(),u=a.gain,s=d=>ut(d,o,i),l=d=>{let c=Math.max(r,d.elapsed),m=f=>d.scheduledAt+Math.max(0,f-d.elapsed)/d.rate;if(u.value=s(c),u.setValueAtTime(s(c),m(c)),i.fadeIn>c&&u.linearRampToValueAtTime(s(i.fadeIn),m(i.fadeIn)),i.fadeOut>0){let f=o-i.fadeOut;f>c&&f>i.fadeIn&&u.setValueAtTime(s(f),m(f)),u.linearRampToValueAtTime(0,m(o))}};return l(n),{node:a,rebook:d=>{u.cancelScheduledValues(0),l(d)}}}function Jn(e,t,n,r,o,i){let a=e.createGain();a.connect(r);let u=e.createGain(),s=Ei(e,t,o,i.from,i.clipDuration);return s&&n.connect(s.node),(s?.node??n).connect(u),{fx:Se(e,t,u,a,o,void 0,{param:a.gain,gain:()=>se(t),gainAhead:!0}),laneNode:a,clipGainNode:u,fades:s}}function U(e){return e.sourceKind==="buffer"}var _t=e=>{let t=e.currentSrc||e.getAttribute("src");if(!t)return null;try{let n=new URL(Kn(t));return n.hash="",n.href}catch{return t}},vt=.015,Qn=["seeked","error","emptied","abort"],Zn=["playing","seeked","ratechange"],Ai=1e4,_i=.25,vi=256*1024*1024,Si=2,er=4,He=class{_fetchInit;_fetches=new AbortController;_busDocument;_givenContext;_ctx=null;_bufferCache=new Map;_decoding=new Map;_pendingDecodeBytes=new Map;_failedSrcs=new Set;_mediaElementSources=new WeakMap;_handedOver=new Set;_activeSources=[];_masterGain=null;_busOut=null;_master=null;_monitorGain=null;_masterVolume=1;_masterMuted=!1;_groups=new Map;_metering=!1;_masterTap=null;_groupTaps=new Map;_rateAnchorCtx=0;_rateAnchorComp=0;_rate=1;_paused=!0;_playGeneration=0;_playingCaptured=new Set;_suspendPending=!1;_restTimer=null;async init(){return this.open()}constructor(t={}){this._fetchInit=t.fetchInit??{},this._busDocument=t.busDocument,this._givenContext=t.context??null}open(){if(this._ctx)return!0;try{return this._ctx=this._givenContext??new AudioContext,this._givenContext=null,this._ctx.onstatechange=()=>this.rest(),this._masterGain=this._ctx.createGain(),this._busOut=this._ctx.createGain(),this._monitorGain=this._ctx.createGain(),this._masterGain.connect(this._busOut),this._busOut.connect(this._monitorGain),this._monitorGain.connect(this._ctx.destination),this.applyMasterGain(),this._metering&&this.attachMasterTap(),!0}catch{return!1}}async wake(){!this._ctx||this._ctx.state==="running"&&!this._suspendPending||(this._suspendPending=!1,await this._ctx.resume())}rest(){this._restTimer!==null&&H(this._restTimer),this._restTimer=null,!(!this._ctx||this._ctx.state!=="running"||this._suspendPending)&&(this._restTimer=M(()=>{this._restTimer=null,this.suspendIfIdle()},Ai))}suspendIfIdle(){for(let t of this._playingCaptured)t.paused&&this._playingCaptured.delete(t);!this._ctx||!this._paused||this._suspendPending||this._playingCaptured.size>0||(this._suspendPending=!0,this._ctx.suspend().catch(t=>{this._suspendPending=!1,y("webAudioTransport.suspend",t)}))}get context(){return this._ctx}getTime(){return!this._ctx||this._paused?-1:this._rateAnchorComp+(this._ctx.currentTime-this._rateAnchorCtx)*this._rate}releaseDecodedExcept(t){let n=new Set(t.map(_t));for(let r of[...this._bufferCache.keys()])n.has(r)||this._bufferCache.delete(r)}decodeAudioElement(t){let n=_t(t);if(!n)return Promise.resolve(null);let r=this._decoding.get(n);if(r)return r;this._pendingDecodeBytes.set(n,this.estimateDecodedBytes(t.duration));let o=this.fetchAndDecode(n,t).finally(()=>{this._decoding.delete(n),this._pendingDecodeBytes.delete(n)});return this._decoding.set(n,o),o}fitsDecodeBudget(t){let n=_t(t);return n?this._bufferCache.has(n)||this._decoding.has(n)?!0:Number.isFinite(t.duration)?this.decodedBytes()+this.estimateDecodedBytes(t.duration)<=vi:!1:!1}estimateDecodedBytes(t){let n=this._ctx?.sampleRate??48e3;return Number.isFinite(t)?t*n*Si*er:0}decodedBytes(){let t=0;for(let n of this._bufferCache.values())t+=n.length*n.numberOfChannels*er;for(let n of this._pendingDecodeBytes.values())t+=n;return t}async mayDecode(t,n){if(this._failedSrcs.has(t))return null;try{return await jn(t,n.duration)}catch(r){if(!(r instanceof de))throw r;return this._failedSrcs.add(t),null}}async fetchBytes(t,n,r){if(r.aborted)return null;try{let o=await fetch(t,{cache:"no-store",...this._fetchInit,signal:r});return r.aborted?null:o.ok?await o.arrayBuffer():(y("webAudioTransport.fetch",new Error(`${o.status} ${t}`)),Pe(n,"fetch",o.status),null)}catch(o){return y("webAudioTransport.fetch",o),r.aborted||Pe(n,"fetch",null),null}}async fetchAndDecode(t,n){if(this._bufferCache.has(t))return this._bufferCache.get(t);let{signal:r}=this._fetches;if(!this._ctx)return null;let o=await this.mayDecode(t,n);if(!o)return null;let i=await this.fetchBytes(t,n,r);return i?o==="unread"&&!Yn(i.byteLength)?(this._failedSrcs.add(t),null):this.decode(t,n,i,r):null}async decode(t,n,r,o){if(!this._ctx)return null;try{let i=await this._ctx.decodeAudioData(r);return o.aborted?null:Number.isFinite(n.duration)&&n.duration-i.duration>_i?(this._failedSrcs.add(t),null):(this._bufferCache.set(t,i),i)}catch(i){return y("webAudioTransport.decode",i),o.aborted||(this._failedSrcs.add(t),Pe(n,"decode",null,r.byteLength)),null}}startGeneration(){return this._playGeneration+=1,this._playGeneration}currentGeneration(){return this._playGeneration}acquireMediaElementSource(t){let n=this._mediaElementSources.get(t);if(n){let a=yt(t);if(a.kind!=="web-audio"){try{n.disconnect()}catch{}return this._mediaElementSources.delete(t),Et(t,a),null}return n}if(!this._ctx)return null;let r=yt(t);if(r.kind!=="web-audio")return Et(t,r),null;let o=this._ctx.createMediaElementSource(t);this._mediaElementSources.set(t,o),t.paused||this._playingCaptured.add(t),t.addEventListener("play",()=>{this._playingCaptured.add(t),this.wake()});let i=()=>{this._playingCaptured.delete(t),this.rest()};return t.addEventListener("pause",i),t.addEventListener("emptied",i),o}async scheduleMediaElementPlayback(t,n,r,o,i,a,u=1,s=Number.POSITIVE_INFINITY){if(!this._ctx||!this._masterGain||a!==this._playGeneration)return null;try{if(await this.wake(),a!==this._playGeneration)return null;let l=this.acquireMediaElementSource(t);if(!l)return null;l.disconnect();let d=At(u),c=this._ctx.createGain();c.gain.value=i;let m=this._ctx.currentTime,f=o-n,h={scheduledAt:m,elapsed:f,rate:d};c.connect(this.resolveDestination(t,m,o,d)??this._masterGain);let p=this._ctx.createGain();l.connect(p);let{fx:A,laneNode:C,clipGainNode:S,fades:k}=Jn(this._ctx,t,p,c,h,{from:Math.max(f,0),clipDuration:s});this._rate=d,this._rateAnchorCtx=m,this._rateAnchorComp=o;let w={fx:A,fades:k,dipNode:p,el:t,sourceNode:l,sourceKind:"media-element",gainNode:c,laneNode:C,clipGainNode:S,compositionStart:n,mediaStart:r,scheduledAt:m,priorMuted:t.muted,priorVolume:t.volume,mediaPlaybackRate:D(t),bounded:!1,unfollow:this.followElement(t,n,r,A,k)};return t.volume=1,this._activeSources.push(w),this._paused=!1,w}catch(l){return y("webAudioTransport.mediaElementSource",l),null}}followElement(t,n,r,o,i){let a=()=>{if(t.paused||!this._ctx)return;let u=X(t),s=t.currentTime-r,l=t.duration-r;if(t.loop&&l>0){let f=ot(u,this.getTime()-n);s+=Math.round((f-s)/l)*l}let d=ke(u,s),c=t.playbackRate/rt(u,d);if(!(c>0)||!Number.isFinite(d))return;let m={scheduledAt:this._ctx.currentTime,elapsed:d,rate:c};o?.retime(m),i?.rebook(m)};for(let u of Zn)t.addEventListener(u,a);return()=>{for(let u of Zn)t.removeEventListener(u,a)}}seekUnderDip(t,n){let r=this._activeSources.find(s=>s.el===t&&s.sourceKind==="media-element"),o=this._ctx;if(!o||!r?.dipNode)return!1;if(r.dipping)return!0;r.dipping=!0;let i=r.dipNode.gain,a=s=>{let l=o.currentTime;i.cancelScheduledValues(l),i.setValueAtTime(i.value,l),i.linearRampToValueAtTime(s,l+vt)},u=()=>{for(let s of Qn)t.removeEventListener(s,u);r.dipping=!1,a(1)};return a(0),M(()=>{if(this._activeSources.includes(r)){for(let s of Qn)t.addEventListener(s,u);try{t.currentTime=we(n+vt*t.playbackRate)}catch(s){y("webAudioTransport.seekUnderDip",s),u()}}},vt*1e3),!0}groupInput(t,n,r){let o=this._groups.get(t);if(o){if(o.generation!==this._playGeneration)try{o.reanchor(r),o.generation=this._playGeneration}catch(f){y("webAudioTransport.groupReanchor",f)}return o.input}if(!this._ctx||!this._masterGain)return null;let i=this._ctx.createGain(),a=this._ctx.createGain();a.connect(this._masterGain);let u=()=>nn(n,t),s=u(),l=this._ctx.createGain();l.gain.value=s?.hasAttribute("data-hidden")?0:1,l.connect(a);let d=this._ctx.createGain();d.gain.value=Xn(se(s)),d.connect(l);let c={param:d.gain,gain:()=>se(u())},m=Se(this._ctx,s??{getAttribute:()=>null},i,d,r,void 0,s?c:void 0);return this._groups.set(t,{input:i,output:a,isPresent:()=>u()!==null,fader:d,muteGain:l,fx:m,generation:this._playGeneration,reanchor:f=>{V([{param:d.gain}]);let h=u();d.gain.value=Xn(se(h)),l.gain.value=h?.hasAttribute("data-hidden")?0:1,m?.reanchor(f),h&&h!==s&&je(c,Qt(h),f)},dispose:()=>{try{m?.dispose(),i.disconnect(),d.disconnect(),l.disconnect(),a.disconnect()}catch{}}}),this.attachGroupTap(t,a),i}startMetering(){this._metering=!0,this.attachMasterTap();for(let[t,n]of this._groups)this.attachGroupTap(t,n.output)}stopMetering(){this._metering=!1,this._masterTap?.dispose(),this._masterTap=null;for(let t of this._groupTaps.values())t.dispose();this._groupTaps.clear()}readLevels(){let t={};for(let[n,r]of this._groupTaps)this._groups.get(n)?.isPresent()&&(t[n]=r.read());return{master:this._masterTap?.read()??{l:0,r:0},groups:t}}attachMasterTap(){this._ctx&&this._masterGain&&!this._masterTap&&(this._masterTap=gt(this._ctx,this._busOut??this._masterGain))}attachGroupTap(t,n){this._metering&&this._ctx&&!this._groupTaps.has(t)&&this._groupTaps.set(t,gt(this._ctx,n))}setGroupMuted(t,n){let r=this._groups.get(t);if(r)try{r.muteGain.gain.value=n?0:1}catch(o){y("webAudioTransport.setGroupMuted",o)}}ensureMasterBus(t,n){if(!this._ctx||!this._masterGain||!this._busOut)return;if(this._master){if(this._master.generation===this._playGeneration)return;try{this._master.fx?.reanchor(n),this._master.generation=this._playGeneration}catch(i){y("webAudioTransport.masterReanchor",i)}return}let r=rn(t);if(!r)return;this._masterGain.disconnect(this._busOut);let o=Se(this._ctx,r,this._masterGain,this._busOut,n,gi);this._master={fx:o,generation:this._playGeneration}}resolveDestination(t,n,r,o){if(!this._masterGain)return null;let i={scheduledAt:n,elapsed:r,rate:o},a=this._busDocument===void 0?t.ownerDocument:this._busDocument;if(!a)return this._masterGain;this.ensureMasterBus(a,i);let u=on(t);return u?this.groupInput(u,a,i)??this._masterGain:this._masterGain}handleSourceEnded(t,n,r,o){let i=this._activeSources.indexOf(n);if(i!==-1){this._activeSources.splice(i,1),r.muted=o;try{t.disconnect(),n.fx?.dispose(),n.fades?.node.disconnect(),n.clipGainNode.disconnect(),n.laneNode.disconnect(),n.gainNode.disconnect()}catch{}this._activeSources.length===0&&(this._paused=!0)}}async schedulePlayback(t,n,r,o,i,a,u,s=1,l=Number.POSITIVE_INFINITY,d=r){if(!this._ctx||!this._masterGain||u!==this._playGeneration)return null;try{if(await this.wake(),u!==this._playGeneration)return null;let c=i(),m=At(s),f=D(t),h=m*f,p=this._ctx.createBufferSource();p.buffer=n,p.playbackRate.value=h;let A=le(t),C=Number.isFinite(A)?A:n.duration;t.loop&&C>o&&(p.loop=!0,p.loopStart=o,p.loopEnd=C);let S=this._ctx.createGain();S.gain.value=a;let k=c-r,w=this._ctx.currentTime,me={scheduledAt:w,elapsed:k,rate:m};S.connect(this.resolveDestination(t,w,c,m)??this._masterGain);let g=d-r,{fx:E,laneNode:R,clipGainNode:fe,fades:J}=Jn(this._ctx,t,p,S,me,{from:Math.max(k,g,0),clipDuration:l});if(this._rate=m,this._rateAnchorCtx=w,this._rateAnchorComp=c,!yi(p,{elapsed:k,mediaStart:o,scheduledAt:w,globalRate:m,mediaRate:f,clipDuration:l,headCut:g}))return p.disconnect(),E?.dispose(),J?.node.disconnect(),fe.disconnect(),R.disconnect(),S.disconnect(),null;let Q=t.muted;t.muted=!0,bi(t,Q);let Ie={fx:E,fades:J,el:t,sourceNode:p,sourceKind:"buffer",gainNode:S,laneNode:R,clipGainNode:fe,compositionStart:r,mediaStart:o,scheduledAt:w,priorMuted:Q,priorVolume:t.volume,mediaPlaybackRate:f,bounded:Number.isFinite(l)&&l>0};return this._activeSources.push(Ie),this._paused=!1,p.addEventListener("ended",()=>this.handleSourceEnded(p,Ie,t,Q)),Ie}catch(c){return y("webAudioTransport.schedule",c),null}}releaseRouted(t){let n=this._activeSources.find(r=>r.el===t&&r.sourceKind==="media-element");n&&(this._activeSources.splice(this._activeSources.indexOf(n),1),this.dispose(n,!1),this._handedOver.add(t))}hasHandedOverSources(){return this._activeSources.some(t=>U(t)&&this._handedOver.has(t.el))}setRate(t){let n=At(t);if(n===this._rate)return!1;this._ctx&&!this._paused&&(this._rateAnchorComp=this.getTime(),this._rateAnchorCtx=this._ctx.currentTime),this._rate=n;for(let r of this._activeSources)if(U(r))try{r.sourceNode.playbackRate.value=n*r.mediaPlaybackRate,r.fx?.setRate(n),this._ctx&&!this._paused&&r.fades?.rebook({scheduledAt:this._ctx.currentTime,elapsed:this.getTime()-r.compositionStart,rate:n})}catch(o){y("webAudioTransport.setRate",o)}return this.setBusRate(n),!0}setBusRate(t){let n=[...this._groups.values(),...this._master?[this._master]:[]];for(let r of n)try{r.fx?.setRate(t)}catch(o){y("webAudioTransport.setRate.bus",o)}}hasBoundedActiveSources(){return this._activeSources.some(t=>U(t)&&t.bounded)}stopAll(){for(let t of this._activeSources)this.dispose(t);this._activeSources=[],this.reconnectHandedOver(),this._paused=!0,this._playGeneration+=1,this.rest()}reconnectHandedOver(){for(let t of this._handedOver)try{this._ctx&&this._mediaElementSources.get(t)?.connect(this._ctx.destination)}catch(n){y("webAudioTransport.reconnectHandedOver",n)}this._handedOver.clear()}releaseDetached(){this._activeSources=this._activeSources.filter(t=>t.el.isConnected?!0:(this.dispose(t,!1),!1))}dispose(t,n=!0){t.unfollow?.();try{U(t)&&t.sourceNode.stop(),t.sourceNode.disconnect(),t.fx?.dispose(),t.fades?.node.disconnect(),t.dipNode?.disconnect(),t.clipGainNode.disconnect(),t.laneNode.disconnect(),t.gainNode.disconnect()}catch{}U(t)?t.el.muted=t.priorMuted:(t.el.volume=t.priorVolume,this._ctx&&n&&t.sourceNode.connect(this._ctx.destination))}setVolume(t){this._masterVolume=Math.max(0,Math.min(1,t)),this.applyMasterGain()}setElementVolume(t,n,r=1,o=n){for(let i of this._activeSources)if(i.el===t)try{i.sourceKind==="media-element"&&(i.el.volume=1),i.gainNode.gain.value=T(i.fades?o:n),i.clipGainNode.gain.value=T(r)}catch(a){y("webAudioTransport.setElementVolume",a)}}setMuted(t){this._masterMuted=t,this.applyMasterGain()}applyMasterGain(){this._monitorGain&&(this._monitorGain.gain.value=this._masterMuted?0:this._masterVolume)}ownsClock(){return!this._paused&&this._activeSources.some(U)}ownsElement(t){return!this._paused&&this._activeSources.some(n=>n.el===t&&U(n))}routesElement(t){return!this._paused&&this._activeSources.some(n=>n.el===t)}destroy(){this._fetches.abort(),this._fetches=new AbortController,this.stopAll(),this.stopMetering();for(let t of this._groups.values())t.dispose();if(this._groups.clear(),this._master?.fx?.dispose(),this._master=null,this._bufferCache.clear(),this._failedSrcs.clear(),this._mediaElementSources=new WeakMap,this._playingCaptured.clear(),this._suspendPending=!1,this._restTimer!==null&&H(this._restTimer),this._restTimer=null,this._ctx)try{this._ctx.close()}catch{}this._ctx=null,this._masterGain=null,this._busOut=null,this._monitorGain=null,this._masterVolume=1,this._masterMuted=!1}};function tr(e,t){return O()&&Te(e)&&!Gn(e)&&t.fitsDecodeBudget(e)&&typeof X(e)=="number"&&D(e)===1}var Mi={method:"GET",credentials:"same-origin",redirect:"error"},Ti=250,xi=5e3,wi=["data-audio-group"],nr=["pointerdown","touchend","keydown"],rr=class{constructor(t){this._host=t}_host;_transport=null;_clockTimer=null;_unlock=null;postClaims(){let t=this._host.copies().flatMap(n=>n.claimed&&n.listedKey?[n.listedKey]:[]);this._host.sendControl("set-parent-audio",{clips:t})}play(){if(this._host.getPlaybackRate()!==1)return this.release();let t=this._open();if(!t)return;t.context?.state!=="running"&&(t.context?.resume().catch(()=>{}),this._armUnlock(t)),t.stopAll();let n=t.currentGeneration();for(let r of this._host.copies())this._start(t,r,n)}pause(){this._transport?.stopAll(),this._stopClock()}release(){this.pause();let t=this._host.copies().filter(n=>n.claimed);for(let n of t)n.claimed=!1;t.length>0&&this.postClaims()}setRate(t){t!==1&&this.release()}setVolume(t){this._transport?.setVolume(t)}setMuted(t){this._transport?.setMuted(t)}reset(){this.pause(),this._disarmUnlock()}destroy(){this.reset(),this._transport?.destroy(),this._transport=null}_open(){return this._transport??=new He({fetchInit:Mi,busDocument:null,context:this._host.takeTapContext?.()??void 0}),this._transport.open()?(this._transport.setVolume(this._host.getVolume()),this._transport.setMuted(this._host.getMuted()),this._transport):null}async _start(t,n,r){if(!await Ri(t,n)||r!==t.currentGeneration())return;let o=await t.decodeAudioElement(n.el);if(!o||r!==t.currentGeneration()||this._host.isPaused())return;let i=Number.parseFloat(n.el.getAttribute("data-volume")??"");await t.schedulePlayback(n.el,o,n.start,n.mediaStart,()=>this._time(t),Number.isFinite(i)?i:1,r,1,n.duration)&&(this._claim(n),this._startClock(t))}_claim(t){t.claimed||(t.claimed=!0,t.el.pause(),this.postClaims())}_time(t){let n=t.getTime();return n>=0?n:this._host.getCurrentTime()}_startClock(t){this._postClock(t),this._clockTimer??=setInterval(()=>this._postClock(t),Ti)}_postClock(t){let n=t.getTime();if(n<0)return;let r=performance.timeOrigin+performance.now();this._host.sendControl("audio-clock",{time:n,rate:this._host.getPlaybackRate(),at:r})}_stopClock(){this._clockTimer!==null&&clearInterval(this._clockTimer),this._clockTimer!==null&&this._host.sendControl("audio-clock",{time:null}),this._clockTimer=null}_armUnlock(t){if(this._unlock)return;let n=()=>{this._disarmUnlock(),t.context?.resume().catch(()=>{})};for(let r of nr)document.addEventListener(r,n,{capture:!0});this._unlock=n}_disarmUnlock(){let t=this._unlock;if(t){for(let n of nr)document.removeEventListener(n,t,{capture:!0});this._unlock=null}}};async function Ri(e,t){let{el:n}=t;return!t.listedKey||t.mastered||n.tagName!=="AUDIO"||!Ci(n.src)||wi.some(r=>n.hasAttribute(r))?!1:(n.readyState<HTMLMediaElement.HAVE_METADATA&&await ki(n),await ht(n.src),tr(n,e))}function Ci(e){try{return new URL(e).origin===location.origin}catch{return!1}}function ki(e){return new Promise(t=>{let n=()=>{clearTimeout(r),e.removeEventListener("loadedmetadata",n),e.removeEventListener("error",n),t()},r=setTimeout(n,xi);e.addEventListener("loadedmetadata",n),e.addEventListener("error",n)})}export{rr as ParentAudio};
