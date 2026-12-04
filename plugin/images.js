"use strict";
(() => {
  const open=document.getElementById("image-open"),dialog=document.getElementById("image-dialog"),prompt=document.getElementById("image-prompt"),status=document.getElementById("image-status"),generate=document.getElementById("image-generate"),preview=document.getElementById("image-preview"),download=document.getElementById("image-save");
  let pending=false;
  const call=input=>window.kai.call("assistant.images",input);
  const show=value=>{if(!value)return;preview.src=value.dataUri;preview.alt=value.prompt;preview.hidden=false;download.href=value.dataUri;download.download=`kai-${value.id}.png`;download.hidden=false;};
  const source=document.getElementById("image-source");
  const load=async()=>{
    status.textContent="Checking image availability…";generate.disabled=true;
    try{const result=await call({action:"status"});pending=!!result.pending;prompt.value=result.pending?.prompt||"";prompt.disabled=pending;show(result.last);generate.textContent=pending?"Recover saved image":"Generate image";generate.disabled=!pending&&!result.models?.some(m=>m.available);status.textContent=generate.disabled?"Image generation is currently unavailable.":"17.5 credits per image. Free credits first, then membership and purchased credits.";}
    catch(error){status.textContent=error.message;}
  };
  open.addEventListener("click",async()=>{dialog.showModal();if(source?.value!=="local")await load();});
  source?.addEventListener("change",async()=>{if(source.value==="network")await load();});
  document.getElementById("image-close").addEventListener("click",()=>dialog.close());
  document.getElementById("image-new").addEventListener("click",async()=>{
    if(pending&&!await window.kai.dialogs.confirm("Clear this saved request? Recover it first if the connection was interrupted. Starting another request can generate another billable image."))return;
    await call({action:"clear"});pending=false;prompt.disabled=false;prompt.value="";generate.textContent="Generate image";generate.disabled=false;
  });
  document.getElementById("image-form").addEventListener("submit",async event=>{
    event.preventDefault();if(!pending&&!prompt.value.trim())return;generate.disabled=true;prompt.disabled=true;status.textContent="Generating your image…";
    try{show(await call({action:"generate",prompt:prompt.value}));pending=false;prompt.disabled=false;status.textContent="Image ready · 17.5 credits";generate.textContent="Generate image";window.dispatchEvent(new Event("kai-network-account-changed"));}
    catch(error){pending=true;generate.textContent="Recover saved image";status.textContent=error.message;}
    finally{generate.disabled=false;}
  });
})();
