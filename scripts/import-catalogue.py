import json,os,sys,urllib.request,collections
x=json.load(open(sys.argv[1])); rows=[]; indexes={}; ambiguous=set()
for kind,parent in [('makes',None),('models','make_id'),('generations','model_id'),('engines','generation_id')]:
 d={}; counts=collections.Counter(r['id'] for r in x[kind]);
 for r in x[kind]:
  if counts[r['id']]>1:
   if kind=='generations' and r['id']==332 and r['model_id']==174: pass
   elif kind=='engines' and r.get('generation_id')==332: pass
   else: continue
   ambiguous.add(r['id']) if kind=='engines' else None
  if parent and r[parent] not in indexes: continue
  d[r['id']]=r
 indexes=d
 for r in d.values():
  data=dict(r)
  if kind=='engines': data['autoEligible']=counts[r['id']]==1
  rows.append(dict(kind=kind,id=r['id'],parent=r.get(parent) if parent else None,data=data))
 print(kind,len(d),flush=True)
url=os.environ['SUPABASE_URL'].rstrip('/')+'/rest/v1/th_catalogue?on_conflict=kind,id'; key=os.environ['SUPABASE_SERVICE_ROLE_KEY']
for i in range(0,len(rows),200):
 req=urllib.request.Request(url,json.dumps(rows[i:i+200]).encode(),{'apikey':key,'Authorization':'Bearer '+key,'Content-Type':'application/json','Prefer':'resolution=merge-duplicates,return=minimal'},method='POST')
 with urllib.request.urlopen(req,timeout=60): pass
 print(min(i+200,len(rows)), '/',len(rows),flush=True)
