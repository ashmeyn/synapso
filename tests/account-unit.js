'use strict';
// Exercise the allowlist/journal, the real pinned SDK with fake HTTP, and SQL/RLS on a local WASM Postgres.
const {spawnSync}=require('node:child_process'),path=require('node:path');
const root=path.resolve(__dirname,'..');
function invoked(args){return spawnSync(process.execPath,args,{encoding:'utf8',cwd:root,timeout:60000,maxBuffer:160000});}
function run(){
  const summary={name:'account-unit',passed:0,failed:[],warnings:[]};
  const js=invoked(['--test','--test-reporter=tap','tests/account-state.unit.js','tests/account-provider.unit.js']);
  if(js.status===0)summary.passed+=Number(js.stdout.match(/^# pass (\d+)/m)?.[1]||0);
  else summary.failed.push('Client/SDK assertions failed: '+(js.stdout+' '+js.stderr).slice(-1800));
  const pg=invoked(['supabase/tests/run-local.mjs']);
  if(pg.status===0&&pg.stdout.includes('assertions passed'))summary.passed++;
  else summary.failed.push('PostgreSQL assertions failed: '+(pg.stdout+' '+pg.stderr).slice(-1800));
  return summary;
}
module.exports={run};
