/* Supplemental reading belongs only to a numbered lesson's mission, not a task, key or grade. */
(function(root){
  "use strict";
  function html(id, card, esc, highlight){
    if(!card) return "";
    const line=(label,text)=>`<p><b>${label}.</b> ${esc(text)}</p>`;
    return `<details class="reading-pilot" data-reading-topic="${esc(id)}">
      <summary>Разобраться подробнее</summary>
      <div class="reading-body">
        ${line("До",card.before)}
        ${line("Нужно знать",card.need)}
        ${line("После",card.after)}
        <pre class="lcode reading-code" aria-label="Пример Swift"><code>${highlight(card.code)}</code></pre>
        <div><p><b>Что напечатает программа</b></p><pre class="reading-output" aria-label="Вывод примера"><code>${esc(card.output.join("\n"))}</code></pre></div>
        ${line("Почему",card.why)}
        <section class="reading-sources" aria-label="Что почитать">
          <p><b>Что почитать</b> · на английском, бесплатно</p>
          <p>Необязательно. Откроется в новой вкладке; для внешних ссылок нужен интернет.</p>
          <ul>${card.sources.map(x=>`<li><a href="${esc(x.url)}" target="_blank" rel="noopener noreferrer" hreflang="en">${esc(x.title)} <span aria-hidden="true">↗</span></a>
            <p>${esc(x.read)}</p></li>`).join("")}</ul>
        </section>
      </div>
    </details>`;
  }
  const api=Object.freeze({html});
  if(typeof module!=="undefined"&&module.exports)module.exports=api; else root.SynReading=api;
})(typeof self!=="undefined"?self:this);
