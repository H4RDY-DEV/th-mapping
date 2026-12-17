const test=require('node:test'),assert=require('node:assert/strict');
const {assess}=require('../lib/gochip-order-options');
const row=(key,extra={})=>({key,compatible:true,onRequest:false,requires:[],conflicts:[],...extra});
const check=(rows,keys=['stage1','egr_delete'],engineId=416)=>assess({data:{engineId,rows}},416,keys);
test('live rows schema approves explicitly compatible selected keys',()=>assert.equal(check([row('stage1'),row('egr_delete')]).ok,true));
test('rows reject missing, incompatible, on-request, duplicate and wrong engine',()=>{for(const rows of [[row('stage1')],[row('stage1'),row('egr_delete',{compatible:false})],[row('stage1'),row('egr_delete',{onRequest:true})],[row('stage1'),row('stage1'),row('egr_delete')]])assert.equal(check(rows).ok,false);assert.equal(check([row('stage1'),row('egr_delete')],undefined,417).ok,false);});
test('dependencies and conflicts fail closed',()=>{assert.equal(check([row('stage1',{requires:['egr_delete']}),row('egr_delete')]).ok,true);for(const extra of [{requires:['missing']},{conflicts:['egr_delete']},{requires:[{key:'egr_delete'}]},{onRequest:undefined}])assert.equal(check([row('stage1',extra),row('egr_delete')]).ok,false);});
test('rows cannot fall back to legacy approvals',()=>assert.equal(assess({data:{engineId:416,rows:[],compatibleServices:['stage1']}},416,['stage1']).ok,false));
