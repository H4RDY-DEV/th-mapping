function inspect(buf){
 if(buf.length<4096||buf.length>16777216||buf.every(x=>x===0)||buf.every(x=>x===255)||/^(PK\x03\x04|%PDF|\x89PNG|GIF8|MZ)/.test(buf.toString('latin1',0,8)))return {status:'invalid',message:'File does not resemble a supported raw ECU binary.'};
 const texts=[buf.toString('latin1'),buf.toString('utf16le'),buf.subarray(1).toString('utf16le')];
 const matches=new Set(), evidence=new Set();
 for(const text of texts){for(const m of text.matchAll(/(?:MED[ _.-]*9[ _.-]*1(?!\d)|MED17(?:\.\d+)*|ME7(?:\.\d+)*|EDC(?:15|16|17)[A-Z0-9]*|MG1[A-Z0-9]*|MD1[A-Z0-9]*|SIMOS\s*\d+(?:\.\d+)*)/gi)){let s=m[0].toUpperCase().replace(/\s/g,'');if(/^MED[ _.-]*9[ _.-]*1$/.test(s))s='MED9.1';matches.add(s);evidence.add(m[0]);}
 // VAG MED9.1 software part-number families: indicative, not unique hardware fingerprints.
 for(const m of text.matchAll(/(?:1K0|8P0|8J0|06F|3C0)[ -]?907[ -]?(?:115|711)[ -]?[A-Z]{0,2}(?![0-9])/gi)){matches.add('MED9.1');evidence.add(m[0]);}}
 const known=matches.size===1;return {status:'review',controller:known?[...matches][0]:'Unknown – engineer review',confidence:known?'unverified binary identifier':'unknown',message:known?'Possible ECU match from binary identifiers; engineer verification required.':'ECU not uniquely identified; engineer verification required.',markers:[...evidence]};
}module.exports={inspect};
