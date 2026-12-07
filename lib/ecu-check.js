const crypto=require('node:crypto');
// Size hints follow the approach in the supplied DaVinci HTML; never treat size as identification.
const sizeHints={524288:'EDC15',1048576:'EDC16',2097152:'EDC17',3145728:'DCM3.5',4194304:'SID',8388608:'Denso'};
function inspect(buf){
 if(buf.length<4096||buf.length>16777216||buf.every(x=>x===0)||buf.every(x=>x===255)||/^(PK\x03\x04|%PDF|\x89PNG|GIF8|MZ)/.test(buf.toString('latin1',0,8)))return {status:'invalid',message:'File does not resemble a supported raw ECU binary.'};
 const texts=[buf.toString('latin1'),buf.toString('utf16le'),buf.subarray(1).toString('utf16le')];
 const families=new Map(), markers=new Set(), hardware=new Set(), software=new Set(), oem=new Set();
 function add(f,m){if(!families.has(f))families.set(f,new Set());families.get(f).add(m);markers.add(m);}
 for(const t of texts){
 for(const m of t.matchAll(/(?:MED[ ._-]*9[ ._-]*1(?!\d)|MED17(?:[._]\d+)*|ME7(?:[._]\d+)*|EDC(?:15|16|17)(?:C[P]?\d{1,3}|U\d{1,3})?|M[GD]1(?:CS|CP|CE)?\d{0,3}|SIMOS[ ._-]*\d+(?:[._]\d+)*|DCM[ ._-]*[367](?:[._]\d+)?|SID[ ._-]*\d{3}|PCR[ ._-]*2[ ._-]*1|MEVD17(?:[._]\d+)*|MEVD?9(?:[._]\d+)*|MJD[ ._-]*[689][A-Z0-9]{0,4})/gi)){
 let s=m[0].toUpperCase().replace(/[ _-]/g,'');if(/^MED9\.?1$/.test(s))s='MED9.1';if(/^PCR2\.?1$/.test(s))s='PCR2.1';add(s,m[0]);}
 for(const m of t.matchAll(/(?:1K0|8P0|8J0|06F|3C0|03G|03L|04L|06J|06K|06H|8V0|5G0)[ -]?907[ -]?\d{3}[ -]?[A-Z]{0,2}(?!\d)/gi))oem.add(m[0].toUpperCase().replace(/ /g,''));
 for(const m of t.matchAll(/(?:0261[A-Z0-9]\d{5}|0281\d{6})/g))hardware.add(m[0]);
 for(const m of t.matchAll(/1037\d{6}/g))software.add(m[0]);
 }
 // A generic family marker and its more specific variant are compatible.
 const names=[...families.keys()].filter(a=>![...families.keys()].some(b=>b!==a&&b.startsWith(a)&&/^[.0-9CPU]/.test(b.slice(a.length))));
 const known=names.length===1;
 const matched=[...new Set([...markers,...oem,...hardware])].slice(0,20);
 const markerResult=!known&&matched.length>0;
 const controller=known?names[0]:markerResult?'Markers: '+matched.join(', '):'Unknown';
 let crc=0xffffffff,sum=0,xor=0;const table=Uint32Array.from({length:256},(_,i)=>{for(let j=0;j<8;j++)i=(i>>>1)^((i&1)?0xedb88320:0);return i;});
 for(const b of buf){crc=(crc>>>8)^table[(crc^b)&255];sum=(sum+b)>>>0;xor^=b;}
 const hex=(n,w)=>n.toString(16).toUpperCase().padStart(w,'0');
 return {status:'review',controller,confidence:known?'signature match':markerResult?'marker match':'unknown',message:known?'':markerResult?'Identification markers matched; ECU family not confirmed.':'No identification markers found.',markers:matched,manufacturer:known&&/^(MED|ME|EDC|MG1|MD1)/.test(controller)?'Bosch':null,hardware:[...hardware].slice(0,8),software:[...software].slice(0,8),oem:[...oem].slice(0,8),size:buf.length,sizeHint:known?null:sizeHints[buf.length]||null,header:buf.subarray(0,32).toString('hex').match(/../g).join(' ').toUpperCase(),crc32:hex((crc^0xffffffff)>>>0,8),sum32:hex(sum,8),xor:hex(xor,2),sha256:crypto.createHash('sha256').update(buf).digest('hex'),md5:crypto.createHash('md5').update(buf).digest('hex')};
}
module.exports={inspect};
