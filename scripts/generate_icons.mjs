/** Render native and web OpenCord icons from the canonical SVG.
 * UI-only asset generation. Run npm run icons (Chromium from Playwright or
 * OPENCORD_CHROMIUM_PATH pointing to a locally installed Chromium).
 */
import path from 'node:path';
import fs from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';

const root=path.dirname(path.dirname(fileURLToPath(import.meta.url)));
const svg=await fs.readFile(path.join(root,'public/opencord-mark.svg'),'utf8');
const icons=path.join(root,'src-tauri/icons');
const publicDir=path.join(root,'public');
const androidRes=path.join(root,'src-tauri/gen/android/app/src/main/res');
const candidates=[
 process.env.OPENCORD_CHROMIUM_PATH,
 process.env.ProgramFiles && path.join(process.env.ProgramFiles,'Google/Chrome/Application/chrome.exe'),
 process.env['ProgramFiles(x86)'] && path.join(process.env['ProgramFiles(x86)'],'Microsoft/Edge/Application/msedge.exe'),
 '/usr/bin/chromium','/usr/bin/google-chrome',
].filter(s=>s && existsSync(s));
const browser=await chromium.launch({...(candidates[0]?{executablePath:candidates[0]}:{}),headless:true});
const cache=new Map();
try {
 const page=await browser.newPage({viewport:{width:256,height:256},deviceScaleFactor:1});
 async function png(size,mode='tile') {
   const key=mode+':'+size;
   if(cache.has(key)) return cache.get(key);
   let art=svg;
   let extra='';
   if(mode==='foreground') {
     art=art.replace(/<g id="tile-bg">[\s\S]*?<\/g>/,'')
       .replace('<g id="cord-mark">','<g id="cord-mark" transform="translate(33.28 33.28) scale(.74)">');
   } else if(mode==='legacy') {
     extra='svg{width:84% !important;height:84% !important;margin:8%}';
   } else if(mode==='round') {
     extra='svg{width:92% !important;height:92% !important;margin:4%;clip-path:circle(50% at 50% 50%)}';
   }
   await page.setViewportSize({width:size,height:size});
   await page.setContent('<!doctype html><html><meta charset="utf-8"><style>html,body{margin:0;width:100%;height:100%;overflow:hidden;background:transparent}svg{display:block;width:100vw;height:100vh}'+extra+'</style>'+art+'</html>');
   const bytes=await page.screenshot({omitBackground:true,type:'png'});
   if(bytes.readUInt32BE(16)!==size||bytes.readUInt32BE(20)!==size) throw Error('Wrong icon dimensions');
   cache.set(key,bytes);return bytes;
 }
 const map={
   'icon.png':512,'32x32.png':32,'128x128.png':128,'128x128@2x.png':256,
   'Square30x30Logo.png':30,'Square44x44Logo.png':44,'Square71x71Logo.png':71,
   'Square89x89Logo.png':89,'Square107x107Logo.png':107,'Square142x142Logo.png':142,
   'Square150x150Logo.png':150,'Square284x284Logo.png':284,'Square310x310Logo.png':310,
   'StoreLogo.png':50
 };
 await fs.mkdir(icons,{recursive:true});
 for(const [name,size] of Object.entries(map)) await fs.writeFile(path.join(icons,name),await png(size));
 await fs.writeFile(path.join(publicDir,'opencord-icon.png'),await png(256));
 // ICO with standard PNG entries at every supported size.
 const icoSizes=[16,24,32,48,64,128,256];
 const payloads=[]; for (const size of icoSizes) payloads.push(await png(size));
 const header=Buffer.alloc(6+16*icoSizes.length);
 header.writeUInt16LE(1,2);header.writeUInt16LE(icoSizes.length,4);
 let offset=header.length;
 for(let i=0;i<icoSizes.length;i++){
   const off=6+16*i,s=icoSizes[i],payload=payloads[i];
   header[off]=header[off+1]=s===256?0:s;header.writeUInt16LE(1,off+4);header.writeUInt16LE(32,off+6);
   header.writeUInt32LE(payload.length,off+8);header.writeUInt32LE(offset,off+12);offset+=payload.length;
 }
 await fs.writeFile(path.join(icons,'icon.ico'),Buffer.concat([header,...payloads]));
 // ICNS uses PNG payload chunks (portable, no platform-specific encoder).
 const chunks=[];
 for(const [type,size] of [['icp4',16],['icp5',32],['icp6',64],['ic07',128],['ic08',256],['ic09',512],['ic10',1024]]){
   const image=await png(size),h=Buffer.alloc(8);
   h.write(type,0,'ascii');h.writeUInt32BE(8+image.length,4);chunks.push(h,image);
 }
 const icns=Buffer.alloc(8);icns.write('icns');icns.writeUInt32BE(8+chunks.reduce((a,b)=>a+b.length,0),4);
 await fs.writeFile(path.join(icons,'icon.icns'),Buffer.concat([icns,...chunks]));
 // Android launchers (legacy square/round and adaptive transparent foreground).
 if(existsSync(androidRes)){
   const density={mdpi:[48,108],hdpi:[72,162],xhdpi:[96,216],xxhdpi:[144,324],xxxhdpi:[192,432]};
   for(const [d,[legacy,foreground]] of Object.entries(density)){
     const dir=path.join(androidRes,'mipmap-'+d);
     await fs.mkdir(dir,{recursive:true});
     await fs.writeFile(path.join(dir,'ic_launcher.png'),await png(legacy,'legacy'));
     await fs.writeFile(path.join(dir,'ic_launcher_round.png'),await png(legacy,'round'));
     await fs.writeFile(path.join(dir,'ic_launcher_foreground.png'),await png(foreground,'foreground'));
   }
   const colors=path.join(androidRes,'values/colors.xml');
   if(existsSync(colors)){
     const xml=await fs.readFile(colors,'utf8');
     await fs.writeFile(colors,xml.replace(/(<color name="ic_launcher_background">)[^<]*(<\/color>)/,'$1#080A0F$2'));
   }
 }
 console.log('OpenCord Midnight icons rendered from public/opencord-mark.svg');
} finally { await browser.close(); }