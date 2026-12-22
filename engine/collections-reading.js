/* Topic 2 only. The optional reading and self-checks neither own nor write course state. */
function collectionsReadingLink(id){
  return id === "coll" ? '<details class="reading-pilot" data-reading-topic="coll"><summary>Разобраться подробнее</summary><div class="reading-body"></div></details>' : "";
}
function collectionsReadingHTML(items,esc,hl){
  return items.map(n=>{
    switch(n.t){
      case "p": return "<p>"+n.html+"</p>";
      case "heading": return '<h4>'+n.title+'</h4>';
      case "section": return '<details class="reading-section" data-reading-level="'+n.rank+'"><summary>'+n.title+'</summary><div class="reading-section-body">'+collectionsReadingHTML(n.body,esc,hl)+'</div></details>';
      case "swift": return '<pre class="lcode" tabindex="0" aria-label="Фрагмент Swift"><code>'+hl(n.text)+'</code></pre>';
      case "text": return '<pre class="reading-output" aria-label="Вывод примера">'+esc(n.text)+'</pre>';
      case "list": {
        const tag=n.start?"ol":"ul";
        return '<'+tag+(n.start?' start="'+n.start+'"':'')+'>'+n.items.map(x=>'<li>'+x+'</li>').join("")+'</'+tag+'>';
      }
      case "table": return '<div class="reading-table" role="region" aria-label="Таблица примера" tabindex="0"><table><thead><tr>'+n.head.map(s=>'<th scope="col">'+s+'</th>').join("")+'</tr></thead><tbody>'+n.rows.map(row=>'<tr>'+row.map(s=>'<td>'+s+'</td>').join("")+'</tr>').join("")+'</tbody></table></div>';
      case "review": return '<div class="reading-review"><button class="ghostbtn" type="button" data-reading-review="'+n.key+'" aria-expanded="false" aria-controls="reading-answer-'+n.key+'">Сверить после попытки</button><div class="reading-answer" id="reading-answer-'+n.key+'" hidden></div></div>';
      default: return "";
    }
  }).join("");
}
function closeCollectionsReading(){
  const item=document.querySelector('[data-reading-topic="coll"]');
  if(item && item.open){
    item.open=false;
    item.querySelector(".reading-body").replaceChildren();
  }
}
function initCollectionsReading(pane,{content,canRead,goPractice,esc,hl}){
  const selector='[data-reading-topic="coll"]';
  const practice='<button class="ghostbtn" type="button" data-reading-practice>К обычной практике</button>';
  pane.addEventListener("toggle",e=>{
    const item=e.target;
    if(!item.matches?.(selector)) return;
    const body=item.querySelector(".reading-body");
    if(!item.open || !canRead()){
      body.replaceChildren();
      if(item.open) item.open=false;
      return;
    }
    body.innerHTML='<header><h3>Array, Dictionary и Set</h3></header>'+practice+
      collectionsReadingHTML(content.chapter,esc,hl)+practice;
  },true);
  pane.addEventListener("click",e=>{
    const item=e.target.closest?.(selector);
    if(!item || !item.open || !canRead()) return;
    if(e.target.closest("[data-reading-practice]")){
      goPractice();
      return;
    }
    const button=e.target.closest("[data-reading-review]");
    if(!button) return;
    const answer=button.nextElementSibling;
    const show=answer.hidden;
    answer.hidden=!show;
    answer.innerHTML=show?collectionsReadingHTML(content.reviews[button.dataset.readingReview],esc,hl):"";
    button.setAttribute("aria-expanded",String(show));
    button.textContent=show?"Скрыть разбор":"Сверить после попытки";
  });
}
