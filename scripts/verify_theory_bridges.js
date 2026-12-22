'use strict';
// Compile the examples read by the learner, not separate copies of the displayed code.
const assert=require('node:assert/strict');
const fs=require('node:fs'), os=require('node:os'), path=require('node:path');
const {execFileSync}=require('node:child_process');

const root=path.resolve(__dirname,'..');
const mac=process.argv.includes('--ios');
const swift=process.env.SWIFTC || (mac ? command('xcrun',['--find','swiftc']).trim() : 'swiftc');
// Calling Xcode's swiftc directly does not set the host SDK as the xcrun shim does.
const hostSDK=mac ? ['-sdk',command('xcrun',['--sdk','macosx','--show-sdk-path']).trim()] : [];
function command(bin,args){
  try {return execFileSync(bin,args,{encoding:'utf8',timeout:45000});}
  catch(error){
    process.stderr.write(error.stderr||'');
    throw error;
  }
}
function example(lesson,heading,select=()=>true){
  const text=fs.readFileSync(path.join(root,'content','lessons',lesson+'.md'),'utf8');
  const sections=text.split(/^#{1,2} /m).filter(s=>s.startsWith(heading+'\n'));
  assert.equal(sections.length,1,heading);
  const examples=[...sections[0].matchAll(/^```swift[ \t]*\n([\s\S]*?)^```[ \t]*$/gm)]
    .map(m=>m[1].trim()).filter(select);
  assert.equal(examples.length,1,heading);
  return examples[0];
}
function run(dir,name,source){
  const file=path.join(dir,name+'.swift'), target=path.join(dir,name);
  fs.writeFileSync(file,source+'\n');
  command(swift,[...hostSDK,'-swift-version','5',file,'-o',target]);
  return command(target,[]).trim().split('\n');
}
const dir=fs.mkdtempSync(path.join(os.tmpdir(),'synapso-theory-bridges-'));
try{
  require('./verify_collections_reading').verify(run,dir,root);
  const awaitHeading='Почему экран может подождать, не зависая';
  const loader=example('uilife',awaitHeading,s=>s.startsWith('enum SummaryError:'));
  const standalone=example('uilife',awaitHeading,s=>s.startsWith('let loader = SummaryLoader()'));
  const data=example('uilife','Пишем в лоб: строки по номерам',s=>s.startsWith('struct Episode: Identifiable'));
  const appear=example('uilife','onAppear — это не init');
  const attached=example('uilife','.task: загрузка относится к экрану');
  const screen=example('uilife','Собираем экран эпизода');
  const flatten=s=>s.split('\n').map(l=>l.trim()).join(' ');
  assert(flatten(screen).includes(flatten(attached)),'the finished screen must use the shown .task');

  const result=run(dir,'load',loader+'\n'+[
    'let loader = SummaryLoader()',
    'let twelve = try await loader.summary(for: 12)',
    'let next = try await loader.summary(for: 17)',
    'print(twelve)', 'print(next)',
    'let failure = try? await loader.summary(for: 0)',
    'print(failure == nil)',
    'let stopped = Task {',
    '    withUnsafeCurrentTask { $0?.cancel() }',
    '    let text = try? await loader.summary(for: 12)',
    '    return Task.isCancelled && text == nil',
    '}',
    'print(await stopped.value)'
  ].join('\n'));
  assert.deepEqual(result,['Описание эпизода 12','Описание эпизода 17','true','true']);
  console.log('Theory bridge: displayed loader success, changed input, error as nil, cooperative cancellation');
  const missing=standalone.replace('.summary(for: 12)','.summary(for: 0)');
  assert.notEqual(missing,standalone);
  assert.deepEqual(run(dir,'load_shown',loader+'\n'+standalone),['Описание эпизода 12']);
  assert.deepEqual(run(dir,'load_shown_missing',loader+'\n'+missing),['Нет описания']);
  console.log('Theory bridge: displayed standalone Swift block prints the description and fallback');

  const counter=example('feature','Один склад, один владелец изменений');
  assert.equal(counter.split('let desk = StockDesk(1)').length,2);
  assert.deepEqual(run(dir,'stock_one',counter),['true','false','0']);
  assert.deepEqual(run(dir,'stock_two',counter.replace('StockDesk(1)','StockDesk(2)')),['true','true','0']);
  const actor=counter.split('let desk = StockDesk(1)')[0];
  const concurrent=run(dir,'stock_concurrent',actor+[
    'let desk = StockDesk(1)',
    'async let a = desk.claim()',
    'async let b = desk.claim()',
    'let result = await (a, b)',
    'print([result.0, result.1].filter { $0 }.count)',
    'print(await desk.read())'
  ].join('\n'));
  assert.deepEqual(concurrent,['1','0']); // no assumption about which caller runs first
  console.log('Theory bridge: displayed actor, changed stock and two concurrent callers');

  if(mac){
    const sdk=command('xcrun',['--sdk','iphonesimulator','--show-sdk-path']).trim();
    const arch=process.arch==='arm64'?'arm64':'x86_64';
    const file=path.join(dir,'EpisodeExamples.swift');
    fs.writeFileSync(file,[
      'import SwiftUI',data,loader,screen,
      'struct ManualEpisodeRequest: View {',
      '    let episode: Episode',
      '    @State private var summary: String?',
      '    private let loader = SummaryLoader()',
      '    var body: some View { Text(summary ?? "Загрузка…")',
      appear,'    }','}'
    ].join('\n'));
    command(swift,['-swift-version','5','-target',arch+'-apple-ios17.0-simulator','-sdk',sdk,'-typecheck',file]);
    console.log('Theory bridge: displayed .onAppear and .task type-check using the iOS simulator SDK');
  }else{
    console.log('SwiftUI type-check requires --ios and the Apple iOS simulator SDK (CI).');
  }
}finally{fs.rmSync(dir,{recursive:true,force:true});}
