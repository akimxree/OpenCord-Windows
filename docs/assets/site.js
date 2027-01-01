(() => {
  const ru=document.documentElement.lang==='ru';
  const words=ru?{copied:'Скопировано',success:'Адрес скопирован.',error:'Не удалось скопировать. Выделите адрес вручную.'}:{copied:'Copied',success:'Address copied.',error:'Could not copy. Select the address manually.'};
  const status=document.getElementById('copy-status');let statusGeneration=0;
  for(const button of document.querySelectorAll('.copy-btn[data-copy]')){
    const label=button.textContent;let timer;
    button.addEventListener('click',async()=>{
      const value=button.dataset.copy||'';if(!value)return;clearTimeout(timer);const gen=++statusGeneration;
      try{if(!navigator.clipboard?.writeText)throw Error('Clipboard unavailable');await navigator.clipboard.writeText(value);}catch{
        const field=document.createElement('textarea');field.value=value;field.readOnly=true;field.style.cssText='position:fixed;left:-9999px';document.body.append(field);field.select();let ok=false;try{ok=document.execCommand('copy');}catch{}field.remove();button.focus();
        if(!ok){if(status&&gen===statusGeneration){status.dataset.error='true';status.textContent=words.error;}return;}
      }
      button.textContent=words.copied;button.classList.add('is-copied');if(status&&gen===statusGeneration){status.dataset.error='false';status.textContent=words.success;}
      timer=setTimeout(()=>{button.textContent=label;button.classList.remove('is-copied');if(status&&gen===statusGeneration)status.textContent='';},1600);
    });
  }
})();
