"use strict";
const fs=require("node:fs"),path=require("node:path"),crypto=require("node:crypto");
function createImages(api) {
  const file=path.join(api.plugin.dataDir,"images.enc");let state={pending:null,last:null},loaded=false,busy=false;
  const protectedStorage=()=>api.secrets.isEncryptionAvailable() && api.secrets.getSelectedStorageBackend?.()!=="basic_text";
  function load(){
    if(loaded)return;
    if(fs.existsSync(file)) {
      if(!protectedStorage())throw Error("Unlock protected storage to recover your saved images.");
      const st=fs.lstatSync(file);if(!st.isFile()||st.isSymbolicLink()||st.size>12*1024*1024)throw Error("Saved image data is unreadable; it has been preserved.");
      state=JSON.parse(api.secrets.decryptString(fs.readFileSync(file)));
      if(!state || typeof state!=="object" || !("pending" in state) || !("last" in state))throw Error("Saved image data is unreadable; it has been preserved.");
    }
    loaded=true;
  }
  function save(){
    if(!protectedStorage())return;
    const temp=file+".tmp",bytes=api.secrets.encryptString(JSON.stringify(state));
    const fd=fs.openSync(temp,"w",0o600);try{fs.writeFileSync(fd,bytes);fs.fsyncSync(fd);}finally{fs.closeSync(fd);}fs.renameSync(temp,file);
  }
  async function call(input,signal){
    load();signal?.throwIfAborted();
    if(input.action==="status") {
      const result=await api.wallet.authorize("inference-request",{operation:"image-models"},signal);
      return {...result,pending:state.pending?{prompt:state.pending.prompt}:null,last:state.last,sessionOnly:!protectedStorage()};
    }
    if(input.action==="clear") {if(busy)throw Error("Wait for this image request to finish.");state.pending=null;save();return {ok:true};}
    if(input.action!=="generate" || busy)throw Error("Finish the current image request first.");
    if(api.network.status().privacyMode==="local-only")throw Error("Choose Network in settings to generate images.");
    busy=true;
    try {
      const account=await api.wallet.authorize("credit-status",undefined,signal),owner=account.owner;
      if(typeof owner!=="string" || !owner)throw Error("Connect your credit account first.");
      if(!state.pending){
        if(typeof input.prompt!=="string" || !input.prompt.trim() || input.prompt.length>4000)throw Error("Describe your image in 1–4,000 characters.");
        state.pending={requestId:crypto.randomBytes(32).toString("hex"),model:"akash-flux2-klein-4b",prompt:input.prompt,freeOnly:account.freeOnlySession===true,owner};save();
      }
      if(state.pending.owner!==owner)throw Error("Reconnect the credit account that requested this saved image.");
      const {owner:ignored,...request}=state.pending;
      const result=await api.wallet.authorize("inference-request",{operation:"image-generation",request,maximumAtoms:"1750000"},signal);
      const b64=result.data?.[0]?.b64_json;
      if(typeof b64!=="string"||b64.length>8*1024*1024||!/^iVBORw0KGgo[A-Za-z0-9+/]*={0,2}$/.test(b64)||result.model!==request.model||result.kai?.credits_atoms!=="1750000")throw Error("The image response could not be verified. Recover the saved request.");
      state.last={id:result.id,prompt:request.prompt,dataUri:"data:image/png;base64,"+b64};state.pending=null;save();return state.last;
    }finally{busy=false;}
  }
  return {call};
}
module.exports={createImages};
