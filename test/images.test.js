"use strict";
const test=require("node:test"),assert=require("node:assert/strict"),fs=require("node:fs"),os=require("node:os"),path=require("node:path");
const {createImages}=require("../plugin/service/images");
function fixture(t){
 const dataDir=fs.mkdtempSync(path.join(os.tmpdir(),"kai-images-"));t.after(()=>fs.rmSync(dataDir,{recursive:true,force:true}));let owner="same-owner",privacy="network",fail=true,seen=[];
 const api={plugin:{dataDir},network:{status:()=>({privacyMode:privacy})},secrets:{isEncryptionAvailable:()=>true,encryptString:text=>Buffer.from(Buffer.from(text).map(b=>b^0x51)),decryptString:bytes=>Buffer.from(bytes.map(b=>b^0x51)).toString()},wallet:{authorize:async(action,input)=>{
   if(action==="credit-status")return {owner};if(input.operation==="image-models")return {models:[{available:true}]};seen.push(structuredClone(input));
   if(fail)throw Error("lost response");return {id:"saved-image",model:"akash-flux2-klein-4b",data:[{b64_json:"iVBORw0KGgo="}],kai:{credits_atoms:"1750000"}};
 }}};
 return {api,seen,setOwner:v=>owner=v,setPrivacy:v=>privacy=v,succeed:()=>fail=false,dataDir};
}
test("image retry restores the encrypted original request without accepting an edited prompt",async t=>{
 const f=fixture(t),service=createImages(f.api);
 await assert.rejects(service.call({action:"generate",prompt:"Private original prompt"}),/lost/);
 assert.equal(fs.readFileSync(path.join(f.dataDir,"images.enc"),"utf8").includes("Private original prompt"),false);
 f.succeed();const restarted=createImages(f.api),out=await restarted.call({action:"generate",prompt:"Different prompt"});
 assert.deepEqual(f.seen[0],f.seen[1]);assert.equal(out.prompt,"Private original prompt");assert.equal((await restarted.call({action:"status"})).pending,null);
});
test("image requests retain original account ownership and respect Local-Only",async t=>{
 const f=fixture(t),service=createImages(f.api);await assert.rejects(service.call({action:"generate",prompt:"hello"}));
 f.setOwner("another-owner");await assert.rejects(service.call({action:"generate",prompt:"hello"}),/Reconnect/);assert.equal(f.seen.length,1);
 f.setPrivacy("local-only");await assert.rejects(service.call({action:"generate",prompt:"hello"}),/Network/);assert.equal(f.seen.length,1);
});
test("unreadable encrypted image data is preserved",async t=>{
 const f=fixture(t),file=path.join(f.dataDir,"images.enc"),bad=Buffer.from("unreadable-saved-image");fs.writeFileSync(file,bad);
 await assert.rejects(createImages(f.api).call({action:"status"}));assert.deepEqual(fs.readFileSync(file),bad);
});
test("declining the asynchronous clear confirmation retains the original image intent",async()=>{
 const nodes=new Map(),calls=[];let allow=false;
 const node=id=>{if(!nodes.has(id))nodes.set(id,{handlers:{},addEventListener(name,fn){this.handlers[name]=fn;},showModal(){},close(){}});return nodes.get(id);};
 const context={document:{getElementById:node},window:{kai:{dialogs:{confirm:async()=>allow},call:async(_method,input)=>{calls.push(input);return {pending:{prompt:"Saved original"},models:[{available:true}]};}}}};
 require("node:vm").runInNewContext(fs.readFileSync(path.join(__dirname,"../plugin/images.js"),"utf8"),context);
 await node("image-open").handlers.click();await node("image-new").handlers.click();assert.equal(calls.filter(x=>x.action==="clear").length,0);
 allow=true;await node("image-new").handlers.click();assert.equal(calls.filter(x=>x.action==="clear").length,1);
});
