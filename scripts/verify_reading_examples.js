'use strict';
// Run only the ten authored reading examples included in the repository; never a learner submission.
const assert=require('node:assert/strict');
const fs=require('node:fs'),path=require('node:path'),os=require('node:os');
const {execFileSync}=require('node:child_process');
const cards=JSON.parse(fs.readFileSync(path.join(__dirname,'..','content','reading-pilot.json'),'utf8'));
const run=(bin,args)=>execFileSync(bin,args,{encoding:'utf8',timeout:45000,stdio:['ignore','pipe','pipe']});
const mac=process.argv.includes('--mac');
const swift=process.env.SWIFTC || (mac ? run('xcrun',['--find','swiftc']).trim() : 'swiftc');
const sdk=mac ? ['-sdk',run('xcrun',['--sdk','macosx','--show-sdk-path']).trim()] : [];
const directory=fs.mkdtempSync(path.join(os.tmpdir(),'synapso-reading-'));
try {
  assert.equal(Object.keys(cards).length,10);
  for(const [id,card] of Object.entries(cards)) {
    assert.match(id,/^[a-z]+$/);
    const source=path.join(directory,id+'.swift'), binary=path.join(directory,id);
    fs.writeFileSync(source,card.code+'\n');
    run(swift,[...sdk,'-swift-version','5',source,'-o',binary]);
    assert.equal(run(binary,[]),card.output.join('\n')+'\n','reading example '+id);
    console.log(id+' · exact console lines');
  }
  console.log('Authored reading examples: 10/10');
} catch(error){
  if(error.stderr)process.stderr.write(error.stderr);
  throw error;
} finally {fs.rmSync(directory,{recursive:true,force:true});}
