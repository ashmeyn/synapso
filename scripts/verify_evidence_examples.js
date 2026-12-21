'use strict';
// Compile only examples authored in the repository. No learner input reaches this script.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const root=path.resolve(__dirname,'..','content');
const json=file=>JSON.parse(fs.readFileSync(path.join(root,file),'utf8'));
const run=(bin,args)=>execFileSync(bin,args,{encoding:'utf8',timeout:45000,stdio:['ignore','pipe','pipe']});
const mac=process.argv.includes('--mac');
const swift=process.env.SWIFTC || (mac ? run('xcrun',['--find','swiftc']).trim() : 'swiftc');
const sdk=mac ? ['-sdk',run('xcrun',['--sdk','macosx','--show-sdk-path']).trim()] : [];
const pilot=json('evidence-pilot.json'), cases=Object.values(pilot.skills).flatMap(s=>s.cases).concat(pilot.oral);
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synapso-evidence-'));
try {
  assert.equal(cases.length,9);
  for(const c of cases){
    let source=c.code;
    if(c.source){
      const [topic,step]=c.source.split('/');
      assert(['opt','coll'].includes(topic) && step==='s1');
      source=json('steps/'+topic+'.json').find(row=>row.id===step).code;
    }
    const expected=c.outputs.map(([,v])=>String(v));
    if(c.type){
      assert.match(c.type[0],/^[A-Za-z_]\w*$/);
      source+='\nprint(String(describing: type(of: '+c.type[0]+')))';
      expected.push(c.type[1]);
    }
    const file=path.join(dir,c.id+'.swift'), target=path.join(dir,c.id);
    fs.writeFileSync(file,source+'\n');
    run(swift,[...sdk,'-swift-version','5',file,'-o',target]);
    assert.equal(run(target,[]),expected.join('\n')+'\n',c.id);
    console.log(c.id+' · exact console lines'+(c.type?' and runtime type':''));
  }
  console.log('Authored evidence examples: '+cases.length+'/'+cases.length);
} catch(error){
  if(error.stderr) process.stderr.write(error.stderr);
  throw error;
} finally {fs.rmSync(dir,{recursive:true,force:true});}
