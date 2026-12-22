'use strict';
// Compile the actual published examples and independent inputs; don't execute learner code.
const fs=require('node:fs'),path=require('node:path');
const assert=require('node:assert/strict');

function verify(run, dir, root){
  const blocks=new Map();
  for(const name of ['coll','coll-self-check']){
    const source=fs.readFileSync(path.join(root,'content','deep-reading',name+'.md'),'utf8');
    const matches=[...source.matchAll(/^<!--qa:([A-Z0-9]+)-->\n\x60{3}swift\n([\s\S]*?)^\x60{3}$/gm)];
    assert.equal(matches.length,(source.match(/^\x60{3}swift$/gm)||[]).length,name+': label every runnable block');
    for(const [,id,code] of matches){
      assert(!blocks.has(id),'duplicate collection example: '+id);
      blocks.set(id,code.trim());
    }
  }
  const starter={
    A1:['C','4','G'],
    A2:['Нет первой записи','Нет последней записи','Такой позиции нет'],
    A3:['["K", "C", "K", "G", "C"]','["K", "G", "C", "K", "G"]','["K", "G", "K", "G"]','["K", "K", "G"]'],
    A4:['true','0','Не найден'], A5:['["A", "B", "C"]','["C", "A", "B"]'],
    PA0:['["D", "S", "Q"]'], B1:['0 ₽','Цена неизвестна'], B2:['0','4','650','4','490','2'],
    B3:['3','1'], B4:['C','Центр'], B5:['320 ₽'], PB0:['3','30'], C:['1','true','false','false'],
    PC0:['2','true'], D:['Товар: G','Цена: 0 ₽','В избранном: нет'],
    E:['["K", "C", "K", "G"]','["K", "C", "K", "G", "K"]'], F:['4','5','5'],
    PA:['3','T'], PB:['Цена неизвестна'], PC:['2','false'], KEY:['Код: C','Размер неизвестен','Офлайн: да']
  };
  assert.deepEqual([...blocks.keys()].sort(),Object.keys(starter).sort());
  let checked=0;
  function check(name,code,out){
    assert.deepEqual(run(dir,'collections_'+name,code),out,name);
    checked++;
  }
  function variant(id,name,old,replacement,output){
    const base=blocks.get(id);
    assert.equal(base.split(old).length,2,name+': one intended substitution');
    check(name,base.replace(old,replacement),output);
  }
  for(const [id,output] of Object.entries(starter))check(id,blocks.get(id),output);
  variant('PA0','insert','edited[1] = "S"','edited.insert("S", at: 1)',['["D", "S", "L", "Q"]']);
  variant('PA','new_event','history.append("T")','history.append("N")',['3','N']);
  variant('PB0','replace_discount','discounts["S"]','discounts["L"]',['2','10']);
  variant('PB','known_price','let code = "W"','let code = "P"',['70 ₽']);
  variant('PB','known_free','let code = "W"','let code = "R"',['0 ₽']);
  variant('B5','missing_nested','recentCodes[2]','recentCodes[1]',['Цена неизвестна']);
  variant('PC0','remove','saved.insert("J")','saved.remove("K")',['0','false']);
  variant('PC','known_membership','saved.contains("Z")','saved.contains("A")',['2','true']);
  const history='let history = ["K", "C", "K", "G"]';
  variant('D','favorite',history,'let history = ["K", "C", "K", "C"]',['Товар: C','Цена: 800 ₽','В избранном: да']);
  variant('D','unknown',history,'let history = ["K", "C", "K", "X"]',['Товар: X','Цена неизвестна','В избранном: нет']);
  variant('D','nothing',history,'let history: [String] = []',['Пока ничего не добавили']);
  const opened='let opened = ["A", "B", "A", "C"]';
  variant('KEY','empty_file',opened,'let opened = ["C", "B"]',['Код: B','Размер: 0 КБ','Офлайн: нет']);
  variant('KEY','no_metadata',opened,'let opened = ["C", "D"]',['Код: D','Размер неизвестен','Офлайн: нет']);
  variant('KEY','empty_history',opened,'let opened: [String] = []',['Файлы ещё не открывали']);
  variant('KEY','different_flag','let savedOffline: Set<String> = ["A", "C"]','let savedOffline: Set<String> = ["A"]',['Код: C','Размер неизвестен','Офлайн: нет']);
  console.log('Collections chapter: '+checked+' exact Swift runs (authored examples, exercises, changed inputs).');
}
module.exports={verify};
