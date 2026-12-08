'use strict';
const ECUDefinitions=(()=>{
const families=[/\bMED[ ._-]*9[ ._-]*1\b/gi,/\bME7(?:[._]\d+)*\b/gi,/\bEDC(?:15|16|17)(?:C[P]?\d{1,3}|U\d{1,3})?\b/gi,/\bMED17(?:[._]\d+)*\b/gi];
function markers(bytes){const s=new TextDecoder('latin1').decode(bytes);return {families:[...new Set(families.flatMap(p=>s.match(p)||[]))],bosch:[...new Set(s.match(/\b(?:0261[A-Z0-9]\d{5}|0281\d{6}|1037\d{6})\b/g)||[])],oem:[...new Set(s.match(/\b(?:1K0|8P0|06F|03G|03L|04L|06J|06K)[ -]?907[ -]?\d{3}[ -]?[A-Z]{0,2}\b/gi)||[])]};}
function validate(p,size){if(!p||p.schema!==1||!/^([a-f0-9]{64})$/i.test(p.sha256)||p.size!==size||!Array.isArray(p.maps)||p.maps.length>5000||typeof p.source!=='string'||!p.source.trim())throw Error('Invalid definition profile or file size mismatch');for(const m of p.maps){if(!m||typeof m.name!=='string'||!m.name.trim()||!Number.isSafeInteger(m.offset)||m.offset<0||![8,16,32].includes(m.bits)||![m.x,m.y].every(n=>Number.isInteger(n)&&n>=1&&n<=128)||m.offset+m.x*m.y*m.bits/8>size||typeof m.little!=='boolean'||typeof m.signed!=='boolean'||!Number.isFinite(m.factor)||!m.factor||!Number.isFinite(m.add)||typeof m.units!=='string')throw Error('Invalid map definition: '+(m?.name||'unnamed'));}return p;}
async function hash(a){return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',a)),b=>b.toString(16).padStart(2,'0')).join('');}
async function match(a,p){validate(p,a.length);if(await hash(a)!==p.sha256.toLowerCase())throw Error('SHA-256 mismatch: profile does not match this exact binary');return p.maps.map(m=>({...m,verified:false,source:p.source,match:'exact binary; user-supplied definition'}));}
return {markers,validate,hash,match};})();
if(typeof module!=='undefined')module.exports=ECUDefinitions;
