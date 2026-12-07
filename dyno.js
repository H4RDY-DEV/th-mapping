let stage=1;
function dynoGraph(base,power,stockNm,torque,diesel){
 const rpm=diesel?[1000,1500,2000,2500,3000,3500,4000,4500]:[1000,2000,3000,4000,5000,6000,7000];
 const ps=diesel?[.12,.28,.49,.68,.85,.96,1,.82]:[.10,.26,.48,.68,.86,1,.91];
 const ts=diesel?[.35,.72,1,.98,.89,.76,.63,.46]:[.38,.70,.95,1,.94,.82,.65];
 const pm=Math.ceil(Math.max(base,power)/100)*100,tm=Math.ceil(Math.max(stockNm,torque)/100)*100;
 const x=i=>58+i*484/(rpm.length-1),y=(v,max)=>220-v/max*180;
 const grid=Array.from({length:5},(_,i)=>`<line x1="58" x2="542" y1="${y(i,4)}" y2="${y(i,4)}" stroke="#26364c"/><text x="48" y="${y(i,4)+4}" text-anchor="end">${pm*i/4}</text><text x="552" y="${y(i,4)+4}">${tm*i/4}</text>`).join('');
 const ticks=rpm.map((v,i)=>`<line x1="${x(i)}" x2="${x(i)}" y1="40" y2="220" stroke="#26364c" opacity=".5"/><text x="${x(i)}" y="240" text-anchor="middle">${v}</text>`).join('');
 const line=(shape,peak,max,color,dash)=>`<path d="${shape.map((v,i)=>`${i?'L':'M'} ${x(i)} ${y(v*peak,max)}`).join(' ')}" fill="none" stroke="${color}" stroke-width="2.5" stroke-dasharray="${dash}" stroke-linejoin="round" stroke-linecap="round"/>`;
 return `<article class="dyno combined"><div class="dyno-head"><h3>Power &amp; torque</h3><span class="dyno-gain">+${power-base} BHP &nbsp; / &nbsp; +${torque-stockNm} Nm</span></div><div class="combined-legend"><span><i></i>Stock ${base} BHP</span><span class="tuned"><i></i>Stage ${stage}: ${power} BHP</span><span class="torque"><i></i>Stock ${stockNm} Nm</span><span class="torque tuned"><i></i>Stage ${stage}: ${torque} Nm</span></div><svg viewBox="0 0 600 270" role="img" aria-label="Illustrative combined power and torque graph, stock ${base} BHP and ${stockNm} Nm, stage ${stage} ${power} BHP and ${torque} Nm"><g fill="#a8b9cf" font-size="12">${grid}${ticks}<text x="58" y="24">BHP</text><text x="542" y="24" text-anchor="end">Nm</text><text x="300" y="263" text-anchor="middle">Engine speed (RPM)</text></g>${line(ps,base,pm,'#9aa9bb','none')}${line(ps,power,pm,'#369aff','none')}${line(ts,stockNm,tm,'#9aa9bb','7 5')}${line(ts,torque,tm,'#369aff','7 5')}</svg></article>`;
}
